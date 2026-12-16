// GDD §3 Bounded Accuracy formülleri, zar ifadeleri ve deterministik RNG.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPercent, armorClass, dexToAc, hitOutcome, maxHp, mistPercent, proficiency, saveDc, ScriptedDice, SeededRng, statMod,
} from '../_shared/engine/mod.ts';
import { edgeOf, parseDice, rollD20, rollDice } from '../_shared/engine/dice.ts';
import { RULES } from './fixtures.ts';

test('stat modifiyesi: floor((stat − 10) / 2)', () => {
  const cases: [number, number][] = [[1, -5], [3, -4], [8, -1], [9, -1], [10, 0], [11, 0], [12, 1], [15, 2], [17, 3], [20, 5], [30, 10]];
  for (const [s, m] of cases) assert.equal(statMod(s), m, `stat ${s}`);
});

test('ustalık bonusu: 2 + floor((seviye − 1) / 4)', () => {
  const cases: [number, number][] = [[1, 2], [4, 2], [5, 3], [8, 3], [9, 4], [12, 4], [13, 5], [17, 6], [20, 6], [50, 14]];
  for (const [l, p] of cases) assert.equal(proficiency(l), p, `seviye ${l}`);
});

test('zırh tipine göre DEX sınırı: hafif tam, orta en çok +2, ağır +0', () => {
  assert.equal(dexToAc(4, 'hafif'), 4);
  assert.equal(dexToAc(4, null), 4, 'zırhsız: tam DEX');
  assert.equal(dexToAc(4, 'orta'), 2);
  assert.equal(dexToAc(1, 'orta'), 1);
  assert.equal(dexToAc(-1, 'orta'), -1, 'orta zırh negatif DEX\'i yansıtır');
  assert.equal(dexToAc(4, 'agir'), 0);
  assert.equal(dexToAc(-2, 'agir'), 0, 'ağır plaka DEX\'i tamamen yok sayar');
});

test('AC = 10 + zırh tabanı + DEX* + kalkan', () => {
  // Deri yelek (1) + DEX 18 (+4) hafif → 15
  assert.equal(armorClass({ armorBase: 1, dexMod: 4, armor: 'hafif', shield: 0 }), 15);
  // Zincir gömlek (3) + DEX 18 orta → +2 → 15, tahta kalkan +1 → 16
  assert.equal(armorClass({ armorBase: 3, dexMod: 4, armor: 'orta', shield: 1 }), 16);
  // Demir kuşaklı zırh (4) ağır + DEX 18 → +0 → 14, kalkan 2 + bonus 1 → 17
  assert.equal(armorClass({ armorBase: 4, dexMod: 4, armor: 'agir', shield: 2, bonus: 1 }), 17);
});

test('maksimum can: 1. seviye tam zar + CON, sonra (zar/2+1) + CON, seviye başına en az 1', () => {
  assert.equal(maxHp(10, 1, 2), 12);
  assert.equal(maxHp(10, 2, 2), 12 + 8);
  assert.equal(maxHp(6, 5, 0), 6 + 4 * 4);
  assert.equal(maxHp(6, 3, -5), 1 + 1 + 1, 'çok düşük CON: seviye başına 1');
});

test('kurtarma ZZ = 8 + Prof + saldıran stat mod', () => {
  assert.equal(saveDc(2, 3), 13);
  assert.equal(saveDc(4, 5), 17);
});

test('isabet: Nat 1 kesin ıska, Nat 20 kesin isabet + kritik, aksi hâlde toplam ≥ AC', () => {
  assert.equal(hitOutcome(1, 99, 10), 'kesin_iska', 'Nat 1, bonus ne olursa olsun ıska');
  assert.equal(hitOutcome(20, 5, 30), 'kritik', 'Nat 20, AC ne olursa olsun kritik');
  assert.equal(hitOutcome(19, 19, 20), 'iska');
  assert.equal(hitOutcome(19, 19, 30, 19), 'kritik', 'Keskin Gözlü: 19 da kritik');
  assert.equal(hitOutcome(12, 15, 15), 'isabet', 'eşitlik isabettir');
  assert.equal(hitOutcome(12, 14, 15), 'iska');
});

