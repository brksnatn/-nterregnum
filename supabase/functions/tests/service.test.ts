// Servis katmanı + Edge Function işleyicisi: sahte GameDb (svc_battle_* sözleşmesinin bellek içi
// eşi) ve sahte fetch ile. Gerçek SQL ile uçtan uca akış: supabase/tests/engine_e2e.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { character, enemy, snapshot } from './fixtures.ts';
import { ENGINE_VERSION, replay } from '../_shared/engine/mod.ts';
import type { Action, LogEntry, Snapshot } from '../_shared/engine/mod.ts';
import { fingerprint, parseAction, parseStart, playTurn, resolveBattle, startBattle } from '../_shared/battle_service.ts';
import { GameError, gameErrorFrom, parseGameJson, PostgrestDb, secretKeyFromEnv } from '../_shared/db.ts';
import type { GameDb } from '../_shared/db.ts';
import { handle } from '../battle/handler.ts';

const USER = '11111111-1111-4111-8111-111111111111';
const SEED = 9_007_199_254_740_993n; // 2^53 + 1: number'a kayıpsız sığmaz
const NAMES = { sov_kalkan_darbesi: 'Kalkan Darbesi', sov_zirh_delen_vurus: 'Zırh Delen Vuruş', demir_kilic: 'Demir Kılıç' };

interface Row {
  id: string; user: string; kind: string; mode: string; status: string; version: number; turns: number;
  engine_version: string; snapshot: Snapshot; state: Record<string, unknown>; log: LogEntry[]; seed: bigint;
}

/** svc_battle_start / load / commit'in bellek içi eşi. Yanıtlar JSON metninden geçirilir (BigInt yolu). */
class FakeDb implements GameDb {
  rows = new Map<string, Row>();
  calls: { fn: string; args: Record<string, unknown> }[] = [];
  snap: Snapshot;
  n = 0;
  constructor(snap: Snapshot) { this.snap = snap; }

  wire(v: unknown): unknown {
    const text = JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `@@${x}@@` : x)).replace(/"@@(-?\d+)@@"/g, '$1');
    return parseGameJson(text);
  }

  async rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    this.calls.push({ fn, args: JSON.parse(JSON.stringify(args)) });
    await Promise.resolve();
    if (fn === 'svc_battle_start') {
      if ([...this.rows.values()].some((r) => r.user === args.p_user && r.status === 'devam')) throw new GameError('IG_BUSY', 'Açık savaş var.');
      const id = `00000000-0000-4000-8000-${String(++this.n).padStart(12, '0')}`;
      const row: Row = {
        id, user: String(args.p_user), kind: String(args.p_kind), mode: String(args.p_mode), status: 'devam', version: 0, turns: 0,
        engine_version: String(args.p_engine), snapshot: this.snap, state: {}, log: [], seed: SEED,
      };
      this.rows.set(id, row);
      return this.wire({ battle_id: id, version: 0, seed: SEED, kind: row.kind, mode: row.mode, snapshot: row.snapshot });
    }
    if (fn === 'svc_battle_load') {
      const r = [...this.rows.values()].find((x) => x.user === args.p_user && x.status === 'devam' && (args.p_battle == null || x.id === args.p_battle));
      if (!r) return null;
      const { seed, user: _u, ...pub } = r;
      return this.wire({ ...pub, secret_seed: seed });
    }
    if (fn === 'svc_battle_commit') {
      const r = this.rows.get(String(args.p_battle));
      if (!r || r.status !== 'devam') throw new GameError('IG_NO_BATTLE', 'Savaş yok.');
      if (r.version !== args.p_version) throw new GameError('IG_CONFLICT', 'Sürüm uyuşmadı.', 409);
      r.version++;
      r.turns = Number(args.p_turns);
      r.state = args.p_state as Record<string, unknown>;
      r.log = [...r.log, ...JSON.parse(JSON.stringify(args.p_log))];
      if (args.p_result) {
        r.status = 'bitti';
        return { status: 'bitti', result: args.p_result, rewards: { xp: 10, altin: 5 }, version: r.version };
      }
      return { status: 'devam', version: r.version };
    }
    throw new Error(`bilinmeyen rpc ${fn}`);
  }

  async catalogNames(): Promise<Record<string, string>> {
    return NAMES;
  }

  commits() { return this.calls.filter((c) => c.fn === 'svc_battle_commit'); }
}

