// Test fikstürleri: 14_seed_mvp_content ile aynı sayılar (sınıf, başlangıç eşyası, yetenek).
import { Battle, ScriptedDice } from '../_shared/engine/mod.ts';
import type {
  AbilityEffect, BattleKind, ClassId, GambitRule, PotionEffect, Rules, SnapCharacter, SnapContext, SnapEnemy, SnapItem,
  Snapshot, StatBlock,
} from '../_shared/engine/mod.ts';

export const RULES: Rules = { bloody_mist_turn: 15, bloody_mist_pct: 20, turn_cap: 50, potions_per_battle: 2 };

type Base = SnapItem['base'];
const B = (id: string, b: Partial<Base>): Base => ({
  id, armor_weight: null, base_ac: 0, is_shield: false, damage_dice: null, damage_stat: null, two_handed: false, ...b,
});

export const BASES: Record<string, { slot: string; base: Base }> = {
  demir_kilic: { slot: 'ana_silah', base: B('demir_kilic', { damage_dice: '1d8', damage_stat: 'str' }) },
  savas_baltasi: { slot: 'ana_silah', base: B('savas_baltasi', { damage_dice: '2d6', damage_stat: 'str', two_handed: true }) },
  capakli_tabanca: { slot: 'ana_silah', base: B('capakli_tabanca', { damage_dice: '1d10', damage_stat: 'dex' }) },
  pirinc_baston: { slot: 'ana_silah', base: B('pirinc_baston', { damage_dice: '1d6', damage_stat: 'int' }) },
  demir_gurz: { slot: 'ana_silah', base: B('demir_gurz', { damage_dice: '1d6', damage_stat: 'wis' }) },
  baston_kilic: { slot: 'ana_silah', base: B('baston_kilic', { damage_dice: '1d6', damage_stat: 'dex' }) },
  ayin_hanceri: { slot: 'ana_silah', base: B('ayin_hanceri', { damage_dice: '1d4', damage_stat: 'int' }) },
  tahta_kalkan: { slot: 'yan_el', base: B('tahta_kalkan', { base_ac: 1, is_shield: true }) },
  demir_kalkan: { slot: 'yan_el', base: B('demir_kalkan', { base_ac: 2, is_shield: true }) },
  ayin_kitabi: { slot: 'yan_el', base: B('ayin_kitabi', {}) },
  deri_yelek: { slot: 'govde', base: B('deri_yelek', { armor_weight: 'hafif', base_ac: 1 }) },
  zincir_gomlek: { slot: 'govde', base: B('zincir_gomlek', { armor_weight: 'orta', base_ac: 3 }) },
  demir_kusak_zirh: { slot: 'govde', base: B('demir_kusak_zirh', { armor_weight: 'agir', base_ac: 4 }) },
  demir_migfer: { slot: 'baslik', base: B('demir_migfer', { base_ac: 1 }) },
  deri_kemer: { slot: 'iksir_kemeri', base: B('deri_kemer', {}) },
  bakir_yuzuk: { slot: 'yuzuk', base: B('bakir_yuzuk', {}) },
  yolcu_pelerini: { slot: 'pelerin', base: B('yolcu_pelerini', {}) },
};

export function item(baseId: string, extra: Partial<SnapItem> = {}): SnapItem {
  const b = BASES[baseId];
  if (!b) throw new Error(`fikstürde taban yok: ${baseId}`);
  return { id: `it_${baseId}`, slot: b.slot, rarity: 'siradan', upgrade: 0, affixes: [], legendary: null, socket: null, base: b.base, ...extra };
}

