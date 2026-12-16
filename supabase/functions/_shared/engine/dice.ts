// Zar ifadeleri: "NdM" (1d4 … 4d12). Avantaj / Dezavantaj: 2d20, yüksek / düşük alınır.
import type { DiceSource } from './rng.ts';

export interface DiceExpr {
  count: number;
  sides: number;
}

const DICE_RE = /^([1-9]\d?)d(4|6|8|10|12|20)$/;

export function parseDice(expr: string): DiceExpr {
  const m = DICE_RE.exec(expr);
  if (!m) throw new Error(`geçersiz zar ifadesi: ${expr}`);
  return { count: Number(m[1]), sides: Number(m[2]) };
}

/** İfadeyi `times` kez atar (kritikte 2). Tek tek zarları ve toplamı döndürür. */
export function rollDice(src: DiceSource, expr: string, times = 1): { rolls: number[]; total: number } {
  const { count, sides } = parseDice(expr);
  const rolls: number[] = [];
  for (let i = 0; i < count * times; i++) rolls.push(src.die(sides));
  return { rolls, total: rolls.reduce((a, b) => a + b, 0) };
}

export type Edge = 'avantaj' | 'dezavantaj' | 'normal';

/** Avantaj ve Dezavantaj birbirini götürür (D&D 5e). */
export function edgeOf(adv: boolean, dis: boolean): Edge {
  if (adv && !dis) return 'avantaj';
  if (dis && !adv) return 'dezavantaj';
  return 'normal';
}

/** d20 atar; Avantaj/Dezavantajda iki zar atılır, yüksek/düşük alınır. */
export function rollD20(src: DiceSource, edge: Edge): { rolls: number[]; natural: number } {
  if (edge === 'normal') {
    const v = src.die(20);
    return { rolls: [v], natural: v };
  }
  const a = src.die(20);
  const b = src.die(20);
  return { rolls: [a, b], natural: edge === 'avantaj' ? Math.max(a, b) : Math.min(a, b) };
}