const SNAP = () => snapshot(
  character('sovalye', { level: 4, stats: { str: 16, con: 14 }, abilities: ['sov_kalkan_darbesi', 'sov_zirh_delen_vurus'],
    belt: [{ pos: 1, id: 'iksir_can_kucuk', qty: 2 }],
    gambit: [{ if: { k: 'yetenek_hazir', v: 'sov_zirh_delen_vurus' }, then: { k: 'yetenek', v: 'sov_zirh_delen_vurus' } }] }),
  enemy({ name: 'Veba Köpeği', hp: 40, ac: 12, attacks: [{ name: 'Isırık', hit: 3, dice: '1d6', bonus: 1 }] }),
);

const noSeed = (v: unknown) => {
  const s = JSON.stringify(v);
  assert.ok(!/seed/i.test(s), 'yanıtta tohum alanı olmamalı');
  assert.ok(!s.includes(String(SEED)), 'yanıtta tohum değeri olmamalı');
};

test('gambit start: tek commit, tam günlük, sonuç + ödül; tohum yanıtta yok', async () => {
  const db = new FakeDb(SNAP());
  const res = await startBattle(db, USER, { kind: 'kelle', mode: 'gambit' });
  noSeed(res);
  assert.equal(res.status, 'bitti');
  assert.deepEqual(res.rewards, { xp: 10, altin: 5 });
  const [c] = db.commits();
  assert.equal(db.commits().length, 1);
  assert.equal(c.args.p_version, 0);
  assert.ok(['zafer', 'yenilgi', 'beraberlik'].includes(String(c.args.p_result)));
  const expected = replay(SNAP(), 'kelle', SEED, [], { names: NAMES });
  expected.runToEnd();
  assert.equal(JSON.stringify(c.args.p_log), JSON.stringify(expected.log));
  assert.equal(c.args.p_turns, expected.turn);
  assert.equal(c.args.p_damage, expected.damage.A);
  assert.deepEqual(c.args.p_potions, expected.potionsUsed());
  const st = c.args.p_state as Record<string, unknown>;
  assert.equal(st.motor, ENGINE_VERSION);
  assert.equal(st.gambit_from, 0);
  assert.deepEqual(st.actions, []);
  assert.equal(db.calls[0].args.p_engine, ENGINE_VERSION);
  assert.match(JSON.stringify(res.log), /Zırh Delen Vuruş/, 'günlükte katalog adları');
});

test('canlı: hazırlık commit → tur tur commit (yalnızca yeni satırlar) → saklı günlük = yeniden oynatma', async () => {
  const db = new FakeDb(SNAP());
  const start = await startBattle(db, USER, { kind: 'kelle', mode: 'canli' });
  noSeed(start);
  assert.equal(start.status, 'devam');
  assert.equal(start.version, 1);
  assert.deepEqual(start.log.map((e) => e.olay), ['basla', 'inisiyatif']);
  const actions: Action[] = [];
  let res = start;
  const plan: Action[] = [{ k: 'yetenek', v: 'sov_kalkan_darbesi' }, { k: 'temel_saldiri' }, { k: 'iksir', v: 1 }];
  let i = 0;
  while (res.status === 'devam' && i < 60) {
    const want = plan[i++ % plan.length];
    try {
      res = await playTurn(db, USER, start.battle_id, want);
      actions.push(want);
    } catch (e) {
      assert.ok(e instanceof GameError && e.code === 'IG_ACTION', String(e));
      res = await playTurn(db, USER, start.battle_id, { k: 'temel_saldiri' });
      actions.push({ k: 'temel_saldiri' });
    }
    noSeed(res);
    assert.ok(res.log.every((e) => e.tur === (res.view.tur as number)), 'her yanıt yalnızca o turun satırları');
  }
  assert.equal(res.status, 'bitti');
  const row = db.rows.get(start.battle_id)!;
  const again = replay(SNAP(), 'kelle', SEED, actions, { names: NAMES });
  assert.equal(JSON.stringify(row.log), JSON.stringify(again.log));
  assert.deepEqual((row.state as { actions: Action[] }).actions, actions);
  const last = db.commits().at(-1)!;
  assert.deepEqual(last.args.p_potions, again.potionsUsed());
  assert.equal(row.version, db.commits().length);
});

