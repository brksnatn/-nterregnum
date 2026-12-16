// Savaş servis katmanı: Edge Function "battle" ile SQL (svc_battle_start / load / commit)
// arasındaki akış. Veritabanı `GameDb` arayüzüyle verilir; testler sahte ya da yerel
// PostgreSQL'e bağlı bir uygulama geçirir.
//
// Akış:
//   start   → svc_battle_start (enerji/bilet, anlık görüntü, gizli tohum)
//             gambit: savaş baştan sona çözülür → tek svc_battle_commit (ödüller)
//             canli : yalnızca hazırlık (yetenek zarı, inisiyatif) → commit (sürüm 1)
//   turn    → svc_battle_load → tohumla yeniden oynat → oyuncu eylemiyle bir tur → commit
//   resolve → açık savaşı (canlı ya da yarım kalmış) Taktik Planı ile bitirir → commit
//   state   → açık savaşın istemciye açık durumu (tohum hariç)
// İstemciye ASLA tohum dönmez; savaş bitince SQL tohumu battles.seed'de açıklar.
import { GameError } from './db.ts';
import type { GameDb } from './db.ts';
import { Battle, ENGINE_VERSION, SeededRng, replay } from './engine/mod.ts';
import type { Action, BattleKind, BattleMode, LogEntry, Snapshot } from './engine/mod.ts';

const KINDS: BattleKind[] = ['kontrat', 'zindan', 'arena', 'boss', 'kelle', 'baskin'];
const WAR_MAX_MATCHES = 40; // bir istekte çözülecek en çok maç (her iki taraf ≤ 15 kişi → en çok 29)
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface StartRequest {
  kind: BattleKind;
  ref?: string | null;
  mode?: BattleMode;
  opponent?: string | null;
}

export interface BattleResponse {
  battle_id: string;
  kind: BattleKind;
  mode: BattleMode;
  status: 'devam' | 'bitti';
  version: number;
  result?: string;
  rewards?: unknown;
  view: Record<string, unknown>;
  log: LogEntry[];
}

interface LoadedBattle {
  id: string;
  kind: BattleKind;
  mode: BattleMode;
  status: string;
  version: number;
  turns: number;
  engine_version: string;
  snapshot: Snapshot;
  state: { actions?: (Action | null)[]; [k: string]: unknown };
  log: LogEntry[];
  secret_seed: bigint;
}

interface CommitResult {
  status: 'devam' | 'bitti';
  result?: string;
  rewards?: unknown;
  version: number;
  already?: boolean;
}

// ----------------------------------------------------------------------------- doğrulama
export function parseStart(body: Record<string, unknown>): StartRequest {
  const kind = body.kind as BattleKind;
  if (!KINDS.includes(kind)) throw new GameError('IG_KIND', 'Geçersiz savaş türü.');
  const mode = (body.mode ?? 'gambit') as BattleMode;
  if (mode !== 'canli' && mode !== 'gambit') throw new GameError('IG_MODE', 'Mod canli ya da gambit olmalı.');
  const ref = body.ref == null ? null : String(body.ref);
  if (ref !== null && (ref.length > 64 || !/^[A-Za-z0-9_-]+$/.test(ref))) throw new GameError('IG_REF', 'Geçersiz hedef.');
  const opponent = body.opponent == null ? null : String(body.opponent);
  if (opponent !== null && !UUID_RE.test(opponent)) throw new GameError('IG_OPPONENT', 'Geçersiz rakip.');
  return { kind, ref, mode, opponent };
}

/** İstemciden gelen eylemi yalnızca bilinen anahtarlara indirger. */
export function parseAction(a: unknown): Action {
  const o = (a ?? {}) as { k?: unknown; v?: unknown };
  if (o.k === 'temel_saldiri') return { k: 'temel_saldiri' };
  if (o.k === 'yetenek' && typeof o.v === 'string' && /^[a-z0-9_]{2,40}$/.test(o.v)) return { k: 'yetenek', v: o.v };
  if (o.k === 'iksir' && (o.v === 1 || o.v === 2)) return { k: 'iksir', v: o.v };
  throw new GameError('IG_ACTION', 'Geçersiz eylem: temel_saldiri, yetenek (kimlik) ya da iksir (1|2).');
}

// ----------------------------------------------------------------------------- akışlar
export async function startBattle(db: GameDb, userId: string, req: StartRequest): Promise<BattleResponse> {
  const started = (await db.rpc('svc_battle_start', {
    p_user: userId, p_kind: req.kind, p_ref: req.ref ?? null, p_mode: req.mode ?? 'gambit',
    p_opponent: req.opponent ?? null, p_engine: ENGINE_VERSION,
  })) as StartedBattle;
  return runStarted(db, started);
}

interface StartedBattle {
  battle_id: string; version: number; seed: bigint; kind: BattleKind; mode: BattleMode; snapshot: Snapshot;
}

async function runStarted(db: GameDb, started: StartedBattle): Promise<BattleResponse> {
  const names = await db.catalogNames();
  if (typeof started.seed !== 'bigint') throw new Error('tohum BigInt değil');
  const b = new Battle(started.snapshot, started.kind, new SeededRng(started.seed), { names });
  if (started.mode === 'gambit') b.runToEnd();
  return commit(db, started.battle_id, started.kind, started.mode, started.version, b, [], 0, b.finished ? 0 : null);
}

/**
 * Cemiyet Savaşı: hazırlık süresi dolmuş savaşın eleme zincirini sonuna kadar çözer. Her maç için
 * SQL (svc_war_next) sıradaki çifti ve taşınan canı seçer, motor Taktik Planlarıyla oynar,
 * svc_battle_commit sonucu işler. Savaş bitince `done` döner. Kesilirse kaldığı yerden sürer.
 */
