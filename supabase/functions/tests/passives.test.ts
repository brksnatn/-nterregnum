// 6 sınıfın imza pasifleri (GDD §2) ve Yadigâr kuralları (engine-contract §5).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { A_FIRST, character, D_FIRST, duel, enemy, events, item } from './fixtures.ts';
import { ILK_KURSUN_IGNORE_AC } from '../_shared/engine/mod.ts';
import type { AbilityEffect, LogEntry } from '../_shared/engine/mod.ts';

const yet = (v: string) => ({ k: 'yetenek' as const, v });
const attacks = (b: { log: LogEntry[] }, kim: 'A' | 'D', tur?: number) =>
  b.log.filter((e) => e.olay === 'saldiri' && e.kim === kim && (tur === undefined || e.tur === tur));
const bigHitter = (dice = '1d4') => enemy({ hp: 100, attacks: [{ name: 'Balta', hit: 0, dice, bonus: 0, type: 'fiziksel' }] });

// ---------------------------------------------------------------- Şövalye · Demir İrade
test('Demir İrade: kalkanla AC +2; kalkansız ya da başka sınıfta yok', () => {
  const sov = duel(character('sovalye'), enemy(), A_FIRST).b;
  assert.equal(sov.A.baseAc, 10 + 4 + 0 + 1 + 2, 'ağır zırh 4, DEX +0, tahta kalkan 1, Demir İrade 2');
  const noShield = duel(character('sovalye', { items: [item('demir_kilic'), item('demir_kusak_zirh')] }), enemy(), A_FIRST).b;
  assert.equal(noShield.A.baseAc, 14);
  const twoHand = duel(character('sovalye', { items: [item('savas_baltasi'), item('tahta_kalkan'), item('demir_kusak_zirh')] }), enemy(), A_FIRST).b;
  assert.equal(twoHand.A.baseAc, 14, 'çift elli silahta yan el kilitli: kalkan ve pasif sayılmaz');
  const ruh = duel(character('ruhban', { items: character('sovalye').items }), enemy(), A_FIRST).b;
  assert.equal(ruh.A.baseAc, 15, 'Ruhban aynı eşyayla +2 almaz');
});

test('Demir İrade: alınan kritiğin ek zarı yarıya iner', () => {
  const run = (cls: 'sovalye' | 'ruhban') => {
    const { b, dice } = duel(character(cls), bigHitter(), [...D_FIRST, 'd20:20', 'd4:2', 'd4:4', 'd20:1']);
    b.playRound();
    assert.equal(dice.remaining, 0);
    return b.A.maxHp - b.A.hp;
  };
  assert.equal(run('sovalye'), 2 + Math.floor(4 / 2));
  assert.equal(run('ruhban'), 2 + 4);
});

// ---------------------------------------------------------------- Silahşör · İlk Kurşun
test('İlk Kurşun: 1. turdaki atış Avantajlı ve hedef AC\'sinin bir kısmını yok sayar', () => {
  const A = character('silahsor', { stats: { dex: 16 } });
  const { b, dice } = duel(A, enemy({ ac: 15, hp: 100 }), [
    ...A_FIRST, 'd20:2', 'd20:8', 'd10:5', 'd20:1', // 1. tur: Avantaj → 8 + 5 = 13 ≥ 15 − 2
    'd20:8', 'd20:1', // 2. tur: normal → 13 < 15
  ]);
  b.playRound();
  b.playRound();
  const [r1] = attacks(b, 'A', 1);
  const [r2] = attacks(b, 'A', 2);
  assert.equal(r1.kenar, 'avantaj');
  assert.ok((r1.kenar_neden as string[]).includes('İlk Kurşun'));
  assert.equal(r1.ac, 15 - ILK_KURSUN_IGNORE_AC);
  assert.equal(r1.sonuc, 'isabet');
  assert.equal(r2.kenar, 'normal');
  assert.equal(r2.ac, 15);
  assert.equal(r2.sonuc, 'iska');
  assert.equal(dice.remaining, 0);
});