test('canlı: geçersiz eylem IG_ACTION (commit yok); gambit savaşında tur IG_MODE', async () => {
  const db = new FakeDb(SNAP());
  const s = await startBattle(db, USER, { kind: 'kelle', mode: 'canli' });
  const before = db.commits().length;
  await assert.rejects(playTurn(db, USER, s.battle_id, { k: 'iksir', v: 2 }), (e: GameError) => e.code === 'IG_ACTION' && /kemerde iksir yok/.test(e.message));
  await assert.rejects(playTurn(db, USER, s.battle_id, { k: 'yetenek', v: 'buy_kan_ayini' }), (e: GameError) => e.code === 'IG_ACTION');
  assert.equal(db.commits().length, before);

  const g = new FakeDb(SNAP());
  const gs = await startBattle(g, USER, { kind: 'kelle', mode: 'canli' });
  g.rows.get(gs.battle_id)!.mode = 'gambit';
  await assert.rejects(playTurn(g, USER, gs.battle_id, { k: 'temel_saldiri' }), (e: GameError) => e.code === 'IG_MODE');
});

test('canlı → resolve: kalan turları Taktik Planı oynatır, gambit_from = canlı tur sayısı', async () => {
  const db = new FakeDb(SNAP());
  const s = await startBattle(db, USER, { kind: 'kelle', mode: 'canli' });
  await playTurn(db, USER, s.battle_id, { k: 'temel_saldiri' });
  await playTurn(db, USER, s.battle_id, { k: 'temel_saldiri' });
  const r = await resolveBattle(db, USER, null);
  assert.equal(r.status, 'bitti');
  const st = db.commits().at(-1)!.args.p_state as Record<string, unknown>;
  assert.equal(st.gambit_from, 2);
  const again = replay(SNAP(), 'kelle', SEED, [{ k: 'temel_saldiri' }, { k: 'temel_saldiri' }], { names: NAMES });
  again.runToEnd();
  assert.equal(JSON.stringify(db.rows.get(s.battle_id)!.log), JSON.stringify(again.log));
});

test('yarıda kalmış gambit (sürüm 0, boş günlük) resolve ile tamamlanır', async () => {
  const db = new FakeDb(SNAP());
  const id = '00000000-0000-4000-8000-000000000099';
  db.rows.set(id, { id, user: USER, kind: 'kelle', mode: 'gambit', status: 'devam', version: 0, turns: 0, engine_version: ENGINE_VERSION, snapshot: SNAP(), state: {}, log: [], seed: SEED });
  const r = await resolveBattle(db, USER, id);
  assert.equal(r.status, 'bitti');
  assert.equal(r.log[0].olay, 'basla');
});

test('eşzamanlı iki tur: biri IG_CONFLICT (409) alır', async () => {
  const db = new FakeDb(SNAP());
  const s = await startBattle(db, USER, { kind: 'kelle', mode: 'canli' });
  const results = await Promise.allSettled([
    playTurn(db, USER, s.battle_id, { k: 'temel_saldiri' }),
    playTurn(db, USER, s.battle_id, { k: 'temel_saldiri' }),
  ]);
  const rejected = results.filter((x) => x.status === 'rejected') as PromiseRejectedResult[];
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.code, 'IG_CONFLICT');
  assert.equal(rejected[0].reason.status, 409);
});

