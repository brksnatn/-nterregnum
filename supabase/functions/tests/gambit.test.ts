// Taktik Planı (Gambit): 5 satır öncelikli EĞER/İSE çözümleyici (GDD §3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A_FIRST, character, duel, enemy, events, snapshot } from './fixtures.ts';
import { Battle, describeRule, MAX_GAMBIT_ROWS, pickGambit, resolveGambit, SeededRng } from '../_shared/engine/mod.ts';
import type { Action, GambitRule, LogEntry } from '../_shared/engine/mod.ts';

const ACTS = new Set(['saldiri', 'yetenek', 'iksir', 'sersem']);
/** O tur o tarafın yaptığı eylem: temel_saldiri | yetenek kimliği | iksir:<yuva> | sersem. */
function actionOf(log: LogEntry[], kim: 'A' | 'D', tur: number): string | undefined {
  const e = log.find((x) => x.tur === tur && x.kim === kim && ACTS.has(x.olay));
  if (!e) return undefined;
  if (e.olay === 'iksir') return `iksir:${e.kemer}`;
  if (e.olay === 'sersem') return 'sersem';
  return String(e.eylem);
}
const rowOf = (log: LogEntry[], kim: 'A' | 'D', tur: number) =>
  log.find((x) => x.olay === 'taktik' && x.kim === kim && x.tur === tur)?.satir ?? null;

/** pickGambit için iki savaşçı (tur oynamadan). */
function fighters(o: { abilities?: string[]; belt?: { pos: number; id: string; qty: number }[] } = {}) {
  const { b } = duel(character('ruhban', { abilities: o.abilities ?? ['ruh_kutsal_muhur', 'ruh_sifa_duasi'], belt: o.belt }), enemy({ hp: 40 }), A_FIRST);
  return { self: b.A, foe: b.D };
}
const pick = (rules: GambitRule[], f = fighters(), extra: { turn?: number; canDo?: (a: Action) => boolean; hasPotion?: () => boolean } = {}) =>
  pickGambit(rules, { turn: extra.turn ?? 1, self: f.self, foe: f.foe, canDo: extra.canDo ?? (() => true), hasPotion: extra.hasPotion ?? (() => false) });

const R = (k: GambitRule['if']['k'], v: number | string | undefined, then: Action): GambitRule =>
  ({ if: v === undefined ? { k } : { k, v }, then: then.v === undefined ? { k: then.k } : { k: then.k, v: then.v } });
const ATK: Action = { k: 'temel_saldiri' };
const AB = (v: string): Action => ({ k: 'yetenek', v });

test('öncelik: koşulu tutan ilk satır seçilir', () => {
  const rules = [R('tur_en_az', 3, AB('ruh_sifa_duasi')), R('her_zaman', undefined, AB('ruh_kutsal_muhur')), R('her_zaman', undefined, ATK)];
  assert.deepEqual(pick(rules, fighters(), { turn: 1 }), { action: AB('ruh_kutsal_muhur'), row: 2 });
  assert.deepEqual(pick(rules, fighters(), { turn: 3 }), { action: AB('ruh_sifa_duasi'), row: 1 });
});

test('koşul tutsa da yapılamayan satır atlanır; hiçbiri olmazsa varsayılan temel saldırı', () => {
  const rules = [R('her_zaman', undefined, AB('ruh_sifa_duasi')), R('her_zaman', undefined, AB('ruh_kutsal_muhur'))];
  const blocked = new Set(['ruh_sifa_duasi']);
  assert.deepEqual(pick(rules, fighters(), { canDo: (a) => !blocked.has(String(a.v)) }), { action: AB('ruh_kutsal_muhur'), row: 2 });
  assert.deepEqual(pick(rules, fighters(), { canDo: () => false }), { action: ATK, row: null });
  assert.deepEqual(pick([], fighters()), { action: ATK, row: null });
});