test('Kanlı Sis yüzdesi: 14. tur yok, 15. tur ×1.2, sonra her tur +%20 birikimli', () => {
  assert.equal(mistPercent(1, RULES), 100);
  assert.equal(mistPercent(14, RULES), 100);
  assert.equal(mistPercent(15, RULES), 120);
  assert.equal(mistPercent(16, RULES), 140);
  assert.equal(mistPercent(20, RULES), 220);
  assert.equal(applyPercent(10, 120), 12);
  assert.equal(applyPercent(7, 140), 10, 'yukarı yuvarlar (9.8 → 10)');
  assert.equal(applyPercent(3, 120), 4, 'küçük vuruş da en az 1 artar');
  assert.equal(applyPercent(5, 120), 6, 'tam sayı sonuç değişmez');
  assert.equal(applyPercent(0, 220), 0);
});

test('zar ifadesi: NdM ayrıştırma ve sınırlar', () => {
  assert.deepEqual(parseDice('2d6'), { count: 2, sides: 6 });
  assert.deepEqual(parseDice('4d12'), { count: 4, sides: 12 });
  for (const bad of ['d6', '0d6', '2d7', '1d100', '2 d6', '1d6+1', '']) assert.throws(() => parseDice(bad), bad);
  const d = new ScriptedDice(['d6:2', 'd6:5', 'd6:1', 'd6:6']);
  assert.deepEqual(rollDice(d, '2d6', 2), { rolls: [2, 5, 1, 6], total: 14 }, 'kritikte zar sayısı ikiye katlanır');
});

test('Avantaj yüksek, Dezavantaj düşük zarı alır; ikisi birden normal atıştır', () => {
  assert.deepEqual(rollD20(new ScriptedDice([7, 15]), 'avantaj'), { rolls: [7, 15], natural: 15 });
  assert.deepEqual(rollD20(new ScriptedDice([7, 15]), 'dezavantaj'), { rolls: [7, 15], natural: 7 });
  const one = new ScriptedDice([11, 3]);
  assert.deepEqual(rollD20(one, 'normal'), { rolls: [11], natural: 11 });
  assert.equal(one.remaining, 1, 'normal atış tek zar çeker');
  assert.equal(edgeOf(true, true), 'normal');
  assert.equal(edgeOf(true, false), 'avantaj');
  assert.equal(edgeOf(false, true), 'dezavantaj');
});

test('SeededRng: aynı tohum aynı dizi, farklı tohum farklı dizi, eşit dağılım', () => {
  const seq = (seed: bigint) => { const r = new SeededRng(seed); return Array.from({ length: 50 }, () => r.die(20)); };
  assert.deepEqual(seq(42n), seq(42n));
  assert.notDeepEqual(seq(42n), seq(43n));
  assert.deepEqual(seq(-9223372036854775808n), seq(-9223372036854775808n), 'bigint alt sınırı');
  const r = new SeededRng(7n);
  const counts = new Array(21).fill(0);
  const N = 200_000;
  for (let i = 0; i < N; i++) counts[r.die(20)]++;
  for (let f = 1; f <= 20; f++) assert.ok(Math.abs(counts[f] - N / 20) < N / 20 * 0.05, `d20 yüz ${f}: ${counts[f]}`);
  assert.equal(counts[0], 0);
  assert.throws(() => r.die(0));
});

test('ScriptedDice yanlış zar büyüklüğünü ve biten kuyruğu yakalar', () => {
  const d = new ScriptedDice(['d20:5']);
  assert.throws(() => d.die(6), /d20 beklendi, d6/);
  const e = new ScriptedDice([]);
  assert.throws(() => e.die(20), /bitti/);
});