test('determinizm bekçisi: saklı günlük ya da anlık görüntü değişmişse IG_REPLAY; motor sürümü farklıysa IG_ENGINE', async () => {
  const db = new FakeDb(SNAP());
  const s = await startBattle(db, USER, { kind: 'kelle', mode: 'canli' });
  await playTurn(db, USER, s.battle_id, { k: 'temel_saldiri' });
  const row = db.rows.get(s.battle_id)!;
  const saved = structuredClone(row.log);
  const atk = row.log.find((e) => e.olay === 'saldiri')!;
  atk.zar = [((atk.zar as number[])[0] % 20) + 1];
  await assert.rejects(playTurn(db, USER, s.battle_id, { k: 'temel_saldiri' }), (e: GameError) => e.code === 'IG_REPLAY' && e.status === 500);
  row.log = saved;
  row.snapshot = { ...row.snapshot, defender: { ...row.snapshot.defender, hp: 41 } } as Snapshot;
  await assert.rejects(resolveBattle(db, USER, s.battle_id), (e: GameError) => e.code === 'IG_REPLAY');
  row.snapshot = SNAP();
  row.engine_version = 'd20-0.9.0';
  await assert.rejects(resolveBattle(db, USER, s.battle_id), (e: GameError) => e.code === 'IG_ENGINE' && e.status === 409);
  row.engine_version = ENGINE_VERSION;
  assert.equal((await resolveBattle(db, USER, s.battle_id)).status, 'bitti');
  await assert.rejects(resolveBattle(db, USER, s.battle_id), (e: GameError) => e.code === 'IG_NO_BATTLE' && e.status === 404);
});

test('fingerprint: metin dışı tüm alanlar, anahtar sırasından bağımsız (jsonb)', () => {
  const a = { olay: 'saldiri', tur: 3, kim: 'A', zar: [4, 17], toplam: 22, hasar: [{ tur: 'fiziksel', ham: 5, net: 5 }], msg: 'x' } as LogEntry;
  const b = { msg: 'başka metin', hasar: [{ net: 5, ham: 5, tur: 'fiziksel' }], toplam: 22, zar: [4, 17], kim: 'A', tur: 3, olay: 'saldiri' } as LogEntry;
  assert.equal(fingerprint(a), fingerprint(b));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, hasar: [{ tur: 'fiziksel', ham: 5, net: 6 }] }));
  assert.equal(fingerprint({ olay: 'kurtarma', tur: 1, kaynak: 'Kalkan Darbesi', msg: '' }), fingerprint({ olay: 'kurtarma', tur: 1, kaynak: 'Kalkan Vuruşu', msg: '?' }));
});

test('istek doğrulama: parseStart / parseAction', () => {
  assert.deepEqual(parseStart({ kind: 'kontrat', ref: 'han_mahzeni-1' }), { kind: 'kontrat', ref: 'han_mahzeni-1', mode: 'gambit', opponent: null });
  for (const bad of [{ kind: 'zindan2' }, { kind: 'kontrat', mode: 'hizli' }, { kind: 'kontrat', ref: 'a b' }, { kind: 'kontrat', ref: 'x'.repeat(65) }, { kind: 'arena', opponent: 'not-a-uuid' }]) {
    assert.throws(() => parseStart(bad), GameError, JSON.stringify(bad));
  }
  assert.deepEqual(parseAction({ k: 'yetenek', v: 'sov_kalkan_darbesi', extra: 1 }), { k: 'yetenek', v: 'sov_kalkan_darbesi' });
  assert.deepEqual(parseAction({ k: 'iksir', v: 2 }), { k: 'iksir', v: 2 });
  assert.deepEqual(parseAction({ k: 'temel_saldiri', v: 'x' }), { k: 'temel_saldiri' });
  for (const bad of [null, {}, { k: 'iksir', v: 3 }, { k: 'iksir', v: '1' }, { k: 'yetenek', v: 'DROP TABLE' }, { k: 'yetenek' }]) {
    assert.throws(() => parseAction(bad), (e: GameError) => e.code === 'IG_ACTION', JSON.stringify(bad));
  }
});

