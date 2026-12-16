// Savaş içi d20 kuralları: senaryolu zarla (ScriptedDice) her zarın sırası ve sonucu denetlenir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A_FIRST, character, D_FIRST, duel, enemy, events, item } from './fixtures.ts';
import type { LogEntry } from '../_shared/engine/mod.ts';

const yet = (v: string) => ({ k: 'yetenek' as const, v });
const attacks = (b: { log: LogEntry[] }, kim: 'A' | 'D', tur?: number) =>
  b.log.filter((e) => e.olay === 'saldiri' && e.kim === kim && (tur === undefined || e.tur === tur));

test('Nat 20: kesin isabet ve hasar zarı ×2 (değiştirici bir kez)', () => {
  const A = character('sovalye', { stats: { str: 16 } });
  const { b, dice } = duel(A, enemy({ ac: 15, hp: 100 }), [...A_FIRST, 'd20:20', 'd8:5', 'd8:7', 'd20:1']);
  b.playRound();
  const [hit] = attacks(b, 'A');
  assert.equal(hit.sonuc, 'kritik');
  assert.equal(hit.toplam_hasar, 5 + 7 + 3);
  assert.equal(b.D.hp, 85);
  assert.equal(attacks(b, 'D')[0].sonuc, 'kesin_iska');
  assert.equal(dice.remaining, 0);
});

test('Nat 20, AC ne kadar yüksek olursa olsun isabet eder', () => {
  const { b } = duel(character('sovalye', { stats: { str: 16 } }), enemy({ ac: 40, hp: 100 }), [...A_FIRST, 'd20:20', 'd8:1', 'd8:1', 'd20:1']);
  b.playRound();
  assert.equal(attacks(b, 'A')[0].sonuc, 'kritik');
  assert.equal(b.D.hp, 100 - 5);
});

test('Nat 1: +25 isabetle bile kesin ıska', () => {
  const A = character('sovalye', { stats: { str: 16 }, items: [item('demir_kilic', { affixes: [{ id: 'hit_p', v: 20 }] })] });
  const { b } = duel(A, enemy({ ac: 15 }), [...A_FIRST, 'd20:1', 'd20:1']);
  b.playRound();
  const [a] = attacks(b, 'A');
  assert.equal(a.bonus, 25);
  assert.equal(a.sonuc, 'kesin_iska');
  assert.equal(b.D.hp, 30);
});

test('isabet = d20 + Prof + stat mod + silah bonusu ≥ AC (eşitlik isabet)', () => {
  const A = character('sovalye', { level: 5, stats: { str: 16 }, items: [item('demir_kilic', { affixes: [{ id: 'hit_p', v: 1 }] })] });
  // Prof 3 (sv.5) + STR 3 + hit_p 1 = +7 → d20 8 = 15 = AC 15
  const { b } = duel(A, enemy({ ac: 15, hp: 100 }), [...A_FIRST, 'd20:8', 'd8:4', 'd20:1']);
  b.playRound();
  const [a] = attacks(b, 'A');
  assert.equal(a.bonus, 7);
  assert.equal(a.sonuc, 'isabet');
  assert.equal(a.toplam_hasar, 4 + 3);
});

test('yetenek zarı başarılı: yalnızca 1. turda Avantaj (2d20, yüksek)', () => {
  const ctx = { contract: { id: 'c', name: 'c', skill_check: { stat: 'str' as const, dc: 11 } } };
  const { b, dice } = duel(character('sovalye', { stats: { str: 16 } }), enemy({ ac: 15, hp: 100 }), [
    'd20:6', // yetenek zarı 6 + STR 3 + Prof 2 = 11 ≥ 11
    ...A_FIRST,
    'd20:3', 'd20:17', 'd8:4', 'd20:1', // 1. tur: Avantaj → 17
    'd20:3', 'd20:1', // 2. tur: normal → 3
  ], { kind: 'kontrat', context: ctx });
  assert.equal(b.skill, 'basari');
  b.playRound();
  b.playRound();
  const [r1] = attacks(b, 'A', 1);
  const [r2] = attacks(b, 'A', 2);
  assert.equal(r1.kenar, 'avantaj');
  assert.deepEqual(r1.zar, [3, 17]);
  assert.equal(r1.secilen, 17);
  assert.equal(r2.kenar, 'normal');
  assert.equal(r2.sonuc, 'iska');
  assert.equal(dice.remaining, 0);
});