test('yalnızca ilk 5 satır okunur', () => {
  assert.equal(MAX_GAMBIT_ROWS, 5);
  const never = R('tur_esit', 99, ATK);
  const rules = [never, never, never, never, never, R('her_zaman', undefined, AB('ruh_kutsal_muhur'))];
  assert.deepEqual(pick(rules), { action: ATK, row: null });
  rules[4] = R('her_zaman', undefined, AB('ruh_sifa_duasi'));
  assert.deepEqual(pick(rules), { action: AB('ruh_sifa_duasi'), row: 5 });
});

test('koşullar: can_alti / rakip_can_alti (kesin küçük), tur, durum, iksir, bilinmeyen', () => {
  const f = fighters();
  const one = (k: GambitRule['if']['k'], v?: number | string, extra = {}) => pick([R(k, v, AB('ruh_sifa_duasi'))], f, extra).row === 1;
  f.self.hp = Math.floor(f.self.maxHp / 2);
  assert.equal(one('can_alti', 50), f.self.hp * 2 < f.self.maxHp);
  f.self.hp = Math.ceil(f.self.maxHp / 2) - 1;
  assert.equal(one('can_alti', 50), true);
  f.self.hp = f.self.maxHp;
  assert.equal(one('can_alti', 50), false);
  f.foe.hp = 11; // 40'ın %27.5'i
  assert.equal(one('rakip_can_alti', 30), true);
  assert.equal(one('rakip_can_alti', 25), false);
  f.foe.hp = 12; // tam %30: kesin küçük değil
  assert.equal(one('rakip_can_alti', 30), false);
  assert.equal(one('tur_en_az', 3, { turn: 2 }), false);
  assert.equal(one('tur_en_az', 3, { turn: 3 }), true);
  assert.equal(one('tur_esit', 3, { turn: 4 }), false);
  assert.equal(one('tur_esit', 4, { turn: 4 }), true);
  assert.equal(one('rakip_durum', 'zehir'), false);
  f.foe.statuses.set('zehir', { turns: 2, fresh: false, dice: '1d4' });
  assert.equal(one('rakip_durum', 'zehir'), true);
  assert.equal(one('kendi_durum', 'lanet'), false);
  f.self.statuses.set('lanet', { turns: 2, fresh: false });
  assert.equal(one('kendi_durum', 'lanet'), true);
  assert.equal(one('iksir_var', undefined, { hasPotion: () => false }), false);
  assert.equal(one('iksir_var', undefined, { hasPotion: () => true }), true);
  assert.equal(one('yetenek_hazir', 'ruh_sifa_duasi', { turn: 1 }), true);
  f.self.abilities.get('ruh_sifa_duasi')!.readyAt = 5;
  assert.equal(one('yetenek_hazir', 'ruh_sifa_duasi', { turn: 4 }), false);
  assert.equal(one('yetenek_hazir', 'olmayan_yetenek'), false);
  assert.equal(one('bilinmeyen' as never, 1), false);
  assert.equal(pick([{ if: undefined, then: ATK } as never, R('her_zaman', undefined, ATK)]).row, 2, 'bozuk satır atlanır');
});