test('parseGameJson: bigint tohum kayıpsız; diğer sayılar dokunulmaz', () => {
  const v = parseGameJson('{"seed": 9007199254740993, "x": {"secret_seed": -42}, "hp": 12, "seedy": 1}') as Record<string, unknown>;
  assert.equal(v.seed, 9_007_199_254_740_993n);
  assert.equal((v.x as Record<string, unknown>).secret_seed, -42n);
  assert.equal(v.hp, 12);
  assert.equal(v.seedy, 1);
});

test('gameErrorFrom / secretKeyFromEnv', () => {
  const c = gameErrorFrom('IG_CONFLICT: sürüm');
  assert.equal(c?.code, 'IG_CONFLICT');
  assert.equal(c?.status, 409);
  assert.equal(gameErrorFrom('IG_NO_CHARACTER: yok')?.status, 404);
  assert.equal(gameErrorFrom('IG_ENERGY: enerji yetersiz')?.status, 400);
  assert.equal(gameErrorFrom('duplicate key'), null);
  const env = (o: Record<string, string>) => (k: string) => o[k];
  assert.equal(secretKeyFromEnv(env({ SUPABASE_SECRET_KEYS: '{"default":"sb_secret_x"}', SUPABASE_SERVICE_ROLE_KEY: 'eyJold' })), 'sb_secret_x');
  assert.equal(secretKeyFromEnv(env({ SUPABASE_SECRET_KEYS: 'bozuk', SUPABASE_SERVICE_ROLE_KEY: 'eyJold' })), 'eyJold');
  assert.throws(() => secretKeyFromEnv(env({})), /tanımlı değil/);
});

test('PostgrestDb: game şeması başlıkları, yeni gizli anahtar Authorization\'a konmaz, IG hataları eşlenir', async () => {
  const seen: { url: string; headers: Record<string, string>; body?: string }[] = [];
  const fake = (status: number, body: string) => (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), headers: init?.headers as Record<string, string>, body: init?.body as string });
    return new Response(body, { status });
  }) as typeof fetch;
  const db = new PostgrestDb('https://x.supabase.co/', 'sb_secret_abc', fake(200, '{"battle_id":"b","seed":9007199254740993}'));
  const r = (await db.rpc('svc_battle_start', { p_user: USER })) as Record<string, unknown>;
  assert.equal(r.seed, SEED);
  assert.equal(seen[0].url, 'https://x.supabase.co/rest/v1/rpc/svc_battle_start');
  assert.equal(seen[0].headers.apikey, 'sb_secret_abc');
  assert.equal(seen[0].headers['Content-Profile'], 'game');
  assert.equal(seen[0].headers.Authorization, undefined);
  assert.deepEqual(JSON.parse(seen[0].body!), { p_user: USER });

  const legacy = new PostgrestDb('https://x.supabase.co', 'eyJhbGciOi.legacy', fake(200, 'null'));
  assert.equal(await legacy.rpc('svc_battle_load', {}), null);
  assert.equal(seen[1].headers.Authorization, 'Bearer eyJhbGciOi.legacy');

  const conflict = new PostgrestDb('https://x.supabase.co', 'sb_secret_abc', fake(400, '{"code":"P0001","message":"IG_CONFLICT: Savaş başka bir istekle güncellendi."}'));
  await assert.rejects(conflict.rpc('svc_battle_commit', {}), (e: GameError) => e.code === 'IG_CONFLICT' && e.status === 409);
  const boom = new PostgrestDb('https://x.supabase.co', 'sb_secret_abc', fake(500, 'oops'));
  await assert.rejects(boom.rpc('svc_battle_commit', {}), (e: Error) => !(e instanceof GameError) && /500/.test(e.message));

  const auth = new PostgrestDb('https://x.supabase.co', 'sb_secret_abc', fake(200, `{"id":"${USER}"}`));
  assert.equal(await auth.userIdFromToken('user.jwt'), USER);
  assert.equal(seen.at(-1)!.url, 'https://x.supabase.co/auth/v1/user');
  assert.equal(seen.at(-1)!.headers.Authorization, 'Bearer user.jwt');
  const denied = new PostgrestDb('https://x.supabase.co', 'sb_secret_abc', fake(401, '{}'));
  assert.equal(await denied.userIdFromToken('expired'), null);
});