test('yetenek zarı başarısız: düşmanın ilk saldırısı Avantajlı, sonrakiler normal', () => {
  const ctx = { contract: { id: 'c', name: 'c', skill_check: { stat: 'str' as const, dc: 11 } } };
  const { b } = duel(character('sovalye', { stats: { str: 16 } }), enemy({ ac: 15, hp: 100 }), [
    'd20:5', ...D_FIRST,
    'd20:2', 'd20:19', 'd4:3', 'd20:10', 'd8:2',
    'd20:2', 'd20:1',
  ], { kind: 'kontrat', context: ctx });
  assert.equal(b.skill, 'basarisiz');
  b.playRound();
  b.playRound();
  const [d1] = attacks(b, 'D', 1);
  assert.equal(d1.kenar, 'avantaj');
  assert.ok((d1.kenar_neden as string[]).includes('başarısız yetenek zarı'));
  assert.equal(d1.sonuc, 'isabet'); // 19 ≥ AC 17
  assert.equal(attacks(b, 'A', 1)[0].kenar, 'normal');
  assert.equal(attacks(b, 'D', 2)[0].kenar, 'normal');
});

test('Avantaj + Dezavantaj birbirini götürür: tek d20', () => {
  const A = character('haydut', { stats: { dex: 16, cha: 14 }, abilities: ['hay_aldatma_hamlesi'] });
  const ctx = { contract: { id: 'c', name: 'c', skill_check: { stat: 'dex' as const, dc: 20 } } };
  const { b, dice } = duel(A, enemy({ hp: 100 }), [
    'd20:2', ...A_FIRST,
    'd20:5', // Aldatma: düşman WIS kurtarma 5 < ZZ 12
    'd20:15', 'd4:2', // düşman: Avantaj (yetenek zarı) + Dezavantaj (Aldatma) = normal
    'd20:1', // 2. tur A: kesin ıska
    'd20:18', 'd20:4', 'd20:1', // düşman Dezavantajlı → 4 ıska → Kontra (1, ıska)
    'd20:1', 'd20:16', 'd4:1', // 3. tur: Dezavantaj bitti
  ], { kind: 'kontrat', context: ctx });
  b.playRound(yet('hay_aldatma_hamlesi'));
  b.playRound({ k: 'temel_saldiri' });
  b.playRound({ k: 'temel_saldiri' });
  const d = attacks(b, 'D');
  assert.equal(d[0].kenar, 'normal');
  assert.deepEqual(d[0].zar, [15]);
  assert.equal(d[1].kenar, 'dezavantaj');
  assert.equal(d[1].secilen, 4);
  assert.equal(d[2].kenar, 'normal');
  assert.equal(events(b, 'kontra').length, 1);
  assert.equal(dice.remaining, 0);
});

test('kurtarma zarı: 1d20 + savunma stat mod ≥ 8 + Prof + saldıran mod; yarı hasar', () => {
  const A = character('simyaci', { stats: { int: 16 }, abilities: ['sim_yakici_karisim'] });
  const D = enemy({ hp: 100, stats: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 } });
  // ZZ = 8 + 2 + 3 = 13; düşman DEX +2 → 11 + 2 = 13 kurtarır → 2d6 (5+4) ÷ 2 = 4
  const { b } = duel(A, D, [...A_FIRST, 'd20:11', 'd6:5', 'd6:4', 'd20:1']);
  b.playRound(yet('sim_yakici_karisim'));
  const [s] = events(b, 'kurtarma');
  assert.equal(s.dc, 13);
  assert.equal(s.bonus, 2);
  assert.equal(s.toplam, 13);
  assert.equal(s.sonuc, 'basari');
  assert.equal(b.D.hp, 96);
  assert.equal(b.D.statuses.has('yaniyor'), false, 'kurtaran hedefe durum uygulanmaz');
});

