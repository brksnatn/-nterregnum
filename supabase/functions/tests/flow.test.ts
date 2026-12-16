// İksirler, inisiyatif eşitliği, zindan dalgaları ve Dünya Boss'u can havuzu.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A_FIRST, character, D_FIRST, duel, enemy, events, item } from './fixtures.ts';

const drink = (pos: number) => ({ k: 'iksir' as const, v: pos });

test('can iksiri: 2d4+2, iksir etkinliği (potion_pct) ile çarpılır', () => {
  const plain = duel(character('sovalye', { level: 3, belt: [{ pos: 1, id: 'iksir_can_kucuk', qty: 2 }] }), enemy({ hp: 100 }), [...A_FIRST, 'd4:2', 'd4:3', 'd20:1']).b;
  plain.A.hp = 1;
  plain.playRound(drink(1));
  assert.equal(plain.A.hp, 1 + 7);

  const items = [...character('sovalye').items, item('bakir_yuzuk', { affixes: [{ id: 'potion_pct', v: 50 }] })];
  const boosted = duel(character('sovalye', { level: 3, items, belt: [{ pos: 1, id: 'iksir_can_kucuk', qty: 2 }] }), enemy({ hp: 100 }), [...A_FIRST, 'd4:2', 'd4:3', 'd20:1']).b;
  boosted.A.hp = 1;
  boosted.playRound(drink(1));
  assert.equal(boosted.A.hp, 1 + Math.floor(7 * 1.5));
  assert.equal(events(boosted, 'iksir')[0].msg.endsWith('(1/2)'), true);
});

test('savaş başına en çok 2 iksir; harcanan iksirler commit için sayılır', () => {
  const A = character('sovalye', { belt: [{ pos: 1, id: 'iksir_can_kucuk', qty: 5 }, { pos: 2, id: 'iksir_keskin_goz', qty: 1 }] });
  const { b } = duel(A, enemy({ hp: 100 }), [...A_FIRST, 'd4:1', 'd4:1', 'd20:1', 'd20:1']);
  b.A.hp = 1;
  b.playRound(drink(1));
  b.playRound(drink(2));
  assert.equal(b.validateAction(drink(1)), 'savaş başına en çok 2 iksir');
  assert.deepEqual(b.potionsUsed().sort((x, y) => x.id.localeCompare(y.id)), [
    { id: 'iksir_can_kucuk', qty: 1 }, { id: 'iksir_keskin_goz', qty: 1 },
  ]);
  assert.equal((b.view().iksir as { icilen: number }).icilen, 2);
});

test('Yadigâr ilk_iksir_bedava: ilk iksir harcanmaz ama sınıra sayılır', () => {
  const items = [...character('sovalye').items.filter((i) => i.slot !== 'iksir_kemeri'), item('deri_kemer', { legendary: 'ilk_iksir_bedava' })];
  const A = character('sovalye', { items, belt: [{ pos: 1, id: 'iksir_can_kucuk', qty: 1 }] });
  const { b } = duel(A, enemy({ hp: 100 }), [...A_FIRST, 'd4:1', 'd4:1', 'd20:1', 'd4:1', 'd4:1', 'd20:1']);
  b.A.hp = 1;
  b.playRound(drink(1));
  assert.equal(events(b, 'iksir')[0].bedava, true);
  assert.deepEqual(b.potionsUsed(), []);
  assert.equal(b.validateAction(drink(1)), null, 'stokta 1 tane hâlâ var');
  b.playRound(drink(1));
  assert.deepEqual(b.potionsUsed(), [{ id: 'iksir_can_kucuk', qty: 1 }]);
  assert.equal(b.validateAction(drink(1)), 'savaş başına en çok 2 iksir');
});

