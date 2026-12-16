// Canlı sıra tabanlı mod: artımlı oyun = yeniden oynatma, eylem doğrulama, tur içi geçersizleşme;
// ve çok tohumlu özellik testi (her sınıf × her savaş türü).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ABILITIES, character, D_FIRST, duel, enemy, events, POTIONS, snapshot } from './fixtures.ts';
import { Battle, replay, resolveGambit, SeededRng } from '../_shared/engine/mod.ts';
import type {
  Action, BattleKind, ClassId, GambitRule, Snapshot, SnapCharacter, SnapEnemy, StatBlock,
} from '../_shared/engine/mod.ts';

const CLASS_IDS: ClassId[] = ['sovalye', 'silahsor', 'simyaci', 'ruhban', 'haydut', 'buyucu'];
const classAbilities = (cls: ClassId) => Object.entries(ABILITIES).filter(([, a]) => a.class === cls).map(([id]) => id);

/** Canlı oyuncu politikası: hazır ilk yetenek, can düşükse iksir, yoksa temel saldırı. */
function policy(b: Battle): Action {
  if (b.A.hp * 2 < b.A.maxHp) {
    for (const pos of [1, 2]) {
      const a: Action = { k: 'iksir', v: pos };
      if (!b.validateAction(a)) return a;
    }
  }
  for (const id of b.A.abilities.keys()) {
    const a: Action = { k: 'yetenek', v: id };
    if (!b.validateAction(a)) return a;
  }
  return { k: 'temel_saldiri' };
}

const BELT = [{ pos: 1, id: 'iksir_can_kucuk', qty: 3 }, { pos: 2, id: 'iksir_panzehir', qty: 1 }];

test('canlı mod: tur tur oynanan savaş, aynı tohum + eylemlerle yeniden oynatılınca birebir aynı', () => {
  for (const cls of CLASS_IDS) {
    const A = character(cls, { level: 4, stats: { con: 14, str: 14, dex: 14, int: 14, wis: 14 }, abilities: classAbilities(cls), belt: BELT });
    const D = enemy({ name: 'Kurt', hp: 45, ac: 12, attacks: [
      { name: 'Isırık', hit: 3, dice: '1d6', bonus: 1, weight: 2, apply: [{ status: 'kanama', turns: 2, dice: '1d4', save: 'con', dc: 11 }] },
      { name: 'Pençe', hit: 3, dice: '1d4' },
    ] });
    const snap = snapshot(A, D);
    const seed = 0xC0FFEE_0000_0001n + BigInt(cls.length);
    const live = new Battle(snap, 'kelle', new SeededRng(seed));
    const actions: (Action | null)[] = [];
    while (!live.finished) {
      // Her 3. turu Taktik Planına bırak (null): servis karışık geçmişi de yeniden oynatabilmeli.
      const a = live.turn % 3 === 2 ? null : policy(live);
      actions.push(a);
      live.playRound(a ?? undefined);
    }
    const again = replay(snap, 'kelle', seed, actions);
    assert.equal(JSON.stringify(again.log), JSON.stringify(live.log), cls);
    assert.deepEqual(again.view(), live.view());
    assert.deepEqual(again.potionsUsed(), live.potionsUsed());
    assert.equal(again.result, live.result);
  }
});

test('canlı → Hızlı Çöz: kalan turları Taktik Planı oynatır, deterministik', () => {
  const A = character('haydut', { level: 3, stats: { dex: 16, con: 14 }, abilities: classAbilities('haydut'),
    gambit: [{ if: { k: 'yetenek_hazir', v: 'hay_derin_kesik' }, then: { k: 'yetenek', v: 'hay_derin_kesik' } }] });
  const snap = snapshot(A, enemy({ hp: 60, ac: 12 }));
  const first = [{ k: 'temel_saldiri' }, { k: 'yetenek', v: 'hay_aldatma_hamlesi' }] as Action[];
  const r1 = replay(snap, 'kelle', 42n, first);
  r1.runToEnd();
  const r2 = replay(snap, 'kelle', 42n, first);
  r2.runToEnd();
  assert.ok(r1.finished);
  assert.equal(JSON.stringify(r1.log), JSON.stringify(r2.log));
  assert.equal(r1.log.filter((e) => e.olay === 'taktik').every((e) => e.tur > 2), true, 'ilk 2 tur canlı');
});