test('kurtaramayan hedef tam hasar alır ve durum (yanma) tur başı işler', () => {
  const A = character('simyaci', { stats: { int: 16 }, abilities: ['sim_yakici_karisim'] });
  const { b, dice } = duel(A, enemy({ hp: 100 }), [
    ...A_FIRST, 'd20:12', 'd6:5', 'd6:4', // 12 < 13: 9 ateş + yanıyor (2 tur, 1d6)
    'd6:3', 'd20:1', // düşman turu: yanma 3, sonra saldırı
    'd20:1', 'd6:2', 'd20:1', // 2. tur: A ıska, yanma 2 (son)
    'd20:1', 'd20:1', // 3. tur: yanma bitti
  ]);
  b.playRound(yet('sim_yakici_karisim'));
  b.playRound({ k: 'temel_saldiri' });
  b.playRound({ k: 'temel_saldiri' });
  assert.equal(b.D.hp, 100 - 9 - 3 - 2);
  assert.equal(events(b, 'durum_hasari').length, 2);
  assert.equal(events(b, 'durum_bitti')[0].durum, 'yaniyor');
  assert.equal(dice.remaining, 0);
});

test('direnç ÷2, zayıflık ×2, bağışıklık 0 (hasar türüne göre)', () => {
  const A = character('ruhban', { stats: { wis: 16 }, abilities: ['ruh_kutsal_muhur'] });
  const run = (traits: object) => {
    const { b } = duel(A, enemy({ hp: 100, traits }), [...A_FIRST, 'd20:15', 'd6:3', 'd6:4', 'd20:1']);
    b.playRound(yet('ruh_kutsal_muhur'));
    return 100 - b.D.hp; // 3 + 4 + 3 (WIS) = 10 kutsal
  };
  assert.equal(run({}), 10);
  assert.equal(run({ weak: ['kutsal'] }), 20);
  assert.equal(run({ resist: ['kutsal'] }), 5);
  assert.equal(run({ immune: ['kutsal'] }), 0);
});

test('durum bağışıklığı: sersem uygulanmaz', () => {
  const A = character('sovalye', { stats: { str: 16 }, abilities: ['sov_kalkan_darbesi'] });
  const { b } = duel(A, enemy({ hp: 100, traits: { immune: ['sersem'] } }), [...A_FIRST, 'd20:15', 'd8:3', 'd20:1']);
  b.playRound(yet('sov_kalkan_darbesi'));
  assert.equal(events(b, 'durum')[0].sonuc, 'bagisik');
  assert.equal(events(b, 'kurtarma').length, 0, 'bağışık hedef kurtarma zarı atmaz');
});

test('sersem: etkilenen sıradaki eylemini kaybeder, sonra geçer', () => {
  const A = character('sovalye', { stats: { str: 16 }, abilities: ['sov_kalkan_darbesi'] });
  const { b, dice } = duel(A, enemy({ hp: 100 }), [
    ...A_FIRST, 'd20:10', 'd8:3', 'd20:5', // isabet; STR kurtarma 5 < ZZ 13 → sersem
    'd20:1', 'd20:1', // 2. tur: düşman yeniden saldırır
  ]);
  b.playRound(yet('sov_kalkan_darbesi'));
  assert.equal(events(b, 'sersem').length, 1);
  assert.equal(attacks(b, 'D', 1).length, 0);
  assert.equal(b.D.statuses.has('sersem'), false);
  b.playRound({ k: 'temel_saldiri' });
  assert.equal(attacks(b, 'D', 2).length, 1);
  assert.equal(dice.remaining, 0);
});

