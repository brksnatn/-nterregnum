// YALNIZCA YEREL TEST (run_local.sh çağırır). Canlı veritabanına ASLA bağlanmaz.
//
// Savaş motoru + servis katmanını GERÇEK game.svc_battle_start / load / commit fonksiyonlarına
// karşı uçtan uca çalıştırır. Edge Function'daki PostgREST çağrılarının yerine psql kullanır:
// her RPC "service_role" rolüyle çağrılır (Edge Function'ın gizli anahtarla yaptığı gibi).
// Seed'li veritabanı (ig_seed) bekler; kendi oyuncularını, kelle ilanını ve boss'unu ekler.
//
//   PGHOST=/var/lib/postgresql PGPORT=54329 PGUSER=postgres node supabase/tests/engine_e2e.ts
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { GameError, gameErrorFrom, parseGameJson } from '../functions/_shared/db.ts';
import type { GameDb } from '../functions/_shared/db.ts';
import { fingerprint, playTurn, resolveBattle, runWar, startBattle } from '../functions/_shared/battle_service.ts';
import type { BattleResponse } from '../functions/_shared/battle_service.ts';
import { ENGINE_VERSION, replay } from '../functions/_shared/engine/mod.ts';
import type { Action, BattleKind, ClassId, LogEntry, Snapshot } from '../functions/_shared/engine/mod.ts';

const DB = process.env.IG_SEED_DB ?? 'ig_seed';

function psql(sql: string): string {
  const r = spawnSync('psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-d', DB], { input: sql, encoding: 'utf8' });
  if (r.status !== 0) {
    const m = /ERROR:\s+(.*)/.exec(r.stderr ?? '');
    const msg = m ? m[1].trim() : (r.stderr || r.error?.message || 'psql hatası');
    throw gameErrorFrom(msg) ?? new Error(msg);
  }
  return r.stdout.trim();
}

