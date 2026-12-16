// Supabase Edge Function "battle" (Deno). Kullanıcıyı kodda doğrular (verify_jwt = false ile
// dağıtılır: yeni anahtar sisteminde ağ geçidi JWT denetimi yapılmaz). Gizli anahtar yalnızca
// burada, sunucuda okunur; istemciye hiçbir zaman dönmez.
import { PostgrestDb, secretKeyFromEnv } from '../_shared/db.ts';
import { handle } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL');
if (!url) throw new Error('SUPABASE_URL tanımlı değil');
const db = new PostgrestDb(url, secretKeyFromEnv((k) => Deno.env.get(k)));

Deno.serve((req) =>
  handle(req, {
    db,
    authenticate: (token) => db.userIdFromToken(token),
    log: (msg, err) => console.error(`[battle] ${msg}`, err),
  })
);