test('susturma: oyuncu yetenek kullanamaz, düşman özel (durumlu) saldırısını kullanamaz', () => {
  const A = character('ruhban', { stats: { wis: 16 }, abilities: ['ruh_susturma_ayini', 'ruh_kutsal_muhur'] });
  const D = enemy({
    hp: 100,
    attacks: [
      { name: 'Lanet Dokunuşu', hit: 0, dice: '1d4', type: 'lanet', weight: 5, apply: [{ status: 'lanet', turns: 2 }] },
      { name: 'Pençe', hit: 0, dice: '1d4', type: 'fiziksel', weight: 1 },
    ],
  });
  // Susturma Ayini: ZZ 13, düşman WIS 10 → 4 kurtaramaz; 1d4 kutsal. Susturulan düşmanın
  // havuzu tek saldırıya iner: ağırlık zarı atılmaz.
  const { b, dice } = duel(A, D, [...A_FIRST, 'd20:4', 'd4:2', 'd20:1']);
  b.playRound(yet('ruh_susturma_ayini'));
  assert.equal(attacks(b, 'D')[0].eylem, 'Pençe');
  assert.equal(dice.remaining, 0);
  b.D.statuses.set('susturma', { turns: 1, fresh: false });
  b.A.statuses.set('susturma', { turns: 1, fresh: false });
  assert.match(b.validateAction(yet('ruh_kutsal_muhur')) ?? '', /susturuldu/);
  assert.equal(b.validateAction({ k: 'temel_saldiri' }), null, 'temel saldırı serbest');
});

test('lanet: iyileşme 0 ve kurtarma zarlarında −1', () => {
  // Saf iyileştirme (Şifa Duası, can iksiri) lanetliyken hiç seçilemez (validateAction);
  // başka etkinin yan iyileşmesi (Demir Duruş'un 1d8+CON'u, can çalma) 0 olur.
  const A = character('sovalye', { stats: { con: 14 }, abilities: ['sov_demir_durus'] });
  const { b, dice } = duel(A, enemy({ hp: 100 }), [...A_FIRST, 'd8:4', 'd20:1']);
  b.A.hp = 3;
  b.A.statuses.set('lanet', { turns: 3, fresh: false });
  b.playRound(yet('sov_demir_durus'));
  assert.equal(b.A.hp, 3);
  assert.equal(events(b, 'iyilesme')[0].engel, 'lanet');
  assert.equal(events(b, 'guclendirme').length, 1, 'AC güçlendirmesi yine de gelir');
  assert.equal(dice.remaining, 0);

  const S = character('sovalye', { stats: { str: 10 } });
  const D = enemy({ attacks: [{ name: 'Isırık', hit: 10, dice: '1d4', apply: [{ status: 'kanama', turns: 2, dice: '1d4', save: 'con', dc: 10 }] }] });
  const r = duel(S, D, [...D_FIRST, 'd20:10', 'd4:1', 'd20:10', 'd4:1', 'd20:1']); // A turu: önce kanama
  r.b.A.statuses.set('lanet', { turns: 5, fresh: false });
  r.b.playRound();
  const [sv] = events(r.b, 'kurtarma');
  assert.equal(sv.bonus, -1);
  assert.equal(sv.sonuc, 'basarisiz', '10 − 1 = 9 < 10');
});

test('işaretli hedefe saldırı +2 isabet', () => {
  const A = character('sovalye', { stats: { str: 16 } });
  const { b } = duel(A, enemy({ ac: 15, hp: 100 }), [...A_FIRST, 'd20:8', 'd8:1', 'd20:1']);
  b.D.statuses.set('isaretli', { turns: 2, fresh: false });
  b.playRound();
  const [a] = attacks(b, 'A');
  assert.equal(a.bonus, 7);
  assert.equal(a.sonuc, 'isabet');
});

test('Zırh Delme (pierce_p) ve yetenek ignore_ac hedef AC\'sini düşürür', () => {
  const A = character('sovalye', { stats: { str: 16 }, abilities: ['sov_zirh_delen_vurus'], items: [item('demir_kilic', { affixes: [{ id: 'pierce_p', v: 1 }] })] });
  // +5 isabet, d20 7 = 12 ≥ AC 16 − 3 (yetenek) − 1 (affix)
  const { b } = duel(A, enemy({ ac: 16, hp: 100 }), [...A_FIRST, 'd20:7', 'd6:1', 'd6:1', 'd20:1']);
  b.playRound(yet('sov_zirh_delen_vurus'));
  const [a] = attacks(b, 'A');
  assert.equal(a.ac, 12);
  assert.equal(a.sonuc, 'isabet');
});