test('İlk Kurşun yetenek atışında da geçerli; başka sınıfta yok', () => {
  const S = character('silahsor', { stats: { dex: 16 }, abilities: ['sil_cakmakli_salvo'] });
  const { b } = duel(S, enemy({ ac: 15, hp: 100 }), [...A_FIRST, 'd20:2', 'd20:8', 'd6:1', 'd6:1', 'd6:1', 'd20:1']);
  b.playRound(yet('sil_cakmakli_salvo'));
  assert.equal(attacks(b, 'A')[0].kenar, 'avantaj');
  // (Haydut olsaydı düşmanın ıskası Kontra tetiklerdi; Şövalye ile yalın karşılaştırma.)
  const H = character('sovalye', { stats: { str: 16 } });
  const h = duel(H, enemy({ ac: 15, hp: 100 }), [...A_FIRST, 'd20:8', 'd20:1']).b;
  h.playRound();
  assert.equal(attacks(h, 'A')[0].kenar, 'normal');
  assert.equal(attacks(h, 'A')[0].ac, 15);
});

// ---------------------------------------------------------------- Simyacı · Bulaşıcı Karışım
test('Bulaşıcı Karışım: zehir uygularken hedefin CON kurtarmasına −2', () => {
  const A = character('simyaci', { stats: { int: 16 }, abilities: ['sim_zehir_sisesi'] });
  const D = enemy({ hp: 100, stats: { str: 10, dex: 10, con: 12, int: 10, wis: 10, cha: 10 } });
  // ZZ 13; CON +1 − 2 = −1. 14 → 13 kurtarır, 13 → 12 kurtaramaz.
  const saved = duel(A, D, [...A_FIRST, 'd20:14', 'd6:4', 'd20:1']).b;
  saved.playRound(yet('sim_zehir_sisesi'));
  const [s1] = events(saved, 'kurtarma');
  assert.equal(s1.bonus, -1);
  assert.equal(s1.sonuc, 'basari');
  assert.ok((s1.notlar as string[]).includes('Bulaşıcı Karışım −2'));
  assert.equal(saved.D.hp, 100);

  const { b, dice } = duel(A, D, [
    ...A_FIRST, 'd20:13', 'd6:4', // kurtaramaz: 4 zehir + zehir durumu (3 tur, 1d4)
    'd4:3', 'd20:1',
    'd20:1', 'd4:1', 'd20:1',
    'd20:1', 'd4:2', 'd20:1',
    'd20:1', 'd20:1', // zehir bitti: 3 tik
  ]);
  b.playRound(yet('sim_zehir_sisesi'));
  for (let i = 0; i < 3; i++) b.playRound({ k: 'temel_saldiri' });
  assert.equal(events(b, 'durum_hasari').length, 3);
  assert.equal(b.D.hp, 100 - 4 - 3 - 1 - 2);
  assert.equal(dice.remaining, 0);
});

test('Bulaşıcı Karışım isabetle uygulanan kanamada da geçerli; başka sınıfta ceza yok', () => {
  const kesik: AbilityEffect = { kind: 'attack', stat: 'int', dice: '1d4', on_hit: [{ status: 'kanama', turns: 2, dice: '1d4', save: 'con' }] };
  const bonusFor = (cls: 'simyaci' | 'buyucu') => {
    const A = character(cls, { stats: { int: 16 } });
    A.abilities.push({ id: 'test_kesik', cooldown: 2, effect: kesik });
    const { b } = duel(A, enemy({ hp: 100, stats: { str: 10, dex: 10, con: 12, int: 10, wis: 10, cha: 10 } }), [...A_FIRST, 'd20:15', 'd4:1', 'd20:20', 'd20:1']);
    b.playRound(yet('test_kesik'));
    return events(b, 'kurtarma')[0].bonus;
  };
  assert.equal(bonusFor('simyaci'), -1);
  assert.equal(bonusFor('buyucu'), 1);
});

