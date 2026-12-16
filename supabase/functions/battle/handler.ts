// Edge Function "battle" istek işleyicisi (Deno.serve'den bağımsız: testlerde doğrudan çağrılır).
//
// POST /functions/v1/battle   Authorization: Bearer <kullanıcı oturum anahtarı>
//   {"action":"start","kind":"kontrat","ref":"han_mahzeni_kopekler","mode":"gambit"|"canli"}
//   {"action":"start","kind":"arena","opponent":"<karakter uuid>"}           (PvP: yalnızca gambit)
//   {"action":"turn","battle_id":"<uuid>","act":{"k":"yetenek","v":"sov_kalkan_darbesi"}}
//   {"action":"resolve","battle_id":"<uuid>"}                               (Gambit ile Hızlı Çöz)
//   {"action":"state"}                                                      (açık savaşın durumu)
//   {"action":"war","war_id":"<uuid>"}                                        (Cemiyet Savaşı eleme zincirini çöz)
// Yanıt: {"battle_id","kind","mode","status","version","result?","rewards?","view","log"}
// Hata : {"error":{"code":"IG_…","message":"…"}} (4xx), beklenmeyen hata 500.
import { battleState, parseAction, parseStart, playTurn, resolveBattle, runWar, startBattle } from '../_shared/battle_service.ts';
import { GameError } from '../_shared/db.ts';
import type { GameDb } from '../_shared/db.ts';

export interface HandlerDeps {
  db: GameDb;
  /** Oturum anahtarını doğrular, kullanıcı kimliğini döndürür (geçersizse null). */
  authenticate(token: string): Promise<string | null>;
  log?: (msg: string, err?: unknown) => void;
}

export const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
}

function fail(code: string, message: string, status: number): Response {
  return json({ error: { code, message } }, status);
}

export async function handle(req: Request, deps: HandlerDeps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return fail('IG_METHOD', 'Yalnızca POST.', 405);

  const auth = req.headers.get('Authorization') ?? '';
  const token = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim();
  if (!token) return fail('IG_AUTH', 'Oturum gerekli.', 401);
  let userId: string | null;
  try {
    userId = await deps.authenticate(token);
  } catch (e) {
    deps.log?.('auth', e);
    return fail('IG_AUTH', 'Oturum doğrulanamadı.', 401);
  }
  if (!userId) return fail('IG_AUTH', 'Oturum geçersiz ya da süresi dolmuş.', 401);

  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > 4096) return fail('IG_BODY', 'İstek çok büyük.', 413);
    body = raw ? JSON.parse(raw) : {};
    if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Error();
  } catch {
    return fail('IG_BODY', 'Geçersiz JSON.', 400);
  }

  const battleId = body.battle_id == null ? null : String(body.battle_id);
  try {
    switch (body.action) {
      case 'start':
        return json(await startBattle(deps.db, userId, parseStart(body)));
      case 'turn':
        return json(await playTurn(deps.db, userId, battleId, parseAction(body.act)));
      case 'resolve':
        return json(await resolveBattle(deps.db, userId, battleId));
      case 'state': {
        const s = await battleState(deps.db, userId, battleId);
        return s ? json(s) : fail('IG_NO_BATTLE', 'Açık bir savaşın yok.', 404);
      }
      case 'war':
        return json(await runWar(deps.db, userId, String(body.war_id ?? '')));
      default:
        return fail('IG_ACTION', 'action: start | turn | resolve | state | war', 400);
    }
  } catch (e) {
    if (e instanceof GameError) return fail(e.code, e.message, e.status);
    deps.log?.('battle', e);
    return fail('IG_INTERNAL', 'Beklenmeyen sunucu hatası.', 500);
  }
}