export const CLASSES: Record<ClassId, { hit_die: number; passive: string; starter: string[] }> = {
  sovalye: { hit_die: 10, passive: 'demir_irade', starter: ['demir_kilic', 'tahta_kalkan', 'demir_kusak_zirh', 'deri_kemer'] },
  silahsor: { hit_die: 8, passive: 'ilk_kursun', starter: ['capakli_tabanca', 'zincir_gomlek', 'deri_kemer'] },
  simyaci: { hit_die: 8, passive: 'bulasici_karisim', starter: ['pirinc_baston', 'deri_yelek', 'deri_kemer'] },
  ruhban: { hit_die: 8, passive: 'muhurlu_zihin', starter: ['demir_gurz', 'tahta_kalkan', 'zincir_gomlek', 'deri_kemer'] },
  haydut: { hit_die: 8, passive: 'kontra', starter: ['baston_kilic', 'deri_yelek', 'deri_kemer'] },
  buyucu: { hit_die: 6, passive: 'kan_bedeli', starter: ['ayin_hanceri', 'ayin_kitabi', 'deri_yelek', 'deri_kemer'] },
};

/** 14_seed_mvp_content yetenekleri (aynı effect JSON'u). */
export const ABILITIES: Record<string, { class: ClassId; cooldown: number; effect: AbilityEffect }> = {
  sov_kalkan_darbesi: { class: 'sovalye', cooldown: 3, effect: { kind: 'attack', stat: 'str', dice: '1d8', type: 'fiziksel', on_hit: [{ status: 'sersem', turns: 1, save: 'str' }] } },
  sov_zirh_delen_vurus: { class: 'sovalye', cooldown: 3, effect: { kind: 'attack', stat: 'str', dice: '2d6', type: 'fiziksel', ignore_ac: 3 } },
  sov_demir_durus: { class: 'sovalye', cooldown: 4, effect: { kind: 'buff', mods: { ac: 2 }, turns: 3, self: { heal: { dice: '1d8', stat: 'con' } } } },
  sil_isaretli_atis: { class: 'silahsor', cooldown: 3, effect: { kind: 'attack', stat: 'dex', dice: '1d10', type: 'fiziksel', on_hit: [{ status: 'isaretli', turns: 3 }] } },
  sil_cakmakli_salvo: { class: 'silahsor', cooldown: 4, effect: { kind: 'attack', stat: 'dex', dice: '3d6', type: 'fiziksel' } },
  sil_okult_av: { class: 'silahsor', cooldown: 3, effect: { kind: 'attack', stat: 'dex', dice: '2d8', type: 'kutsal', ignore_ac: 2, hit_bonus: 1 } },
  sim_zehir_sisesi: { class: 'simyaci', cooldown: 3, effect: { kind: 'save', stat: 'int', save: 'con', dice: '1d6', type: 'zehir', on_fail: [{ status: 'zehir', turns: 3, dice: '1d4' }] } },
  sim_yakici_karisim: { class: 'simyaci', cooldown: 3, effect: { kind: 'save', stat: 'int', save: 'dex', dice: '2d6', type: 'ates', half: true, on_fail: [{ status: 'yaniyor', turns: 2, dice: '1d6' }] } },
  sim_onarici_iksir: { class: 'simyaci', cooldown: 4, effect: { kind: 'heal', stat: 'int', dice: '2d6', flat: 2 } },
  ruh_kutsal_muhur: { class: 'ruhban', cooldown: 3, effect: { kind: 'attack', stat: 'wis', dice: '2d6', type: 'kutsal' } },
  ruh_susturma_ayini: { class: 'ruhban', cooldown: 4, effect: { kind: 'save', stat: 'wis', save: 'wis', dice: '1d4', type: 'kutsal', on_fail: [{ status: 'susturma', turns: 2 }] } },
  ruh_sifa_duasi: { class: 'ruhban', cooldown: 4, effect: { kind: 'heal', stat: 'wis', dice: '2d8', flat: 0 } },
  hay_derin_kesik: { class: 'haydut', cooldown: 2, effect: { kind: 'attack', stat: 'dex', dice: '1d8', type: 'fiziksel', on_hit: [{ status: 'kanama', turns: 3, dice: '1d4' }] } },
  hay_aldatma_hamlesi: { class: 'haydut', cooldown: 4, effect: { kind: 'debuff', stat: 'cha', save: 'wis', turns: 2, mods: { disadvantage: true } } },
  hay_arka_darbe: { class: 'haydut', cooldown: 3, effect: { kind: 'attack', stat: 'dex', dice: '3d6', type: 'fiziksel', adv_if: ['sersem', 'susturma', 'isaretli'] } },
  buy_kan_ayini: { class: 'buyucu', cooldown: 3, effect: { kind: 'attack', stat: 'int', dice: '2d8', type: 'lanet', lifesteal_pct: 50 } },
  buy_kan_sunagi: { class: 'buyucu', cooldown: 3, effect: { kind: 'buff', turns: 3, self: { cost_pct: 15, next_dmg_mult: 2 } } },
  buy_yara_laneti: { class: 'buyucu', cooldown: 4, effect: { kind: 'save', stat: 'int', save: 'wis', dice: '2d6', type: 'lanet', on_fail: [{ status: 'lanet', turns: 3 }] } },
};

