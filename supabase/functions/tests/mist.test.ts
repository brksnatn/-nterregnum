// Kanlı Sis (GDD §3): 15. turdan itibaren her tur verilen hasar %20 daha artar; tur sınırı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A_FIRST, character, duel, enemy, events, item } from './fixtures.ts';
import type { LogEntry } from '../_shared/engine/mod.ts';

const MISS_ROUND = ['d20:1', 'd20:1']; // A ıska, D ıska
const idle = (n: number) => Array(n).fill(MISS_ROUND).flat();
const hits = (b: { log: LogEntry[] }, kim: 'A' | 'D', tur: number) =>
  b.log.filter((e) => e.olay === 'saldiri' && e.kim === kim && e.tur === tur).map((e) => e.toplam_hasar);

test('Kanlı Sis: 14. tur ×1, 15. tur ×1.2, 16. tur ×1.4 (iki tarafa da, yukarı yuvarlanır)', () => {
  // Şövalye STR 16, Demir Kılıç 1d8: 5 + 3 = 8 hasar → 8, ⌈9.6⌉ = 10, ⌈11.2⌉ = 12.
  // Düşman 1d4 = 4 → 16. turda ⌈5.6⌉ = 6.
  const A = character('sovalye', { stats: { str: 16 } });
  const D = enemy({ hp: 200 });
  const { b, dice } = duel(A, D, [
    ...A_FIRST, ...idle(13),
    'd20:15', 'd8:5', 'd20:1', // 14
    'd20:15', 'd8:5', 'd20:1', // 15
    'd20:15', 'd8:5', 'd20:19', 'd4:4', // 16
  ]);
  for (let i = 0; i < 16; i++) b.playRound();
  assert.equal(dice.remaining, 0);
  assert.deepEqual(hits(b, 'A', 14), [8]);
  assert.deepEqual(hits(b, 'A', 15), [10]);
  assert.deepEqual(hits(b, 'A', 16), [12]);
  assert.deepEqual(hits(b, 'D', 16), [6]);
  assert.equal(b.D.hp, 200 - 8 - 10 - 12);
  assert.equal(b.A.hp, b.A.maxHp - 6);

  const mist = events(b, 'kanli_sis');
  assert.equal(mist.length, 1, 'duyuru yalnızca bir kez');
  assert.equal(mist[0].tur, 15);
  assert.equal(mist[0].yuzde, 20);
  const turns = events(b, 'tur');
  assert.equal(turns[13].sis, undefined);
  assert.equal(turns[14].sis, 1.2);
  assert.equal(turns[15].sis, 1.4);
  assert.match(turns[15].msg, /Kanlı Sis: hasar ×1\.4/);
});

test('Kanlı Sis durum hasarını da artırır', () => {
  const A = character('simyaci', { stats: { int: 16 }, abilities: ['sim_zehir_sisesi'] });
  const { b, dice } = duel(A, enemy({ hp: 200 }), [
    ...A_FIRST, ...idle(14),
    'd20:2', 'd6:5', // 15: kurtaramaz → 5 × 1.2 = 6, zehir
    'd4:2', 'd20:1', // 15: düşmanın kendi turu başında zehir tiki ⌈2.4⌉ = 3
    'd20:1', 'd4:4', 'd20:1', // 16: A ıska, düşman turu başında zehir tiki ⌈5.6⌉ = 6, düşman ıska
  ]);
  for (let i = 0; i < 14; i++) b.playRound();
  b.playRound({ k: 'yetenek', v: 'sim_zehir_sisesi' });
  b.playRound();
  assert.equal(dice.remaining, 0);
  assert.equal(events(b, 'hasar')[0].hasar, 6);
  assert.deepEqual(events(b, 'durum_hasari').map((e) => e.hasar), [3, 6]);
  assert.equal(b.D.hp, 200 - 6 - 3 - 6);
});

test('Sisin Evladı (sis_bagisik): aldığı hasar artmaz, verdiği artar', () => {
  const A = character('sovalye', { stats: { str: 16 }, items: [item('demir_kilic'), item('tahta_kalkan'), item('demir_kusak_zirh', { legendary: 'sis_bagisik' })] });
  const { b } = duel(A, enemy({ hp: 200 }), [...A_FIRST, ...idle(14), 'd20:15', 'd8:5', 'd20:19', 'd4:4']);
  for (let i = 0; i < 15; i++) b.playRound();
  assert.deepEqual(hits(b, 'A', 15), [10], 'verdiği hasar sisten etkilenir');
  assert.deepEqual(hits(b, 'D', 15), [4], 'aldığı hasar artmaz');
  assert.match(events(b, 'saldiri').at(-1)!.msg, /Sisin Evladı/);
});

test('Kanlı Sis eşiği ve oranı kurallardan okunur (game.config)', () => {
  const A = character('sovalye', { stats: { str: 16 } });
  const { b } = duel(A, enemy({ hp: 200 }), [...A_FIRST, 'd20:15', 'd8:5', 'd20:1', 'd20:15', 'd8:5', 'd20:1'], { rules: { bloody_mist_turn: 2, bloody_mist_pct: 50 } });
  b.playRound();
  b.playRound();
  assert.deepEqual(hits(b, 'A', 1), [8]);
  assert.deepEqual(hits(b, 'A', 2), [12]);
});

test('Tur sınırı (50): kimse düşmezse BERABERLİK', () => {
  const A = character('sovalye');
  const { b, dice } = duel(A, enemy({ hp: 200 }), [...A_FIRST, ...idle(50)]);
  b.runToEnd();
  assert.equal(dice.remaining, 0);
  assert.equal(b.result, 'beraberlik');
  assert.equal(b.turn, 50);
  const end = events(b, 'bitis')[0];
  assert.equal(end.sonuc, 'beraberlik');
  assert.equal(end.turlar, 50);
});

test('Kanlı Sis uzun savaşı bitirir: rastgele zarla tank × tank 50 turdan önce sonuçlanır', async () => {
  const { SeededRng, Battle } = await import('../_shared/engine/mod.ts');
  const { snapshot } = await import('./fixtures.ts');
  let decided = 0;
  for (let seed = 1n; seed <= 40n; seed++) {
    const A = character('sovalye', { level: 10, stats: { str: 14, con: 16, dex: 10 } });
    const D = enemy({ hp: 160, ac: 18, attacks: [{ name: 'Tokmak', hit: 4, dice: '1d6', bonus: 1 }] });
    const b = new Battle(snapshot(A, D), 'kelle', new SeededRng(seed));
    b.runToEnd();
    if (b.result !== 'beraberlik') decided++;
  }
  assert.equal(decided, 40);
});