// ---------------------------------------------------------------- Ruhban · Mühürlü Zihin
test('Mühürlü Zihin: Ruhban lanete karşı WIS kurtarmasını Avantajlı atar; diğer sınıf normal', () => {
  const curse = enemy({ hp: 100, attacks: [{ name: 'Lanet', hit: 10, dice: '1d4', type: 'lanet', apply: [{ status: 'lanet', turns: 2, save: 'wis', dc: 12 }] }] });
  const r = duel(character('ruhban', { stats: { wis: 14 } }), curse, [...D_FIRST, 'd20:10', 'd4:2', 'd20:3', 'd20:11', 'd20:1']).b;
  r.playRound();
  const [rs] = events(r, 'kurtarma');
  assert.equal(rs.kenar, 'avantaj');
  assert.deepEqual(rs.zar, [3, 11]);
  assert.equal(rs.sonuc, 'basari');
  assert.equal(r.A.statuses.has('lanet'), false);

  const s = duel(character('sovalye', { stats: { wis: 14 } }), curse, [...D_FIRST, 'd20:10', 'd4:2', 'd20:3', 'd20:1']).b;
  s.playRound();
  const [ss] = events(s, 'kurtarma');
  assert.equal(ss.kenar, 'normal');
  assert.equal(ss.sonuc, 'basarisiz');
  assert.equal(s.A.statuses.has('lanet'), true);
});

test('Mühürlü Zihin yalnızca WIS kurtarmasında: CON kurtarması tek zar', () => {
  const bite = enemy({ hp: 100, attacks: [{ name: 'Isırık', hit: 10, dice: '1d4', apply: [{ status: 'kanama', turns: 1, dice: '1d4', save: 'con', dc: 5 }] }] });
  const { b, dice } = duel(character('ruhban'), bite, [...D_FIRST, 'd20:10', 'd4:1', 'd20:9', 'd20:1']);
  b.playRound();
  assert.equal(events(b, 'kurtarma')[0].kenar, 'normal');
  assert.equal(dice.remaining, 0);
});

// ---------------------------------------------------------------- Haydut · Kontra
test('Kontra: ıskalanan saldırıya bedava karşı darbe; isabette yok', () => {
  const A = character('haydut', { stats: { dex: 16 } });
  const { b, dice } = duel(A, enemy({ hp: 30 }), [
    ...D_FIRST, 'd20:5', 'd20:15', 'd6:4', 'd20:1', // düşman ıskalar → Kontra 20 isabet 4+3
    'd20:19', 'd4:1', 'd20:1', // düşman isabet → Kontra yok
  ]);
  b.playRound();
  b.playRound();
  const k = events(b, 'kontra');
  assert.equal(k.length, 1);
  assert.equal(k[0].toplam_hasar, 7);
  assert.equal(b.D.hp, 23);
  assert.equal(dice.remaining, 0);
});

test('Kontra zincirlenmez (Haydut × Haydut) ve sersem Haydut karşı darbe vuramaz', () => {
  const H = (n: string) => character('haydut', { name: n, stats: { dex: 10 } });
  const { b, dice } = duel(H('A'), H('D'), [...D_FIRST, 'd20:2', 'd20:2', 'd20:2', 'd20:2'], { kind: 'arena' });
  b.playRound();
  assert.equal(events(b, 'kontra').length, 2, 'her ıskaya bir kontra, kontranın ıskasına yok');
  assert.equal(dice.remaining, 0);

  const s = duel(character('haydut'), enemy({ hp: 30 }), [...D_FIRST, 'd20:5']).b;
  s.A.statuses.set('sersem', { turns: 1, fresh: false });
  s.playRound();
  assert.equal(events(s, 'kontra').length, 0);
});

// ---------------------------------------------------------------- Büyücü · Kan Bedeli
test('Kan Bedeli: canın %15\'i feda edilir, sonraki ayinin hasar zarı ×2; temel saldırı tüketmez', () => {
  const A = character('buyucu', { level: 3, stats: { int: 16, con: 12 }, abilities: ['buy_kan_ayini', 'buy_kan_sunagi'] });
  const { b, dice } = duel(A, enemy({ hp: 100 }), [
    ...A_FIRST, 'd20:1', // 1. tur: Kan Sunağı (zar yok), düşman ıska
    'd20:15', 'd4:3', 'd20:1', // 2. tur: temel saldırı (Ayin Hançeri 1d4) çarpanı tüketmez
    'd20:15', 'd8:1', 'd8:2', 'd8:3', 'd8:4', 'd20:1', // 3. tur: Kan Ayini 2d8 ×2 = 4 zar
  ]);
  assert.equal(b.A.maxHp, 17);
  b.playRound(yet('buy_kan_sunagi'));
  assert.equal(b.A.hp, 17 - 2, 'floor(17 × %15) = 2');
  assert.equal(events(b, 'kan_bedeli')[0].bedel, 2);
  assert.equal(b.A.nextDmgMult?.mult, 2);
  b.playRound({ k: 'temel_saldiri' });
  assert.equal(b.A.nextDmgMult?.mult, 2, 'temel saldırı ayin değildir');
  b.playRound(yet('buy_kan_ayini'));
  const ayin = attacks(b, 'A', 3)[0];
  assert.deepEqual((ayin.notlar as string[]), ['Kan Bedeli ×2']);
  assert.equal(ayin.toplam_hasar, 1 + 2 + 3 + 4 + 3);
  assert.equal(b.A.nextDmgMult, null);
  assert.equal(b.A.hp, 17, 'Kan Ayini can çalar (%50), üst sınır max can');
  assert.equal(dice.remaining, 0);
});