test('validateAction: geçersiz eylemlerin nedenleri', () => {
  const A = character('ruhban', { abilities: ['ruh_sifa_duasi', 'ruh_kutsal_muhur'], belt: [{ pos: 1, id: 'iksir_can_kucuk', qty: 1 }] });
  const { b } = duel(A, enemy({ hp: 100 }), [...D_FIRST]);
  assert.equal(b.validateAction({ k: 'temel_saldiri' }), null);
  assert.equal(b.validateAction({ k: 'yetenek', v: 'ruh_kutsal_muhur' }), null);
  assert.equal(b.validateAction({ k: 'yetenek', v: 'sov_kalkan_darbesi' }), 'yetenek yok');
  assert.equal(b.validateAction({ k: 'iksir', v: 2 }), 'kemerde iksir yok');
  assert.equal(b.validateAction({ k: 'zipla' } as never), 'bilinmeyen eylem');
  b.A.abilities.get('ruh_kutsal_muhur')!.readyAt = 4;
  assert.equal(b.validateAction({ k: 'yetenek', v: 'ruh_kutsal_muhur' }), 'bekleme süresi (4. turda hazır)');
  b.A.statuses.set('lanet', { turns: 2, fresh: false });
  assert.equal(b.validateAction({ k: 'iksir', v: 1 }), 'lanetli: iyileşemez');
  assert.equal(b.validateAction({ k: 'yetenek', v: 'ruh_sifa_duasi' }), 'lanetli: iyileşemez');
  b.A.statuses.set('susturma', { turns: 1, fresh: false });
  assert.equal(b.validateAction({ k: 'yetenek', v: 'ruh_sifa_duasi' }), 'susturuldu');
  b.A.statuses.clear();
  b.potions.A.charged.set('iksir_can_kucuk', 1);
  assert.equal(b.validateAction({ k: 'iksir', v: 1 }), 'iksir tükendi');
});

test('canlı: gönderilirken geçerli eylem tur içinde geçersizleşirse günlüğe yazılır ve temel saldırı yapılır', () => {
  const A = character('sovalye', { abilities: ['sov_zirh_delen_vurus'] });
  const D = enemy({ hp: 100, attacks: [{ name: 'Mühür', hit: 10, dice: '1d4', apply: [{ status: 'susturma', turns: 1, save: 'wis', dc: 20 }] }] });
  const { b, dice } = duel(A, D, [...D_FIRST, 'd20:10', 'd4:1', 'd20:1', 'd20:1']);
  const act: Action = { k: 'yetenek', v: 'sov_zirh_delen_vurus' };
  assert.equal(b.validateAction(act), null, 'tur başında geçerli');
  b.playRound(act);
  const bad = events(b, 'eylem_gecersiz');
  assert.equal(bad.length, 1);
  assert.equal(bad[0].neden, 'susturuldu');
  assert.equal(b.log.find((e) => e.olay === 'saldiri' && e.kim === 'A')?.eylem, 'temel_saldiri');
  assert.equal(b.A.abilities.get('sov_zirh_delen_vurus')!.readyAt, 1, 'bekleme süresi harcanmadı');
  assert.equal(b.A.statuses.has('susturma'), false, '1 turluk susturma A\'nın turu sonunda biter');
  assert.equal(dice.remaining, 0);
});

test('biten savaşta tur oynanamaz', () => {
  const b = resolveGambit(snapshot(character('sovalye', { stats: { str: 18 } }), enemy({ hp: 5 })), 'kelle', 3n);
  assert.ok(b.finished);
  assert.throws(() => b.playRound(), /savaş bitti/);
  assert.throws(() => replay(b.snapshot, 'kelle', 3n, Array(b.turn + 1).fill(null)), /eylemler bitmeden/);
});

// ------------------------------------------------------------------ özellik testi
const ENEMIES: SnapEnemy[] = [
  enemy({ id: 'kurt', name: 'Kurt', hp: 28, ac: 12, attacks: [
    { name: 'Isırık', hit: 3, dice: '1d6', bonus: 1, weight: 2, apply: [{ status: 'kanama', turns: 2, dice: '1d4', save: 'con', dc: 11 }] },
    { name: 'Pençe', hit: 3, dice: '1d4' },
  ] }),
  enemy({ id: 'hayalet', name: 'Hayalet', hp: 30, ac: 13, stats: { str: 8, dex: 14, con: 10, int: 10, wis: 14, cha: 12 },
    attacks: [{ name: 'Lanet Dokunuşu', hit: 4, dice: '1d8', type: 'lanet', apply: [{ status: 'lanet', turns: 2, save: 'wis', dc: 12 }] },
      { name: 'Çığlık', hit: 4, dice: '1d4', type: 'lanet', weight: 1, apply: [{ status: 'susturma', turns: 1, save: 'wis', dc: 12 }] }],
    traits: { resist: ['fiziksel'], weak: ['kutsal'], immune: ['zehir', 'kanama'], save: { wis: 2 } } }),
  enemy({ id: 'golem', name: 'Pirinç Golem', level: 6, hp: 70, ac: 16, stats: { str: 18, dex: 8, con: 18, int: 3, wis: 8, cha: 1 },
    attacks: [{ name: 'Ezici Yumruk', hit: 6, dice: '2d6', bonus: 3, apply: [{ status: 'sersem', turns: 1, save: 'str', dc: 13 }] }],
    traits: { immune: ['zehir', 'sersem'], weak: ['ates'] } }),
];