// ------------------------------------------------------------------ işleyici (Edge Function)
const req = (body: unknown, o: { method?: string; token?: string | null } = {}) => new Request('https://fn/battle', {
  method: o.method ?? 'POST',
  headers: o.token === null ? {} : { Authorization: `Bearer ${o.token ?? 'tok'}`, 'Content-Type': 'application/json' },
  body: (o.method ?? 'POST') === 'POST' ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined,
});
const deps = (db: GameDb, user: string | null = USER) => ({ db, authenticate: async (t: string) => (t === 'tok' ? user : null), log: () => {} });

test('handler: CORS, yöntem, oturum, gövde ve hata eşleme', async () => {
  const db = new FakeDb(SNAP());
  const opt = await handle(new Request('https://fn/battle', { method: 'OPTIONS' }), deps(db));
  assert.equal(opt.status, 200);
  assert.equal(opt.headers.get('Access-Control-Allow-Origin'), '*');
  assert.equal((await handle(req(null, { method: 'GET' }), deps(db))).status, 405);
  const noTok = await handle(req({ action: 'state' }, { token: null }), deps(db));
  assert.equal(noTok.status, 401);
  assert.equal((await noTok.json()).error.code, 'IG_AUTH');
  assert.equal((await handle(req({ action: 'state' }, { token: 'bad' }), deps(db))).status, 401);
  assert.equal((await handle(req('{bozuk'), deps(db))).status, 400);
  assert.equal((await handle(req('[1,2]'), deps(db))).status, 400);
  assert.equal((await handle(req({ action: 'start', kind: 'kelle', pad: 'x'.repeat(5000) }), deps(db))).status, 413);
  assert.equal((await (await handle(req({ action: 'uç' }), deps(db))).json()).error.code, 'IG_ACTION');
  const none = await handle(req({ action: 'state' }), deps(db));
  assert.equal(none.status, 404);
  const badKind = await handle(req({ action: 'start', kind: 'kumar' }), deps(db));
  assert.equal(badKind.status, 400);
  assert.equal((await badKind.json()).error.code, 'IG_KIND');
});

test('handler: start (canlı) → turn → state → resolve; yanıtlarda tohum yok; beklenmeyen hata sızdırılmaz', async () => {
  const db = new FakeDb(SNAP());
  const r1 = await handle(req({ action: 'start', kind: 'kelle', mode: 'canli' }), deps(db));
  assert.equal(r1.status, 200);
  assert.equal(r1.headers.get('Content-Type'), 'application/json');
  const b1 = await r1.json();
  noSeed(b1);
  const r2 = await handle(req({ action: 'turn', battle_id: b1.battle_id, act: { k: 'temel_saldiri' } }), deps(db));
  const b2 = await r2.json();
  assert.equal(r2.status, 200, JSON.stringify(b2));
  assert.equal(b2.version, 2);
  const busy = await handle(req({ action: 'start', kind: 'kelle' }), deps(db));
  assert.equal((await busy.json()).error.code, 'IG_BUSY');
  const st = await (await handle(req({ action: 'state' }), deps(db))).json();
  noSeed(st);
  assert.equal(st.version, 2);
  assert.equal(st.view.tur, 1);
  const done = await (await handle(req({ action: 'resolve', battle_id: b1.battle_id }), deps(db))).json();
  assert.equal(done.status, 'bitti');
  noSeed(done);

  const broken: GameDb = { rpc: async () => { throw new Error('connection refused at 10.0.0.1'); }, catalogNames: async () => ({}) };
  const r = await handle(req({ action: 'start', kind: 'kelle' }), deps(broken));
  assert.equal(r.status, 500);
  const body = await r.json();
  assert.equal(body.error.code, 'IG_INTERNAL');
  assert.ok(!JSON.stringify(body).includes('10.0.0.1'));
});
