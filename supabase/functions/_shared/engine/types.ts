// Interregnum d20 savaş motoru · tipler.
// Anlık görüntü (snapshot) biçimi SQL'deki game._combatant / game._enemy_snapshot /
// game._battle_rules çıktısıdır (06_battles). JSON alanlarının anlamı docs/engine-contract.md.

export type Stat = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
export type StatBlock = Record<Stat, number>;
export type ClassId = 'sovalye' | 'silahsor' | 'simyaci' | 'ruhban' | 'haydut' | 'buyucu';
export type DamageType = 'fiziksel' | 'zehir' | 'kanama' | 'ates' | 'lanet' | 'kutsal';
export type StatusId = 'zehir' | 'kanama' | 'sersem' | 'susturma' | 'lanet' | 'yaniyor' | 'isaretli';
export type ArmorWeight = 'hafif' | 'orta' | 'agir';
export type BattleKind = 'kontrat' | 'zindan' | 'arena' | 'boss' | 'kelle' | 'baskin' | 'cemiyet_savasi';
export type BattleMode = 'canli' | 'gambit';
export type BattleResult = 'zafer' | 'yenilgi' | 'beraberlik';
export type Side = 'A' | 'D';

export interface Rules {
  bloody_mist_turn: number;
  bloody_mist_pct: number;
  turn_cap: number;
  potions_per_battle: number;
}

// --- Etki JSON'ları (engine-contract §1–§3) -------------------------------------------
export interface StatusEntry {
  status: StatusId;
  turns: number;
  dice?: string;
  save?: Stat;
  dc?: number; // yalnızca düşman saldırılarında
}

export interface Mods {
  ac?: number;
  hit?: number;
  dmg?: number;
  save?: number;
  init?: number;
  disadvantage?: boolean;
}

export interface SelfEffect {
  cost_pct?: number;
  next_dmg_mult?: number;
  heal?: { dice?: string; stat?: Stat; flat?: number };
}

export interface AbilityEffect {
  kind: 'attack' | 'save' | 'heal' | 'buff' | 'debuff';
  type?: DamageType;
  stat?: Stat;
  save?: Stat;
  dice?: string;
  flat?: number;
  hit_bonus?: number;
  ignore_ac?: number;
  adv?: boolean;
  adv_if?: StatusId[];
  lifesteal_pct?: number;
  half?: boolean;
  on_hit?: StatusEntry[];
  on_fail?: StatusEntry[];
  mods?: Mods;
  turns?: number;
  self?: SelfEffect;
}

export interface PotionEffect {
  kind: 'heal' | 'buff' | 'cleanse';
  dice?: string;
  flat?: number;
  mods?: Mods;
  turns?: number;
  statuses?: StatusId[];
}

export interface EnemyAttack {
  name: string;
  hit: number;
  dice: string;
  bonus?: number;
  type?: DamageType;
  weight?: number;
  apply?: StatusEntry[];
}

export interface EnemyTraits {
  resist?: DamageType[];
  weak?: DamageType[];
  immune?: string[]; // hasar türü ya da durum adı
  save?: Partial<Record<Stat, number>>;
}

// --- Gambit (game.gambits.rules) --------------------------------------------------------
export type GambitCondKey =
  | 'her_zaman' | 'can_alti' | 'rakip_can_alti' | 'tur_en_az' | 'tur_esit'
  | 'yetenek_hazir' | 'rakip_durum' | 'kendi_durum' | 'iksir_var';
export type ActionKey = 'temel_saldiri' | 'yetenek' | 'iksir';

export interface GambitRule {
  if: { k: GambitCondKey; v?: number | string };
  then: { k: ActionKey; v?: number | string };
}

/** Bir turda alınacak eylem: temel saldırı, yetenek (kimlik) ya da iksir (kemer yuvası 1|2). */
export interface Action {
  k: ActionKey;
  v?: number | string;
}

// --- Anlık görüntü ------------------------------------------------------------------------
export interface SnapItem {
  id: string;
  slot: string;
  rarity: string;
  upgrade?: number;
  affixes: { id: string; v: number }[];
  legendary: string | null;
  socket: Record<string, unknown> | null;
  base: {
    id: string;
    armor_weight: ArmorWeight | null;
    base_ac: number;
    is_shield: boolean;
    damage_dice: string | null;
    damage_stat: Stat | null;
    two_handed: boolean;
  };
}

export interface SnapCharacter {
  type: 'karakter';
  id: string;
  name: string;
  class: ClassId;
  level: number;
  stats: StatBlock;
  hit_die: number;
  passive: string;
  abilities: { id: string; cooldown: number; effect: AbilityEffect }[];
  items: SnapItem[];
  gambit: GambitRule[];
  belt: { pos: number; id: string; qty: number; effect: PotionEffect }[];
  guild?: Record<string, number> | null;
  /** Cemiyet Savaşı zincirinde bir önceki maçtan taşınan can (yoksa tam can). */
  start_hp?: number;
}

export interface SnapEnemy {
  type: 'dusman';
  id: string;
  name: string;
  title?: string;
  kind?: string;
  level: number;
  ac: number;
  hp: number;
  stats: StatBlock;
  attacks: EnemyAttack[];
  traits: EnemyTraits;
}

export interface SnapContext {
  contract?: {
    id: string;
    name: string;
    intro?: string;
    skill_check?: { stat: Stat; dc: number; basari?: string; basarisiz?: string } | null;
  };
  floor?: number;
  waves?: SnapEnemy[];
  boss?: { id: string; name: string; hp: number; max_hp: number };
  bounty?: { id: string; title: string; hint?: string };
}

export interface Snapshot {
  rules: Rules;
  attacker: SnapCharacter;
  defender: SnapCharacter | SnapEnemy;
  context: SnapContext;
}

// --- Günlük -------------------------------------------------------------------------------
/** Okunabilir d20 günlüğü satırı. `olay` türü belirler, `msg` Türkçe cümledir. */
export interface LogEntry {
  tur: number;
  olay: string;
  msg: string;
  kim?: Side;
  hedef?: Side;
  [k: string]: unknown;
}