function randomCharacter(rng: SeededRng, cls: ClassId, name: string): SnapCharacter {
  const r = (lo: number, hi: number) => lo + rng.die(hi - lo + 1) - 1;
  const stats: StatBlock = { str: r(8, 18), dex: r(8, 18), con: r(8, 18), int: r(8, 18), wis: r(8, 18), cha: r(8, 18) };
  const abilities = classAbilities(cls);
  const conds: GambitRule['if'][] = [
    { k: 'can_alti', v: r(20, 60) }, { k: 'rakip_can_alti', v: r(20, 60) }, { k: 'tur_en_az', v: r(1, 6) }, { k: 'tur_esit', v: 1 },
    { k: 'yetenek_hazir', v: abilities[r(0, abilities.length - 1)] }, { k: 'rakip_durum', v: 'kanama' }, { k: 'kendi_durum', v: 'zehir' },
    { k: 'iksir_var' }, { k: 'her_zaman' },
  ];
  const thens: GambitRule['then'][] = [
    ...abilities.map((v) => ({ k: 'yetenek' as const, v })), { k: 'iksir', v: 1 }, { k: 'iksir', v: 2 }, { k: 'temel_saldiri' },
  ];
  const gambit = Array.from({ length: r(0, 6) }, () => ({ if: conds[r(0, conds.length - 1)], then: thens[r(0, thens.length - 1)] }));
  const potionIds = Object.keys(POTIONS);
  return character(cls, {
    name, level: r(1, 12), stats, abilities, gambit,
    belt: [{ pos: 1, id: 'iksir_can_kucuk', qty: r(0, 3) }, { pos: 2, id: potionIds[r(0, potionIds.length - 1)], qty: r(1, 2) }],
  });
}

function scenarios(rng: SeededRng, cls: ClassId): { kind: BattleKind; snap: Snapshot }[] {
  const A = randomCharacter(rng, cls, 'Oyuncu');
  const foeCls = CLASS_IDS[rng.die(6) - 1];
  const e = ENEMIES[rng.die(ENEMIES.length) - 1];
  return [
    { kind: 'kontrat', snap: snapshot(A, e, { contract: { id: 'k', name: 'Test', skill_check: { stat: 'wis', dc: 12 } } }) },
    { kind: 'zindan', snap: snapshot(A, ENEMIES[0], { floor: 1, waves: ENEMIES }) },
    { kind: 'boss', snap: snapshot(A, ENEMIES[2], { boss: { id: 'b', name: 'Boss', hp: 500, max_hp: 5000 } }) },
    { kind: 'arena', snap: snapshot(A, randomCharacter(rng, foeCls, 'Rakip')) },
    { kind: 'kelle', snap: snapshot(A, e) },
  ];
}

test('özellik: 6 sınıf × 5 savaş türü × 40 tohum — biter, sınırlar korunur, JSON, deterministik', () => {
  const gen = new SeededRng(20261216n);
  let battles = 0;
  const results: Record<string, number> = { zafer: 0, yenilgi: 0, beraberlik: 0 };
  for (let s = 0; s < 40; s++) {
    for (const cls of CLASS_IDS) {
      for (const { kind, snap } of scenarios(gen, cls)) {
        const seed = BigInt(s) * 7919n + 17n;
        const b = resolveGambit(snap, kind, seed);
        battles++;
        results[b.result!]++;
        const where = `${cls}/${kind}/${seed}`;
        assert.ok(b.finished, where);
        assert.ok(b.turn >= 1 && b.turn <= snap.rules.turn_cap, where);
        if (b.result === 'beraberlik') assert.equal(b.turn, snap.rules.turn_cap, where);
        if (b.result === 'yenilgi') assert.equal(b.A.hp, 0, where);
        if (b.result === 'zafer') assert.equal(b.D.hp, 0, where);
        for (const f of [b.A, b.D]) assert.ok(f.hp >= 0 && f.hp <= f.maxHp, `${where} can sınırı`);
        assert.ok(b.potions.A.drunk <= snap.rules.potions_per_battle, `${where} iksir sınırı`);
        assert.ok(b.potions.D.drunk <= snap.rules.potions_per_battle, `${where} iksir sınırı (D)`);
        for (const p of b.potionsUsed()) {
          const slot = snap.attacker.belt.find((x) => x.id === p.id);
          assert.ok(slot && p.qty <= snap.attacker.belt.filter((x) => x.id === p.id).reduce((n, x) => n + x.qty, 0), where);
        }
        const json = JSON.stringify(b.log);
        assert.deepEqual(JSON.parse(json), b.log, `${where} günlük JSON`);
        for (const e of b.log) {
          assert.equal(typeof e.tur, 'number', where);
          assert.ok(typeof e.msg === 'string' && e.msg.length > 0, where);
        }
        assert.equal(b.log.at(-1)!.olay, 'bitis', where);
        assert.equal(b.log.filter((e) => e.olay === 'bitis').length, 1, where);
        if (kind === 'kelle' || kind === 'kontrat') assert.equal(b.damage.A, b.D.maxHp - b.D.hp, `${where} hasar defteri`);
        if (kind === 'boss') assert.equal(b.damage.A, 500 - b.D.hp, `${where} boss havuzu`);
        // Aynı tohum → aynı savaş.
        assert.equal(JSON.stringify(resolveGambit(snap, kind, seed).log), json, `${where} determinizm`);
      }
    }
  }
  assert.equal(battles, 40 * 6 * 5);
  assert.ok(results.zafer > 0 && results.yenilgi > 0, JSON.stringify(results));
});
