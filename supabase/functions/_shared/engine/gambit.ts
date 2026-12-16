// Taktik Planı (Gambit): en fazla 5 satır "EĞER <koşul> İSE <aksiyon>", yukarıdan aşağı
// öncelikli. Koşulu tutan ve aksiyonu o an yapılabilir olan ilk satır seçilir; hiçbiri
// tutmazsa en alttaki varsayılan temel saldırıdır (GDD §3).
import type { Fighter } from './fighter.ts';
import type { Action, GambitRule } from './types.ts';

export interface GambitContext {
  turn: number;
  self: Fighter;
  foe: Fighter;
  canDo(action: Action): boolean;
  hasPotion(): boolean;
}

export interface GambitPick {
  action: Action;
  row: number | null; // 1..5; null = varsayılan temel saldırı
}

export const MAX_GAMBIT_ROWS = 5;

export function conditionHolds(rule: GambitRule, ctx: GambitContext): boolean {
  const { self, foe, turn } = ctx;
  const v = rule.if.v;
  switch (rule.if.k) {
    case 'her_zaman':
      return true;
    case 'can_alti':
      return typeof v === 'number' && self.hp * 100 < v * self.maxHp;
    case 'rakip_can_alti':
      return typeof v === 'number' && foe.hp * 100 < v * foe.maxHp;
    case 'tur_en_az':
      return typeof v === 'number' && turn >= v;
    case 'tur_esit':
      return typeof v === 'number' && turn === v;
    case 'yetenek_hazir': {
      const a = typeof v === 'string' ? self.abilities.get(v) : undefined;
      return !!a && turn >= a.readyAt;
    }
    case 'rakip_durum':
      return typeof v === 'string' && foe.statuses.has(v as never);
    case 'kendi_durum':
      return typeof v === 'string' && self.statuses.has(v as never);
    case 'iksir_var':
      return ctx.hasPotion();
    default:
      return false; // bilinmeyen koşul: satır atlanır
  }
}

export function pickGambit(rules: GambitRule[], ctx: GambitContext): GambitPick {
  const rows = (rules ?? []).slice(0, MAX_GAMBIT_ROWS);
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (!r?.if || !r?.then) continue;
    if (!conditionHolds(r, ctx)) continue;
    const action: Action = r.then.v === undefined ? { k: r.then.k } : { k: r.then.k, v: r.then.v };
    if (ctx.canDo(action)) return { action, row: i + 1 };
  }
  return { action: { k: 'temel_saldiri' }, row: null };
}

const COND_TEXT: Record<string, (v: unknown) => string> = {
  her_zaman: () => 'her zaman',
  can_alti: (v) => `canım %${v} altında`,
  rakip_can_alti: (v) => `rakibin canı %${v} altında`,
  tur_en_az: (v) => `tur ≥ ${v}`,
  tur_esit: (v) => `tur = ${v}`,
  yetenek_hazir: (v) => `${v} hazır`,
  rakip_durum: (v) => `rakip ${v}`,
  kendi_durum: (v) => `ben ${v}`,
  iksir_var: () => 'iksirim var',
};

export function describeRule(rule: GambitRule, names: Record<string, string> = {}): string {
  const c = COND_TEXT[rule.if.k]?.(typeof rule.if.v === 'string' ? (names[rule.if.v] ?? rule.if.v) : rule.if.v) ?? rule.if.k;
  const a = rule.then.k === 'temel_saldiri'
    ? 'temel saldırı'
    : rule.then.k === 'iksir'
      ? `iksir (kemer ${rule.then.v})`
      : `${names[String(rule.then.v)] ?? rule.then.v}`;
  return `EĞER ${c} İSE ${a}`;
}