test('Kan Bedeli ölümcül olamaz ve süresi dolunca çarpan düşer', () => {
  const A = character('buyucu', { level: 3, stats: { int: 16 }, abilities: ['buy_kan_sunagi'] });
  const { b } = duel(A, enemy({ hp: 100 }), [...A_FIRST, 'd20:1', ...Array(8).fill(['d20:15', 'd4:1', 'd20:1']).flat()]);
  b.A.hp = 1;
  b.playRound(yet('buy_kan_sunagi'));
  assert.equal(b.A.hp, 1);
  assert.equal(b.A.nextDmgMult?.mult, 2);
  for (let i = 0; i < 3; i++) b.playRound({ k: 'temel_saldiri' });
  assert.equal(b.A.nextDmgMult, null, '3 tur içinde kullanılmazsa düşer');
});

// ---------------------------------------------------------------- Yadigâr pasifleri
test('Yadigâr kritik_19: 19 da kritik', () => {
  const A = character('sovalye', { stats: { str: 16 }, items: [item('demir_kilic', { legendary: 'kritik_19' })] });
  const { b } = duel(A, enemy({ ac: 30, hp: 100 }), [...A_FIRST, 'd20:19', 'd8:1', 'd8:1', 'd20:1']);
  b.playRound();
  assert.equal(attacks(b, 'A')[0].sonuc, 'kritik');
});

test('Yadigâr ilk_darbe_cift: savaşın ilk isabeti çift zar, ikincisi normal', () => {
  const A = character('sovalye', { stats: { str: 16 }, items: [item('demir_kilic', { legendary: 'ilk_darbe_cift' })] });
  const { b, dice } = duel(A, enemy({ hp: 100 }), [...A_FIRST, 'd20:15', 'd8:2', 'd8:3', 'd20:1', 'd20:15', 'd8:2', 'd20:1']);
  b.playRound();
  b.playRound();
  assert.equal(attacks(b, 'A', 1)[0].toplam_hasar, 2 + 3 + 3);
  assert.equal(attacks(b, 'A', 2)[0].toplam_hasar, 2 + 3);
  assert.equal(dice.remaining, 0);
});

test('Yadigâr ilk_tur_avantaj: 1. tur Avantajlı, 2. tur normal', () => {
  const A = character('sovalye', { stats: { str: 16 }, items: [item('demir_migfer', { legendary: 'ilk_tur_avantaj' }), item('demir_kilic')] });
  const { b } = duel(A, enemy({ hp: 100 }), [...A_FIRST, 'd20:1', 'd20:2', 'd20:1', 'd20:1', 'd20:1']);
  b.playRound();
  b.playRound();
  assert.equal(attacks(b, 'A', 1)[0].kenar, 'avantaj');
  assert.equal(attacks(b, 'A', 2)[0].kenar, 'normal');
});

test('Yadigâr olumden_don: savaş başına bir kez 1 canla ayakta kalır', () => {
  const A = character('sovalye', { items: [item('demir_kilic'), item('demir_kusak_zirh', { legendary: 'olumden_don' })] });
  const D = enemy({ hp: 100, attacks: [{ name: 'Cellat', hit: 20, dice: '1d4', bonus: 50 }] });
  const { b } = duel(A, D, [...D_FIRST, 'd20:10', 'd4:1', 'd20:1', 'd20:10', 'd4:1']);
  b.playRound();
  assert.equal(b.A.hp, 1);
  assert.equal(events(b, 'olumden_don').length, 1);
  b.playRound();
  assert.equal(b.result, 'yenilgi');
});