export async function runWar(db: GameDb, userId: string, warId: string): Promise<{ done: boolean; matches: number; war: unknown }> {
  if (!UUID_RE.test(warId)) throw new GameError('IG_WAR', 'Geçersiz savaş kimliği.');
  let matches = 0;
  for (; matches < WAR_MAX_MATCHES; matches++) {
    const next = (await db.rpc('svc_war_next', { p_user: userId, p_war: warId, p_engine: ENGINE_VERSION })) as
      | (StartedBattle & { done?: false })
      | { done: true; war: unknown };
    if (next.done) return { done: true, matches, war: next.war };
    await runStarted(db, next);
  }
  return { done: false, matches, war: null };
}

export async function playTurn(db: GameDb, userId: string, battleId: string | null, action: Action): Promise<BattleResponse> {
  const row = await loadOpen(db, userId, battleId);
  if (row.mode !== 'canli') throw new GameError('IG_MODE', 'Bu savaş canlı modda değil; Gambit ile çözülür.');
  const actions = row.state.actions ?? [];
  const b = await rebuild(db, row, actions);
  const why = b.validateAction(action);
  if (why) throw new GameError('IG_ACTION', `Bu eylem şu an yapılamaz: ${why}.`);
  b.playRound(action);
  return commit(db, row.id, row.kind, row.mode, row.version, b, [...actions, action], row.log.length, null);
}

export async function resolveBattle(db: GameDb, userId: string, battleId: string | null): Promise<BattleResponse> {
  const row = await loadOpen(db, userId, battleId);
  const actions = row.state.actions ?? [];
  const b = await rebuild(db, row, actions);
  b.runToEnd();
  return commit(db, row.id, row.kind, row.mode, row.version, b, actions, row.log.length, actions.length);
}

export async function battleState(db: GameDb, userId: string, battleId: string | null): Promise<BattleResponse | null> {
  const row = (await db.rpc('svc_battle_load', { p_user: userId, p_battle: battleId })) as LoadedBattle | null;
  if (!row) return null;
  return {
    battle_id: row.id, kind: row.kind, mode: row.mode, status: 'devam', version: row.version,
    view: (row.state?.view as Record<string, unknown>) ?? {}, log: row.log ?? [],
  };
}

// ----------------------------------------------------------------------------- yardımcılar
async function loadOpen(db: GameDb, userId: string, battleId: string | null): Promise<LoadedBattle> {
  if (battleId !== null && !UUID_RE.test(battleId)) throw new GameError('IG_BATTLE', 'Geçersiz savaş kimliği.');
  const row = (await db.rpc('svc_battle_load', { p_user: userId, p_battle: battleId })) as LoadedBattle | null;
  if (!row) throw new GameError('IG_NO_BATTLE', 'Açık bir savaşın yok.', 404);
  if (row.engine_version !== ENGINE_VERSION) {
    throw new GameError('IG_ENGINE', 'Savaş motoru güncellendi; bu savaş yeniden oynatılamaz. Savaştan çekilebilirsin.', 409);
  }
  return row;
}

/**
 * Savaşı tohumdan yeniden kurar. Determinizm bekçisi: yeniden üretilen günlük, saklı günlükle
 * (metin dışındaki her alan: olay, tur, taraf, zarlar, hasar, can …) birebir aynı olmalı. Hiç commit edilmemiş savaşta (sürüm 0,
 * örn. Gambit çözümü yazılamadan kesilmiş) saklı günlük boştur.
 */
async function rebuild(db: GameDb, row: LoadedBattle, actions: (Action | null)[]): Promise<Battle> {
  const names = await db.catalogNames();
  const b = replay(row.snapshot, row.kind, row.secret_seed, actions, { names });
  const stored = row.log ?? [];
  const same = stored.length === 0
    ? row.version === 0 && actions.length === 0
    : b.turn === row.turns && b.log.length === stored.length && stored.every((e, i) => fingerprint(e) === fingerprint(b.log[i]));
  if (!same) throw new GameError('IG_REPLAY', 'Savaş kaydı yeniden üretilemedi.', 500);
  return b;
}

/**
 * Günlük satırının içerik parmak izi: `msg` ve `kaynak` (katalogdan gelen görünen adlar; savaş
 * sürerken yeniden adlandırılabilir) dışındaki tüm alanlar, anahtarları sıralı kanonik JSON
 * olarak (jsonb anahtar sırasını korumaz).
 */
export function fingerprint(e: LogEntry): string {
  const { msg: _m, kaynak: _k, ...rest } = e as LogEntry & { kaynak?: unknown };
  return canon(rest);
}

function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

async function commit(
  db: GameDb, id: string, kind: BattleKind, mode: BattleMode, version: number, b: Battle,
  actions: (Action | null)[], storedLog: number, autoFrom: number | null,
): Promise<BattleResponse> {
  const fresh = b.log.slice(storedLog);
  const view = b.view();
  const state: Record<string, unknown> = { motor: ENGINE_VERSION, skill: b.skill, actions, view, reroll_used: b.rerolled };
  if (autoFrom !== null) state.gambit_from = autoFrom;
  const res = (await db.rpc('svc_battle_commit', {
    p_battle: id, p_version: version, p_state: state, p_log: fresh, p_turns: b.turn,
    p_result: b.result, p_damage: b.damage.A, p_potions: b.finished ? b.potionsUsed() : [],
  })) as CommitResult;
  return {
    battle_id: id, kind, mode, status: res.status, version: res.version,
    result: res.result ?? undefined, rewards: res.status === 'bitti' ? res.rewards : undefined,
    view, log: fresh,
  };
}
