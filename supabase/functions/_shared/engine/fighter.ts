// Anlık görüntüden savaşan (karakter ya da düşman) kurulur: statlar + affix'ler, AC, can,
// silah, ek hasar zarları, Yadigâr kuralları, yetenekler ve kemer.
import { armorClass, maxHp, proficiency, statMod } from './rules.ts';
import type {
  AbilityEffect, ArmorWeight, ClassId, DamageType, EnemyAttack, EnemyTraits, GambitRule, Mods,
  PotionEffect, Side, SnapCharacter, SnapEnemy, Stat, StatBlock, StatusId,
} from './types.ts';

export const STATS: Stat[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

export interface ActiveStatus {
  turns: number;
  dice?: string;
  fresh: boolean; // sahibinin bu turunda uygulandı: tur sonunda sayaç düşmez
}

export interface ActiveMod {
  source: string; // yetenek / iksir kimliği
  mods: Mods;
  turns: number;
  fresh: boolean;
}

export interface AbilityState {
  id: string;
  cooldown: number;
  effect: AbilityEffect;
  readyAt: number; // bu turdan itibaren kullanılabilir
}

export interface Fighter {
  side: Side;
  kind: 'karakter' | 'dusman';
  id: string;
  name: string;
  cls: ClassId | null;
  passive: string | null;
  level: number;
  stats: StatBlock;
  prof: number;
  maxHp: number;
  hp: number;
  armor: ArmorWeight | null;
  hasShield: boolean;
  baseAc: number; // geçici değiştiriciler hariç
  weapon: { name: string; dice: string; stat: Stat; type: DamageType };
  hitBonus: number; // hit_p + rün
  pierce: number;
  saveBonus: number;
  initBonus: number;
  skillBonus: number;
  potionPct: number;
  extraDice: { dice: string; type: DamageType; source: string }[];
  legend: Set<string>;
  abilities: Map<string, AbilityState>;
  attacks: EnemyAttack[];
  traits: EnemyTraits;
  gambit: GambitRule[];
  belt: { pos: number; id: string; qty: number; effect: PotionEffect }[];
  statuses: Map<StatusId, ActiveStatus>;
  mods: ActiveMod[];
  nextDmgMult: { mult: number; turns: number; fresh: boolean } | null;
  deathSaveUsed: boolean;
  firstHitDone: boolean;
}

const AFFIX_DICE: Record<string, DamageType> = { bleed_d4: 'kanama', poison_d4: 'zehir', fire_d4: 'ates' };

export function fighterFromCharacter(c: SnapCharacter, side: Side): Fighter {
  const items = c.items ?? [];
  const weaponItem = items.find((i) => i.slot === 'ana_silah' && i.base.damage_dice && i.base.damage_stat);
  const twoHanded = weaponItem?.base.two_handed ?? false;
  // Çift elli silahla yan el kilitlenir (GDD §4): veri tutarsız olsa da yan el sayılmaz.
  const worn = items.filter((i) => !(twoHanded && i.slot === 'yan_el'));

  const stats: StatBlock = { ...c.stats };
  let hitBonus = 0, acBonus = 0, pierce = 0, saveBonus = 0, initBonus = 0, skillBonus = 0, potionPct = 0;
  const extraDice: Fighter['extraDice'] = [];
  const legend = new Set<string>();
  let armorBase = 0, shield = 0;
  let armor: ArmorWeight | null = null;
  let hasShield = false;

  for (const it of worn) {
    for (const a of it.affixes ?? []) {
      const v = Number(a.v) || 0;
      if (a.id.endsWith('_p') && (STATS as string[]).includes(a.id.slice(0, -2))) {
        stats[a.id.slice(0, -2) as Stat] += v;
      } else if (a.id === 'ac_p') acBonus += v;
      else if (a.id === 'hit_p') hitBonus += v;
      else if (a.id === 'pierce_p') pierce += v;
      else if (a.id === 'save_p') saveBonus += v;
      else if (a.id === 'init_p') initBonus += v;
      else if (a.id === 'skill_p') skillBonus += v;
      else if (a.id === 'potion_pct') potionPct += v;
      else if (AFFIX_DICE[a.id] && v > 0) extraDice.push({ dice: `${v}d4`, type: AFFIX_DICE[a.id], source: a.id });
    }
    const sock = it.socket as { hit?: number; ac?: number; dmg_dice?: string; type?: DamageType } | null;
    if (sock) {
      if (typeof sock.hit === 'number') hitBonus += sock.hit;
      if (typeof sock.ac === 'number') acBonus += sock.ac;
      if (typeof sock.dmg_dice === 'string') {
        extraDice.push({ dice: sock.dmg_dice, type: sock.type ?? 'fiziksel', source: 'run' });
      }
    }
    if (it.legendary) legend.add(it.legendary);
    if (it.slot === 'govde') {
      armor = it.base.armor_weight;
      armorBase += it.base.base_ac;
    } else if (it.slot === 'yan_el' && it.base.is_shield) {
      hasShield = true;
      shield += it.base.base_ac;
    } else if (it.slot !== 'ana_silah') {
      armorBase += it.base.base_ac; // başlık, eldiven, çizme, pelerin …
    }
  }

  // Demir İrade (Şövalye): kalkan kuşanılınca AC +2.
  if (c.passive === 'demir_irade' && hasShield) acBonus += 2;

  // Simya Mahzeni: iksir etkisi (anlık görüntüde `guild.potion_pct`; yoksa 0).
  potionPct += Math.max(0, Math.floor(Number(c.guild?.potion_pct) || 0));

  const level = c.level;
  const fullHp = maxHp(c.hit_die, level, statMod(stats.con));
  // Cemiyet Savaşı: eleme zincirinde kazanan kalan canıyla sonraki rakibe çıkar.
  const hp = typeof c.start_hp === 'number' && c.start_hp > 0 ? Math.max(1, Math.min(fullHp, Math.floor(c.start_hp))) : fullHp;
  const weapon = weaponItem
    ? { name: weaponItem.base.id, dice: weaponItem.base.damage_dice!, stat: weaponItem.base.damage_stat!, type: 'fiziksel' as DamageType }
    : { name: 'yumruk', dice: '1d4', stat: 'str' as Stat, type: 'fiziksel' as DamageType };

  return {
    side, kind: 'karakter', id: c.id, name: c.name, cls: c.class, passive: c.passive, level, stats,
    prof: proficiency(level), maxHp: fullHp, hp,
    armor, hasShield,
    baseAc: armorClass({ armorBase, dexMod: statMod(stats.dex), armor, shield, bonus: acBonus }),
    weapon, hitBonus, pierce, saveBonus, initBonus, skillBonus, potionPct, extraDice, legend,
    abilities: new Map((c.abilities ?? []).map((a) => [a.id, { id: a.id, cooldown: a.cooldown, effect: a.effect, readyAt: 1 }])),
    attacks: [], traits: {},
    gambit: c.gambit ?? [],
    belt: (c.belt ?? []).slice().sort((a, b) => a.pos - b.pos),
    statuses: new Map(), mods: [], nextDmgMult: null, deathSaveUsed: false, firstHitDone: false,
  };
}

/** Düşman. `pool`: Dünya Boss'unda ortak can havuzu (kalan / en çok). */
export function fighterFromEnemy(e: SnapEnemy, side: Side, pool?: { hp: number; max: number }): Fighter {
  const hp = pool ? pool.hp : e.hp;
  return {
    side, kind: 'dusman', id: e.id, name: e.name, cls: null, passive: null, level: e.level,
    stats: { ...e.stats }, prof: 0, maxHp: pool ? pool.max : e.hp, hp,
    armor: null, hasShield: false, baseAc: e.ac,
    weapon: { name: 'saldiri', dice: '1d4', stat: 'str', type: 'fiziksel' },
    hitBonus: 0, pierce: 0, saveBonus: 0, initBonus: 0, skillBonus: 0, potionPct: 0,
    extraDice: [], legend: new Set(),
    abilities: new Map(), attacks: e.attacks ?? [], traits: e.traits ?? {},
    gambit: [], belt: [],
    statuses: new Map(), mods: [], nextDmgMult: null, deathSaveUsed: false, firstHitDone: false,
  };
}

/** Geçici değiştiricilerin toplamı (buff/debuff). */
export function modSum(f: Fighter, key: 'ac' | 'hit' | 'dmg' | 'save' | 'init'): number {
  return f.mods.reduce((s, m) => s + (typeof m.mods[key] === 'number' ? (m.mods[key] as number) : 0), 0);
}

export function currentAc(f: Fighter): number {
  return f.baseAc + modSum(f, 'ac');
}

export function hasDisadvantageMod(f: Fighter): boolean {
  return f.mods.some((m) => m.mods.disadvantage === true);
}

export function mod(f: Fighter, s: Stat): number {
  return statMod(f.stats[s]);
}
