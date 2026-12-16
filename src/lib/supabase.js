// Interregnum ↔ Malikane Supabase istemcisi.
//
// - Varsayılan şema `game`: supabase.from('...') oyun tablolarına gider.
// - Forum verisi (örn. public.profiles) için `forumDb` kullanılır.
// - Oturum, forumla aynı Supabase Auth projesinden gelir (tek hesap / SSO).
//
// Yalnızca herkese açık anahtar (anon / sb_publishable_) kullanılır.
// service_role ya da sb_secret_ anahtarı istemciye ASLA konmaz.

import { createClient } from '@supabase/supabase-js'
import { createSharedCookieStorage } from './sharedCookieStorage.js'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY
const COOKIE_DOMAIN = (import.meta.env.VITE_AUTH_COOKIE_DOMAIN || '').trim()

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error('VITE_SUPABASE_URL ve VITE_SUPABASE_ANON_KEY tanımlı olmalı (bkz. .env.example).')
}
assertPublicKey(SUPABASE_ANON_KEY)

// Yanlışlıkla gizli anahtar verilirse istemciyi hiç başlatma.
function assertPublicKey(key) {
  const refuse = () => {
    throw new Error('İstemciye gizli (service_role / sb_secret_) anahtar verilmiş. Yalnızca anon/publishable anahtar kullanın.')
  }
  if (key.startsWith('sb_secret_')) refuse()
  const payload = key.split('.')[1] // legacy JWT anahtarı; sb_publishable_ anahtarında yok
  if (!payload) return
  let role
  try {
    role = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))).role
  } catch {
    return
  }
  if (role !== 'anon') refuse()
}

// Oyun forumla aynı üst alan adındaysa (VITE_AUTH_COOKIE_DOMAIN) oturum çerezle paylaşılır;
// aksi halde supabase-js varsayılanı (localStorage) kullanılır.
function sharedStorage() {
  if (!COOKIE_DOMAIN || typeof window === 'undefined') return undefined
  const base = COOKIE_DOMAIN.replace(/^\./, '')
  const host = window.location.hostname
  if (host !== base && !host.endsWith(`.${base}`)) return undefined
  return createSharedCookieStorage(`.${base}`)
}

const storage = sharedStorage()

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  db: { schema: 'game' },
  auth: {
    flowType: 'pkce',
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    ...(storage && { storage }),
  },
})

// Forum şeması (public): profiles gibi forum verilerini okumak için.
export const forumDb = supabase.schema('public')

// Giriş e-postalarındaki bağlantının döneceği adres (Auth > Redirect URLs listesinde olmalı).
export const authRedirectUrl =
  typeof window === 'undefined' ? undefined : new URL(import.meta.env.BASE_URL, window.location.origin).href

// Yalnızca mevcut Malikane hesaplarına giriş bağlantısı gönderir; oyundan yeni hesap açılmaz
// (forumun üyelik/onay akışı atlanmasın diye shouldCreateUser: false).
export function sendMagicLink(email) {
  return supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: authRedirectUrl },
  })
}

export const PROFILE_COLUMNS =
  'id, handle, role, title, member_no, avatar_url, avatar_icon, avatar_color, is_confirmed'

// Oturumu açık kullanıcının forum profilini (public.profiles) döndürür; oturum yoksa null.
export async function getMyProfile() {
  const { data, error: sessionError } = await supabase.auth.getSession()
  if (sessionError) throw sessionError
  const uid = data.session?.user.id
  if (!uid) return null

  const { data: profile, error } = await forumDb
    .from('profiles')
    .select(PROFILE_COLUMNS)
    .eq('id', uid)
    .maybeSingle()
  if (error) throw error
  return profile
}

// Görsel adresi (örn. 'maps/capital.webp'). Varsayılan: sitenin kendi public/assets/ klasörü
// (GitHub Pages ile birlikte yayınlanır). game-assets kovasına yüklenince
// VITE_ASSET_BASE_URL=https://<proje>.supabase.co/storage/v1/object/public/game-assets/ vererek geçilebilir.
const ASSET_BASE = (import.meta.env.VITE_ASSET_BASE_URL || `${import.meta.env.BASE_URL}assets/`).replace(/\/?$/, '/')
export const assetUrl = (path) => `${ASSET_BASE}${path.replace(/^\//, '')}`
