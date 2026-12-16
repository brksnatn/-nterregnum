// public/assets/ altındaki görselleri Supabase `game-assets` kovasına yükler (yalnızca bu kova).
// Kullanım (service_role anahtarı yalnızca ortam değişkeninde, asla dosyada/depoda):
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/upload-assets.mjs          # önce kuru çalıştırma (liste)
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/upload-assets.mjs --apply  # gerçekten yükle (upsert)
// Karakter portresi kaydı (game.character_profile_update) dosyanın kovada bulunmasını şart koşar;
// bu yüzden portrelerin önce yüklenmesi gerekir.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { createClient } from '@supabase/supabase-js'

const SB_URL = process.env.SUPABASE_URL || 'https://adxsesfclazxalryucwb.supabase.co'
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const apply = process.argv.includes('--apply')
const ROOT = new URL('../public/assets/', import.meta.url).pathname
const BUCKET = 'game-assets'

const walk = (d) => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]))
const files = walk(ROOT).map((f) => relative(ROOT, f).split(sep).join('/'))
console.log(`${files.length} dosya → ${BUCKET}${apply ? '' : ' (kuru çalıştırma; yüklemek için --apply)'}`)
if (!apply) { files.forEach((f) => console.log('  ', f)); process.exit(0) }
if (!KEY) { console.error('SUPABASE_SERVICE_ROLE_KEY gerekli.'); process.exit(1) }

const sb = createClient(SB_URL, KEY, { auth: { persistSession: false } })
let failed = 0
for (const f of files) {
  const { error } = await sb.storage.from(BUCKET).upload(f, readFileSync(join(ROOT, f)), { contentType: 'image/webp', upsert: true, cacheControl: '31536000' })
  console.log(error ? `HATA  ${f}: ${error.message}` : `ok    ${f}`)
  if (error) failed++
}
process.exit(failed ? 1 : 0)