test('panzehir zehir/kanama/yanmayı temizler; keskin göz 3 tur +2 isabet', () => {
  const A = character('sovalye', { stats: { str: 16 }, belt: [{ pos: 1, id: 'iksir_panzehir', qty: 1 }, { pos: 2, id: 'iksir_keskin_goz', qty: 1 }] });
  const { b, dice } = duel(A, enemy({ hp: 100, ac: 30 }), [
    ...A_FIRST, 'd4:1', 'd20:1', // 1: kanama tiki, panzehir; düşman ıska
    'd20:1', // 2: keskin göz; düşman ıska
    'd20:5', 'd20:1', 'd20:5', 'd20:1', 'd20:5', 'd20:1', 'd20:5', 'd20:1',
  ]);
  b.A.statuses.set('kanama', { turns: 3, fresh: false, dice: '1d4' });
  b.A.statuses.set('zehir', { turns: 3, fresh: false, dice: '1d4' });
  b.A.statuses.delete('zehir'); // tek DoT tiki ile senaryoyu kısa tut
  b.playRound(drink(1));
  assert.deepEqual(events(b, 'arinma')[0].durumlar, ['kanama']);
  assert.equal(b.A.statuses.size, 0);
  b.playRound(drink(2));
  for (let i = 0; i < 4; i++) b.playRound({ k: 'temel_saldiri' });
  const bonuses = b.log.filter((e) => e.olay === 'saldiri' && e.kim === 'A').map((e) => e.bonus);
  assert.deepEqual(bonuses, [7, 7, 7, 5], 'iksir içilen tur sayılmaz, sonraki 3 saldırı +2');
  assert.equal(dice.remaining, 0);
});

test('inisiyatif eşitliği: önce yüksek DEX, o da eşitse yazı-tura (d2)', () => {
  const dexTie = duel(character('haydut', { stats: { dex: 14 } }), enemy({ stats: { str: 10, dex: 12, con: 10, int: 10, wis: 10, cha: 10 } }), ['d20:10', 'd20:11']).b;
  const [i1] = events(dexTie, 'inisiyatif');
  assert.equal(i1.esitlik, 'dex');
  assert.equal(i1.ilk, 'A');
  const coin = duel(character('sovalye'), enemy(), ['d20:7', 'd20:7', 'd2:2']).b;
  const [i2] = events(coin, 'inisiyatif');
  assert.equal(i2.esitlik, 'yazi_tura');
  assert.equal(i2.ilk, 'D');
  assert.deepEqual(coin.order, ['D', 'A']);
});

test('zindan: dalgalar sırayla gelir, can taşınır, her dalgada inisiyatif yeniden atılır', () => {
  const w = (name: string) => enemy({ id: name, name, hp: 5, attacks: [{ name: 'Vuruş', hit: 10, dice: '1d4' }] });
  const A = character('sovalye', { stats: { str: 18 } });
  const { b, dice } = duel(A, w('Sıçan'), [
    ...D_FIRST, 'd20:10', 'd4:3', 'd20:15', 'd8:8', // 1: sıçan vurur 3, A öldürür → dalga 2
    'd20:20', 'd20:1', 'd20:15', 'd8:8', // 2: yeni inisiyatif (A önce), A öldürür
  ], { kind: 'zindan', context: { floor: 1, waves: [w('Sıçan'), w('Yarasa')] } });
  b.playRound();
  assert.equal(b.wave, 1);
  assert.equal(b.D.name, 'Yarasa');
  const [dalga] = events(b, 'dalga');
  assert.equal(dalga.dalga, 2);
  assert.equal(dalga.toplam, 2);
  assert.equal(b.finished, false);
  b.playRound();
  assert.equal(b.result, 'zafer');
  assert.equal(events(b, 'inisiyatif').length, 2);
  assert.equal(b.A.hp, b.A.maxHp - 3, 'can dalgalar arasında taşınır');
  assert.equal(b.damage.A, 10);
  assert.equal(dice.remaining, 0);
});

test('Dünya Boss\'u: ortak can havuzundan kalanla başlar, verilen hasar havuzdan düşer', () => {
  const A = character('sovalye', { stats: { str: 18 } });
  const D = enemy({ id: 'boss', name: 'Kadim', hp: 999999, ac: 10 });
  const { b } = duel(A, D, [...A_FIRST, 'd20:15', 'd8:8'], { kind: 'boss', context: { boss: { id: 'boss', name: 'Kadim', hp: 7, max_hp: 1000 } } });
  assert.equal(b.D.hp, 7);
  assert.equal(b.D.maxHp, 1000);
  b.playRound();
  assert.equal(b.result, 'zafer');
  assert.equal(b.damage.A, 7, 'havuzda kalandan fazlası sayılmaz');
  assert.equal((b.view().D as { max_can: number }).max_can, 1000);
});