export const POTIONS: Record<string, PotionEffect> = {
  iksir_can_kucuk: { kind: 'heal', dice: '2d4', flat: 2 },
  iksir_keskin_goz: { kind: 'buff', mods: { hit: 2 }, turns: 3 },
  iksir_panzehir: { kind: 'cleanse', statuses: ['zehir', 'kanama', 'yaniyor'] },
};

const TEN: StatBlock = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

export function character(cls: ClassId, o: {
  name?: string; level?: number; stats?: Partial<StatBlock>; items?: SnapItem[]; abilities?: string[];
  gambit?: GambitRule[]; belt?: { pos: number; id: string; qty: number }[];
} = {}): SnapCharacter {
  const c = CLASSES[cls];
  return {
    type: 'karakter', id: `ch_${cls}`, name: o.name ?? cls, class: cls, level: o.level ?? 1,
    stats: { ...TEN, ...o.stats }, hit_die: c.hit_die, passive: c.passive,
    abilities: (o.abilities ?? []).map((id) => ({ id, cooldown: ABILITIES[id].cooldown, effect: ABILITIES[id].effect })),
    items: o.items ?? c.starter.map((id) => item(id)),
    gambit: o.gambit ?? [],
    belt: (o.belt ?? []).map((b) => ({ ...b, effect: POTIONS[b.id] })),
    guild: null,
  };
}

export function enemy(o: Partial<SnapEnemy> = {}): SnapEnemy {
  return {
    type: 'dusman', id: 'kukla', name: 'Kukla', level: 1, ac: 10, hp: 30, stats: { ...TEN },
    attacks: [{ name: 'Vuruş', hit: 0, dice: '1d4', bonus: 0, type: 'fiziksel' }], traits: {}, ...o,
  };
}

export function snapshot(A: SnapCharacter, D: SnapCharacter | SnapEnemy, context: SnapContext = {}, rules: Partial<Rules> = {}): Snapshot {
  return { rules: { ...RULES, ...rules }, attacker: A, defender: D, context };
}

/** Senaryolu zarla savaş kurar. Varsayılan tür 'kelle' (yetenek zarı yok). */
export function duel(
  A: SnapCharacter, D: SnapCharacter | SnapEnemy, script: (number | string)[],
  o: { kind?: BattleKind; context?: SnapContext; rules?: Partial<Rules> } = {},
): { b: Battle; dice: ScriptedDice } {
  const dice = new ScriptedDice(script);
  const b = new Battle(snapshot(A, D, o.context, o.rules), o.kind ?? 'kelle', dice);
  return { b, dice };
}

/** İnisiyatif: A önce (d20 20 / d20 1). */
export const A_FIRST = ['d20:20', 'd20:1'];
/** İnisiyatif: D önce. */
export const D_FIRST = ['d20:1', 'd20:20'];

export function events(b: Battle, olay: string) {
  return b.log.filter((e) => e.olay === olay);
}