test('savaşta: öncelik + bekleme süreleri + varsayılan, her seçim "taktik" satırıyla günlüğe yazılır', () => {
  const gambit = [
    R('tur_esit', 1, AB('sov_zirh_delen_vurus')), // 3 tur bekleme
    R('yetenek_hazir', 'sov_zirh_delen_vurus', AB('sov_zirh_delen_vurus')),
    R('her_zaman', undefined, AB('sov_kalkan_darbesi')), // 3 tur bekleme
  ];
  const A = character('sovalye', { level: 10, stats: { str: 14, con: 16 }, abilities: ['sov_zirh_delen_vurus', 'sov_kalkan_darbesi'], gambit });
  const D = enemy({ hp: 1000, attacks: [{ name: 'Tokat', hit: -20, dice: '1d4' }] });
  const b = new Battle(snapshot(A, D), 'kelle', new SeededRng(7n), {
    names: { sov_zirh_delen_vurus: 'Zırh Delen Vuruş', sov_kalkan_darbesi: 'Kalkan Darbesi' },
  });
  for (let t = 1; t <= 8; t++) b.playRound();
  const got = [1, 2, 3, 4, 5, 6, 7, 8].map((t) => [rowOf(b.log, 'A', t), actionOf(b.log, 'A', t)]);
  assert.deepEqual(got, [
    [1, 'sov_zirh_delen_vurus'],
    [3, 'sov_kalkan_darbesi'],
    [null, 'temel_saldiri'],
    [2, 'sov_zirh_delen_vurus'],
    [3, 'sov_kalkan_darbesi'],
    [null, 'temel_saldiri'],
    [2, 'sov_zirh_delen_vurus'],
    [3, 'sov_kalkan_darbesi'],
  ]);
  const first = events(b, 'taktik')[0];
  assert.equal(first.msg, 'Taktik Planı 1. satır: EĞER tur = 1 İSE Zırh Delen Vuruş.');
});

test('iksir satırı: can %50 altında iç; savaş başına 2 iksir sınırından sonra satır atlanır', () => {
  const gambit = [R('can_alti', 50, { k: 'iksir', v: 1 }), R('her_zaman', undefined, ATK)];
  const A = character('sovalye', { level: 5, stats: { con: 14 }, gambit, belt: [{ pos: 1, id: 'iksir_can_kucuk', qty: 5 }] });
  const D = enemy({ hp: 1000, attacks: [{ name: 'Pençe', hit: 30, dice: '1d4', bonus: 3 }] });
  const b = new Battle(snapshot(A, D), 'kelle', new SeededRng(11n));
  b.runToEnd();
  const drinks = events(b, 'iksir');
  assert.equal(drinks.length, 2);
  for (const d of drinks) assert.equal(rowOf(b.log, 'A', d.tur), 1);
  // 2 iksirden sonra can %50 altındayken bile temel saldırı.
  const later = b.log.filter((e) => e.olay === 'saldiri' && e.kim === 'A' && e.tur > drinks[1].tur);
  assert.ok(later.length > 0);
  assert.deepEqual(b.potionsUsed(), [{ id: 'iksir_can_kucuk', qty: 2 }]);
  assert.equal(b.result, 'yenilgi');
});

test('PvP (arena/kelle): iki taraf da kendi Taktik Planı ile oynar', () => {
  const A = character('haydut', { name: 'Gölge', level: 5, stats: { con: 16 }, abilities: ['hay_derin_kesik'], gambit: [R('yetenek_hazir', 'hay_derin_kesik', AB('hay_derin_kesik'))] });
  const D = character('ruhban', { name: 'Rahip', level: 5, stats: { con: 16 }, abilities: ['ruh_kutsal_muhur'], gambit: [R('yetenek_hazir', 'ruh_kutsal_muhur', AB('ruh_kutsal_muhur'))] });
  const b = resolveGambit(snapshot(A, D), 'arena', 99n);
  assert.ok(b.finished);
  assert.equal(actionOf(b.log, 'A', 1), 'hay_derin_kesik');
  assert.equal(actionOf(b.log, 'D', 1), 'ruh_kutsal_muhur');
  assert.equal(rowOf(b.log, 'D', 1), 1);
});

test('describeRule: okunur Türkçe satır', () => {
  assert.equal(describeRule(R('can_alti', 40, { k: 'iksir', v: 2 })), 'EĞER canım %40 altında İSE iksir (kemer 2)');
  assert.equal(describeRule(R('rakip_durum', 'kanama', AB('hay_arka_darbe')), { hay_arka_darbe: 'Arka Darbe' }), 'EĞER rakip kanama İSE Arka Darbe');
  assert.equal(describeRule(R('her_zaman', undefined, ATK)), 'EĞER her zaman İSE temel saldırı');
});
