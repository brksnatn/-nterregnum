// Oyun sunucusuyla konuşan katman. Hiçbir zar, hasar, ödül ya da enerji hesabı burada yapılmaz:
// her şey `battle` Edge Function'ından ve game.* RPC'lerinden gelir.
import { supabase } from './supabase.js'

export class GameError extends Error {
  constructor(code, message, status) {
    super(message)
    this.code = code
    this.status = status
  }
}

// "IG_KOD: mesaj" biçimindeki SQL hatalarını GameError'a çevirir.
function fromPostgrest(error) {
  const m = /^(IG_[A-Z_]+):\s*(.*)$/s.exec(error?.message || '')
  return m ? new GameError(m[1], m[2], 400) : new GameError('IG_NET', error?.message || 'Beklenmeyen hata.', 500)
}

export async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw fromPostgrest(error)
  return data
}

async function select(query) {
  const { data, error } = await query
  if (error) throw fromPostgrest(error)
  return data
}

/** Edge Function `battle`: {"action":"start"|"turn"|"resolve"|"state", …}. */
export async function battle(body) {
  const { data, error } = await supabase.functions.invoke('battle', { body })
  if (!error) return data
  let payload = null
  try {
    payload = await error.context.json() // FunctionsHttpError: ham yanıt
  } catch { /* ağ hatası: gövde yok */ }
  if (payload?.error) throw new GameError(payload.error.code, payload.error.message, error.context?.status)
  throw new GameError('IG_NET', 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.', 0)
}

export const characterState = () => rpc('character_state')

// --- Katalog (herkese açık, salt okunur tablolar) -------------------------------------------
let catalogCache = null

export async function loadCatalog() {
  if (catalogCache) return catalogCache
  const [classes, abilities, stacks, bases, contracts] = await Promise.all([
    select(supabase.from('classes').select('*').order('sort')),
    select(supabase.from('abilities').select('*').order('sort')),
    select(supabase.from('stack_defs').select('id, kind, name, description, effect')),
    select(supabase.from('item_bases').select('id, name, slot, icon_path')),
    select(
      supabase
        .from('contract_defs')
        .select('id, name, intro, min_level, energy_cost, skill_check, reward, sort, region:regions(id, name, is_open, unlock_level), enemy:enemies(name, title, level, hp, ac, kind)')
        .eq('is_active', true)
        .order('sort'),
    ),
  ])
  const names = {}
  for (const x of [...abilities, ...stacks, ...bases]) names[x.id] = x.name
  catalogCache = {
    classes,
    classById: Object.fromEntries(classes.map((c) => [c.id, c])),
    abilities,
    abilityById: Object.fromEntries(abilities.map((a) => [a.id, a])),
    stacks,
    names,
    icons: Object.fromEntries(bases.filter((b) => b.icon_path).map((b) => [b.id, b.icon_path])),
    contracts,
  }
  return catalogCache
}

export const clearCatalog = () => { catalogCache = null }

// Karakterin kuşandığı eşyalar (RLS: yalnızca kendi satırları).
export const equippedItems = () =>
  select(supabase.from('items').select('id, base_id, slot, rarity, upgrade').eq('equipped', true))

export const myGambit = async () => {
  const rows = await select(supabase.from('gambits').select('context, rules').eq('context', 'pve'))
  return rows[0]?.rules ?? []
}

export const saveGambit = (rules) => rpc('gambit_save', { p_context: 'pve', p_rules: rules })

export function createCharacter(name, classId, stats) {
  return rpc('character_create', { p_name: name, p_class: classId, p_stats: stats })
}

export const setPortrait = (path) => rpc('character_profile_update', { p_portrait_path: path })

export function errorText(e) {
  if (e instanceof GameError) return e.message
  return e?.message || 'Beklenmeyen hata.'
}

// Ganimetle gelen eşyaların adı/nadirliği (kimlik → satır; RLS: yalnızca kendi eşyaların).
export async function itemsByIds(ids) {
  if (!ids?.length) return []
  return select(supabase.from('items').select('id, base_id, slot, rarity').in('id', ids))
}