function lit(v: unknown): string {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number' || typeof v === 'bigint') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return `'${v.replace(/'/g, "''")}'`;
  return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
}

/** Edge Function'daki PostgrestDb'nin psql eşi: aynı RPC'ler, aynı BigInt tohum çözümü. */
class PsqlDb implements GameDb {
  async rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    if (!/^(svc_battle_(start|load|commit)|svc_war_next)$/.test(fn)) throw new Error(`izin verilmeyen rpc ${fn}`);
    const named = Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(', ');
    const out = psql(`set role service_role;\nselect game.${fn}(${named})::text;`);
    return out ? parseGameJson(out) : null;
  }

  #names: Record<string, string> | null = null;
  async catalogNames(): Promise<Record<string, string>> {
    this.#names ??= JSON.parse(psql(`select coalesce(jsonb_object_agg(id, name), '{}')::text from (
        select id, name from game.abilities union all select id, name from game.stack_defs
        union all select id, name from game.item_bases) t;`));
    return this.#names!;
  }
}

const q1 = (sql: string) => psql(sql);
const qj = <T>(sql: string): T => parseGameJson(psql(sql)) as T;
let passed = 0;
function ok(cond: unknown, msg: string): void {
  assert.ok(cond, msg);
  passed++;
  console.log(`ok  ${msg}`);
}

// ----------------------------------------------------------------------------- kurulum
const CLASSES: { cls: ClassId; name: string; uid: string; stats: Record<string, number> }[] = [
  { cls: 'sovalye', name: 'Alparslan', uid: 'e2e00001-0000-4000-8000-000000000001', stats: { str: 15, dex: 12, con: 14, int: 8, wis: 10, cha: 13 } },
  { cls: 'silahsor', name: 'Bahadir', uid: 'e2e00001-0000-4000-8000-000000000002', stats: { str: 8, dex: 15, con: 14, int: 12, wis: 13, cha: 10 } },
  { cls: 'simyaci', name: 'Cemile', uid: 'e2e00001-0000-4000-8000-000000000003', stats: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 } },
  { cls: 'ruhban', name: 'Dervis', uid: 'e2e00001-0000-4000-8000-000000000004', stats: { str: 12, dex: 8, con: 14, int: 10, wis: 15, cha: 13 } },
  { cls: 'haydut', name: 'Esref', uid: 'e2e00001-0000-4000-8000-000000000005', stats: { str: 8, dex: 15, con: 14, int: 12, wis: 10, cha: 13 } },
  { cls: 'buyucu', name: 'Feride', uid: 'e2e00001-0000-4000-8000-000000000006', stats: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 } },
];
const FIRST_ABILITY: Record<ClassId, [string, string]> = {
  sovalye: ['sov_zirh_delen_vurus', 'sov_kalkan_darbesi'], silahsor: ['sil_cakmakli_salvo', 'sil_isaretli_atis'],
  simyaci: ['sim_yakici_karisim', 'sim_zehir_sisesi'], ruhban: ['ruh_susturma_ayini', 'ruh_kutsal_muhur'],
  haydut: ['hay_aldatma_hamlesi', 'hay_derin_kesik'], buyucu: ['buy_kan_sunagi', 'buy_kan_ayini'],
};

/** İstemci gibi: "authenticated" rolü + JWT iddiası, RLS açık. Son sorgunun çıktısını döndürür. */
const asUser = (uid: string, sql: string) =>
  q1(`select set_config('request.jwt.claims', json_build_object('sub', '${uid}', 'role', 'authenticated')::text, false) is null;
      set role authenticated;\n${sql}\nreset role;`).split('\n').at(-1)!;

q1(`insert into auth.users (id) values ${CLASSES.map((c) => `('${c.uid}')`).join(', ')};
    insert into public.profiles (id, handle, role, is_confirmed, is_suspended, earned_badges) values
    ${CLASSES.map((c) => `('${c.uid}', '${c.name.toLowerCase()}', 'member', true, false, '{}')`).join(', ')};`);
for (const c of CLASSES) {
  asUser(c.uid, `select game.character_create(${lit(c.name)}, '${c.cls}', ${lit(c.stats)});`);
}
q1(`update game.characters set level = 5, energy = 100, energy_at = now()
     where user_id in (${CLASSES.map((c) => `'${c.uid}'`).join(', ')});`);
for (const c of CLASSES) {
  const [a1, a2] = FIRST_ABILITY[c.cls];
  const rules = [
    { if: { k: 'can_alti', v: 40 }, then: { k: 'iksir', v: 1 } },
    { if: { k: 'yetenek_hazir', v: a1 }, then: { k: 'yetenek', v: a1 } },
    { if: { k: 'her_zaman' }, then: { k: 'yetenek', v: a2 } },
  ];
  asUser(c.uid, `select game.gambit_save('pve', ${lit(rules)}); select game.gambit_save('pvp', ${lit(rules)});`);
}
ok(Number(q1(`select count(*) from game.characters where user_id::text like 'e2e00001-%' and level = 5`)) === 6, 'kurulum: 6 sınıftan seviye 5 karakter, Taktik Planları kayıtlı');

const db = new PsqlDb();
const charId = (uid: string) => q1(`select id from game.characters where user_id = '${uid}'`);
const refill = () => q1(`update game.characters set energy = 100, energy_at = now(), dungeon_tickets = 6, arena_tickets = 6
                          where user_id::text like 'e2e00001-%';`);

interface Stored {
  status: string; result: string | null; seed: bigint | null; turns: number; version: number; kind: BattleKind;
  engine_version: string; snapshot: Snapshot; state: { actions?: (Action | null)[]; gambit_from?: number; skill?: string };
  log: LogEntry[]; rewards: Record<string, unknown>; damage_dealt: number;
}
const stored = (id: string) => qj<Stored>(`select to_jsonb(b)::text from game.battles b where id = '${id}'`);

/** Biten savaş: açıklanan tohum + saklı eylemlerle yeniden oynat → saklı günlükle birebir. */
async function verifyFinished(res: BattleResponse, label: string): Promise<Stored> {
  const row = stored(res.battle_id);
  ok(row.status === 'bitti' && row.result === res.result, `${label}: savaş bitti (${row.result}, ${row.turns} tur)`);
  ok(typeof row.seed === 'bigint', `${label}: tohum bitince battles.seed'de açıklandı`);
  ok(row.engine_version === ENGINE_VERSION, `${label}: motor sürümü ${ENGINE_VERSION}`);
  const actions = row.state.actions ?? [];
  const b = replay(row.snapshot, row.kind, row.seed!, actions, { names: await db.catalogNames() });
  if (!b.finished) b.runToEnd();
  ok(b.log.length === row.log.length && b.log.every((e, i) => fingerprint(e) === fingerprint(row.log[i])),
    `${label}: açıklanan tohumla yeniden oynatma saklı günlüğü (${row.log.length} satır) birebir üretir`);
  ok(b.result === row.result && b.turn === row.turns, `${label}: sonuç ve tur sayısı tutarlı`);
  ok(!JSON.stringify(res).includes(String(row.seed)), `${label}: istemci yanıtında tohum yok`);
  return row;
}

// ----------------------------------------------------------------------------- 1 · Gambit kontrat × 6 sınıf
for (const c of CLASSES) {
  refill();
  const cid = charId(c.uid);
  const before = qj<{ xp: number; gold: number; qty: number }>(`select json_build_object('xp', xp, 'gold', gold,
      'qty', coalesce((select qty from game.stacks where owner_id = ch.id and def_id = 'iksir_can_kucuk'), 0))::text
      from game.characters ch where id = '${cid}'`);
  const res = await startBattle(db, c.uid, { kind: 'kontrat', ref: 'han_mahzeni_kopekler', mode: 'gambit' });
  ok(res.status === 'bitti' && res.version === 1, `${c.cls}: Gambit kontratı tek commit'te çözüldü`);
  const row = await verifyFinished(res, `${c.cls}/kontrat`);
  ok(row.state.skill === 'basari' || row.state.skill === 'basarisiz', `${c.cls}: yetenek zarı sonucu state.skill'de (${row.state.skill})`);
  const tactics = row.log.filter((e) => e.olay === 'taktik' && e.kim === 'A').length;
  ok(tactics > 0, `${c.cls}: Taktik Planı satırları günlükte (${tactics})`);
  const after = qj<{ xp: number; gold: number; qty: number }>(`select json_build_object('xp', xp, 'gold', gold,
      'qty', coalesce((select qty from game.stacks where owner_id = ch.id and def_id = 'iksir_can_kucuk'), 0))::text
      from game.characters ch where id = '${cid}'`);
  const drunk = row.log.filter((e) => e.olay === 'iksir' && e.kim === 'A').length;
  const looted = ((row.rewards.loot as { stacks?: { id: string; qty: number }[] } | undefined)?.stacks ?? [])
    .filter((x) => x.id === 'iksir_can_kucuk').reduce((n, x) => n + x.qty, 0);
  ok(before.qty - drunk + looted === after.qty, `${c.cls}: içilen ${drunk} iksir stoktan düştü (ganimetten +${looted})`);
  if (row.result === 'zafer') ok(after.xp > before.xp && after.gold > before.gold, `${c.cls}: zafer ödülü (XP ${before.xp}→${after.xp}, altın ${before.gold}→${after.gold})`);
}

// ----------------------------------------------------------------------------- 2 · Canlı mod
{
  refill();
  const c = CLASSES[0];
  const start = await startBattle(db, c.uid, { kind: 'kontrat', ref: 'cep_kesen_cete', mode: 'canli' });
  ok(start.status === 'devam' && start.version === 1 && start.log.at(-1)?.olay === 'inisiyatif', 'canlı: hazırlık commit edildi (yetenek zarı + inisiyatif)');
  const open = stored(start.battle_id);
  ok(open.seed === null, 'canlı: açık savaşta battles.seed boş (tohum gizli)');
  assert.throws(() => asUser(c.uid, `select count(*) from game.battle_seeds;`), /permission denied/);
  ok(asUser(c.uid, `select count(*) from game.battles where seed is not null and status = 'devam';`) === '0', 'canlı: oyuncu battle_seeds tablosunu okuyamaz; açık savaşın tohumu görünmez');

  await assert.rejects(playTurn(db, c.uid, start.battle_id, { k: 'iksir', v: 2 }), (e: GameError) => e.code === 'IG_ACTION');
  ok(stored(start.battle_id).version === 1, 'canlı: geçersiz eylem reddedildi, commit yok');
  await assert.rejects(db.rpc('svc_battle_commit', { p_battle: start.battle_id, p_version: 0, p_state: {}, p_log: [], p_turns: 0 }),
    (e: GameError) => e.code === 'IG_CONFLICT' && e.status === 409);
  ok(true, 'canlı: eski sürümle commit IG_CONFLICT (409)');

  const plan: Action[] = [{ k: 'yetenek', v: 'sov_kalkan_darbesi' }, { k: 'temel_saldiri' }, { k: 'yetenek', v: 'sov_zirh_delen_vurus' }];
  let res = start;
  for (const a of plan) {
    if (res.status !== 'devam') break;
    res = await playTurn(db, c.uid, start.battle_id, a);
    ok(res.log.length > 0 && res.log.every((e) => e.tur === res.view.tur), `canlı: ${res.view.tur}. tur oynandı (${a.k}${a.v ? ' ' + a.v : ''}), yalnızca yeni satırlar döndü`);
  }
  const mid = stored(start.battle_id);
  ok(mid.log.length > 0 && (mid.state.actions?.length ?? 0) === Math.min(plan.length, mid.turns), 'canlı: eylemler state.actions\'ta, günlük jsonb\'de birikiyor');
  if (res.status === 'devam') {
    res = await resolveBattle(db, c.uid, null);
    ok(res.status === 'bitti', 'canlı → Hızlı Çöz: kalan turlar Taktik Planı ile bitti');
    ok(stored(start.battle_id).state.gambit_from === mid.turns, 'canlı → Hızlı Çöz: gambit_from = canlı tur sayısı');
  }
  await verifyFinished(res, 'canlı/kontrat');
}

// ----------------------------------------------------------------------------- 3 · Motor sürümü uyuşmazlığı
{
  refill();
  const c = CLASSES[1];
  const s = await startBattle(db, c.uid, { kind: 'kontrat', ref: 'han_mahzeni_kopekler', mode: 'canli' });
  q1(`update game.battles set engine_version = 'd20-0.0.1' where id = '${s.battle_id}'`);
  await assert.rejects(playTurn(db, c.uid, s.battle_id, { k: 'temel_saldiri' }), (e: GameError) => e.code === 'IG_ENGINE' && e.status === 409);
  ok(true, 'eski motor sürümlü açık savaş: IG_ENGINE (409), yeniden oynatılmaz');
  q1(`update game.battles set engine_version = '${ENGINE_VERSION}' where id = '${s.battle_id}'`);
  q1(`update game.battles set snapshot = jsonb_set(snapshot, '{defender,hp}', '999') where id = '${s.battle_id}'`);
  await assert.rejects(playTurn(db, c.uid, s.battle_id, { k: 'temel_saldiri' }), (e: GameError) => e.code === 'IG_REPLAY');
  ok(true, 'anlık görüntüsü değiştirilmiş savaş: determinizm bekçisi IG_REPLAY');
  asUser(c.uid, `select game.battle_forfeit();`);
  ok(stored(s.battle_id).status === 'bitti', 'açık savaştan çekilme (battle_forfeit)');
}

// ----------------------------------------------------------------------------- 4 · Zindan (dalgalar)
{
  refill();
  const c = CLASSES[0];
  const res = await startBattle(db, c.uid, { kind: 'zindan', ref: '1', mode: 'gambit' });
  const row = await verifyFinished(res, 'zindan/kat 1');
  ok((row.snapshot.context.waves?.length ?? 0) === 2, 'zindan: 2 dalgalı kat anlık görüntüde');
  if (row.result === 'zafer') {
    ok(row.log.some((e) => e.olay === 'dalga'), 'zindan: dalga geçişi günlükte');
    ok(q1(`select dungeon_floor from game.characters where user_id = '${c.uid}'`) === '1', 'zindan: kat ilerlemesi kaydedildi');
  }
}

// ----------------------------------------------------------------------------- 5 · Arena (PvP, iki Taktik Planı)
{
  refill();
  const [a, d] = [CLASSES[3], CLASSES[4]];
  await assert.rejects(startBattle(db, a.uid, { kind: 'arena', opponent: charId(d.uid), mode: 'canli' }), (e: GameError) => e.code === 'IG_MODE');
  ok(true, 'arena: canlı mod reddedilir (PvP yalnızca Gambit)');
  const res = await startBattle(db, a.uid, { kind: 'arena', opponent: charId(d.uid), mode: 'gambit' });
  const row = await verifyFinished(res, 'arena');
  ok(row.snapshot.defender.type === 'karakter' && row.log.some((e) => e.olay === 'taktik' && e.kim === 'D'), 'arena: savunan da kendi Taktik Planını oynadı');
  ok(Number(q1(`select count(*) from game.arena_ratings where char_id in ('${charId(a.uid)}', '${charId(d.uid)}')`)) === 2, 'arena: onur puanları işlendi');
}

// ----------------------------------------------------------------------------- 6 · Dünya Boss'u (ortak can havuzu)
{
  refill();
  const bossId = q1(`insert into game.world_bosses (enemy_id, name, max_hp, hp, starts_at, ends_at)
                     values ('kara_baron', 'Kara Baron (e2e)', 5000, 4000, now() - interval '1 hour', now() + interval '1 hour') returning id`);
  const c = CLASSES[5];
  const res = await startBattle(db, c.uid, { kind: 'boss', ref: bossId, mode: 'gambit' });
  const row = await verifyFinished(res, 'boss');
  ok(row.snapshot.context.boss?.hp === 4000, 'boss: kalan can havuzu anlık görüntüde');
  const hp = Number(q1(`select hp from game.world_bosses where id = '${bossId}'`));
  const dealt = row.log.at(-1)!.hasar as { A: number };
  ok(Number(row.damage_dealt) === dealt.A && hp === 4000 - dealt.A, `boss: motorun saydığı ${dealt.A} hasar havuzdan düştü (4000 → ${hp})`);
}

// ----------------------------------------------------------------------------- 7 · Kelle ilanı
{
  refill();
  const bountyId = q1(`insert into game.bounties (enemy_id, title, starts_at, ends_at)
                       values ('veba_kopegi', 'Kuduz köpek (e2e)', now() - interval '1 hour', now() + interval '1 day') returning id`);
  const c = CLASSES[2];
  const res = await startBattle(db, c.uid, { kind: 'kelle', ref: bountyId, mode: 'gambit' });
  const row = await verifyFinished(res, 'kelle');
  const claims = Number(q1(`select count(*) from game.bounty_claims where bounty_id = '${bountyId}'`));
  ok(claims === (row.result === 'zafer' ? 1 : 0), `kelle: ödül kaydı ${claims}`);
}

// ----------------------------------------------------------------------------- 8 · Çok tohum: canlı + Gambit karışık
{
  let n = 0;
  for (let round = 0; round < 3; round++) {
    for (const c of CLASSES) {
      refill();
      const s = await startBattle(db, c.uid, { kind: 'kontrat', ref: 'han_mahzeni_kopekler', mode: 'canli' });
      let res = s;
      for (let t = 0; t < 2 && res.status === 'devam'; t++) res = await playTurn(db, c.uid, s.battle_id, { k: 'temel_saldiri' });
      if (res.status === 'devam') res = await resolveBattle(db, c.uid, s.battle_id);
      const row = stored(s.battle_id);
      const b = replay(row.snapshot, 'kontrat', row.seed!, row.state.actions ?? [], { names: await db.catalogNames() });
      if (!b.finished) b.runToEnd();
      assert.ok(b.log.every((e, i) => fingerprint(e) === fingerprint(row.log[i])) && b.log.length === row.log.length, `${c.cls} tur ${round}`);
      n++;
    }
  }
  ok(n === 18, '18 karışık (canlı → Hızlı Çöz) savaş, açıklanan tohumla birebir yeniden üretildi');
}


// ----------------------------------------------------------------------------- 9 · Cemiyet: baskın, Kütüphane, Mahzen, savaş zinciri
{
  refill();
  const cids = CLASSES.map((c) => charId(c.uid));
  const ga = q1(`insert into game.guilds (name, tag, created_by, lv_konak, lv_kutuphane, lv_mahzen, lv_savas_odasi)
                 values ('E2E Divan', 'EDV', '${cids[0]}', 5, 5, 3, 3) returning id`);
  const gb = q1(`insert into game.guilds (name, tag, created_by, lv_konak, lv_kutuphane, lv_mahzen, lv_savas_odasi)
                 values ('E2E Gölge', 'EGL', '${cids[3]}', 5, 0, 0, 3) returning id`);
  q1(`insert into game.guild_members (char_id, guild_id, rank) values
      ('${cids[0]}', '${ga}', 'ustat'), ('${cids[1]}', '${ga}', 'kidemli'), ('${cids[2]}', '${ga}', 'cirak'),
      ('${cids[3]}', '${gb}', 'ustat'), ('${cids[4]}', '${gb}', 'kidemli'), ('${cids[5]}', '${gb}', 'cirak');`);
  q1(`update game.characters set level = 5 + (case id ${cids.map((id, i) => `when '${id}' then ${i}`).join(' ')} end) where id in (${cids.map((id) => `'${id}'`).join(',')});`);

  // Baskın: ortak boss canı havuzdan düşer
  const raid = q1(`select (game._raid_ensure('${ga}')).id`);
  const hp0 = Number(q1(`select (state ->> 'hp')::bigint from game.guild_raids where id = '${raid}'`));
  refill();
  const res = await startBattle(db, CLASSES[0].uid, { kind: 'baskin', ref: raid, mode: 'gambit' });
  const row = await verifyFinished(res, 'baskın');
  const dealt = row.log.at(-1)!.hasar as { A: number };
  const hp1 = Number(q1(`select (state ->> 'hp')::bigint from game.guild_raids where id = '${raid}'`));
  ok(row.snapshot.context.boss?.hp === hp0 && Number(row.damage_dealt) === Math.min(dealt.A, hp0) && hp1 === hp0 - Number(row.damage_dealt),
    `baskın: motorun saydığı ${dealt.A} hasar kat canından düştü (${hp0} → ${hp1})`);
  ok(Number(q1(`select hits from game.guild_raid_hits where raid_id = '${raid}' and char_id = '${cids[0]}'`)) === 1, 'baskın: vuruş kaydı işlendi');

  // Simya Mahzeni: iksir etkisi +9 (Sv.3 × 3)
  {
    const b = replay(row.snapshot, 'baskin', row.seed!, [], { names: await db.catalogNames() });
    ok(b.A.potionPct >= 9, `mahzen: anlık görüntüdeki iksir etkisi savaşçıya işledi (potionPct ${b.A.potionPct})`);
  }

  // Kütüphane & Arşiv: başarısız yetenek zarı bir kez yinelenir, hak haftalık tüketilir
  let rerolled: Stored | null = null;
  for (let i = 0; i < 40 && !rerolled; i++) {
    refill();
    q1(`delete from game.guild_weekly_use where char_id = '${cids[1]}'`);
    const r = await startBattle(db, CLASSES[1].uid, { kind: 'kontrat', ref: 'han_mahzeni_kopekler', mode: 'gambit' });
    const st = stored(r.battle_id);
    if (st.log.some((e) => e.olay === 'yetenek_zari_tekrar')) {
      await verifyFinished(r, 'kütüphane/yeniden atış');
      rerolled = st;
    }
  }
  ok(rerolled !== null, 'kütüphane: başarısız yetenek zarı yeniden atıldı (günlükte yetenek_zari_tekrar)');
  ok(rerolled!.log.filter((e) => e.olay === 'yetenek_zari').length === 1 && (rerolled!.state as { reroll_used?: boolean }).reroll_used === true,
    'kütüphane: state.reroll_used işaretli');
  ok(Number(q1(`select rerolls from game.guild_weekly_use where char_id = '${cids[1]}'`)) === 1, 'kütüphane: haftalık hak düştü (1)');
  refill();
  let used = 0;
  for (let i = 0; i < 6; i++) {   // hak bittiyse artık yeniden atış olmaz
    refill();
    const r = await startBattle(db, CLASSES[1].uid, { kind: 'kontrat', ref: 'han_mahzeni_kopekler', mode: 'gambit' });
    if (stored(r.battle_id).log.some((e) => e.olay === 'yetenek_zari_tekrar')) used++;
  }
  ok(used === 0, 'kütüphane: haftalık hak bitince yeniden atış yok');

  // Cemiyet Savaşı: Edge "war" eylemi tüm eleme zincirini çözer
  const war = q1(`insert into game.guild_wars (attacker_guild, defender_guild, declared_by, starts_at, declared_at)
                  values ('${ga}', '${gb}', '${cids[0]}', now(), now() - interval '13 hours') returning id`);
  q1(`insert into game.guild_war_roster (war_id, char_id, guild_id) values
      ${cids.map((id, i) => `('${war}', '${id}', '${i < 3 ? ga : gb}')`).join(', ')};`);
  const out = await runWar(db, CLASSES[2].uid, war);
  ok(out.done === true && out.matches >= 3 && out.matches <= 5, `savaş: zincir tek istekte çözüldü (${out.matches} maç)`);
  const w = qj<{ status: string; winner_guild: string | null; summary: Record<string, number> }>(
    `select to_jsonb(w)::text from game.guild_wars w where id = '${war}'`);
  ok(w.status === 'bitti' && (w.winner_guild === ga || w.winner_guild === gb), 'savaş: bitti ve galip cemiyet belli');
  const ms = qj<{ id: number; battle_id: string; winner_char: string | null; attacker_char: string; defender_char: string }[]>(
    `select coalesce(jsonb_agg(to_jsonb(m) order by m.round), '[]')::text from game.guild_war_matches m where war_id = '${war}'`);
  ok(ms.length === out.matches && ms.every((m) => m.battle_id), 'savaş: her maç bir savaş kaydıyla arşivlendi');
  let carried = 0;
  for (let i = 0; i < ms.length; i++) {
    const r = stored(ms[i].battle_id);
    const b = replay(r.snapshot, 'cemiyet_savasi', r.seed!, [], { names: await db.catalogNames() });
    if (!b.finished) b.runToEnd();
    assert.ok(b.log.length === r.log.length && b.log.every((e, k) => fingerprint(e) === fingerprint(r.log[k])), `maç ${i + 1} yeniden oynatma`);
    ok(r.status === 'bitti' && r.kind === 'cemiyet_savasi', `savaş: ${i + 1}. maç (${r.result}) açıklanan tohumla birebir yeniden üretildi`);
    if (i > 0) {
      const prev = ms[i - 1];
      const prevView = stored(prev.battle_id).state as { view?: { A: { can: number }; D: { can: number } } };
      const winnerWasA = prev.winner_char === prev.attacker_char;
      const keptA = ms[i].attacker_char === prev.attacker_char;
      const keptD = ms[i].defender_char === prev.defender_char;
      if (prev.winner_char && winnerWasA && keptA) {
        ok((r.snapshot.attacker as { start_hp?: number }).start_hp === prevView.view!.A.can, `savaş: ${i + 1}. maçta saldıran kalan canını (${prevView.view!.A.can}) taşıdı`);
        carried++;
      } else if (prev.winner_char && !winnerWasA && keptD) {
        ok((r.snapshot.defender as { start_hp?: number }).start_hp === prevView.view!.D.can, `savaş: ${i + 1}. maçta savunan kalan canını (${prevView.view!.D.can}) taşıdı`);
        carried++;
      }
    }
  }
  ok(carried >= 1, `savaş: en az bir maçta kalan can bir sonrakine taşındı (${carried})`);
  const levels = ms.map((m) => Number(q1(`select level from game.characters where id = '${m.attacker_char}'`)));
  ok(levels[0] === 5 && Number(q1(`select level from game.characters where id = '${ms[0].defender_char}'`)) === 8, 'savaş: ilk maç iki tarafın en düşük seviyelileri (5 vs 8)');
  ok(Number(q1(`select count(*) from game.announcements where kind = 'cemiyet_savasi' and ref = '${war}'`)) === 1, 'savaş: sonuç Tellal duyurusu olarak kuyrukta');
}

console.log(`UCTAN UCA TAMAM (${passed} kontrol)`);
