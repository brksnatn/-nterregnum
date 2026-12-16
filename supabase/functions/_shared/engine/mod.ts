// Interregnum d20 savaş motoru · dış arayüz.
//
// Determinizm: savaş = f(anlık görüntü, tohum, canlı eylemler). Canlı modda her istek, savaşı
// baştan aynı tohumla yeniden oynatır (replay) ve yalnızca yeni turu ekler; böylece motor durumu
// hiçbir yerde saklanmaz, istemci tohumu göremez ve biten her savaş açıklanan tohumla aynı motor
// sürümünde birebir yeniden üretilebilir.
import { Battle } from './battle.ts';
import type { BattleOptions } from './battle.ts';
import { SeededRng } from './rng.ts';
import type { Action, BattleKind, Snapshot } from './types.ts';

/** battles.engine_version'a yazılır. Kural değişikliği = yeni sürüm (eski savaşlar yeniden oynatılamaz). */
export const ENGINE_VERSION = 'd20-1.0.0';

export { Battle, ILK_KURSUN_IGNORE_AC } from './battle.ts';
export type { BattleOptions } from './battle.ts';
export { SeededRng, ScriptedDice } from './rng.ts';
export type { DiceSource } from './rng.ts';
export * from './rules.ts';
export { pickGambit, describeRule, MAX_GAMBIT_ROWS } from './gambit.ts';
export type * from './types.ts';

/**
 * Savaşı tohumdan yeniden kurar ve verilen canlı eylemleri sırayla oynatır.
 * `actions[i]` (i+1). turun oyuncu eylemidir; `null` o turu Taktik Planı oynatır.
 */
export function replay(
  snapshot: Snapshot, kind: BattleKind, seed: bigint, actions: (Action | null)[], opts: BattleOptions = {},
): Battle {
  const b = new Battle(snapshot, kind, new SeededRng(seed), opts);
  for (const a of actions) {
    if (b.finished) throw new Error('yeniden oynatma: savaş eylemler bitmeden sona erdi');
    b.playRound(a ?? undefined);
  }
  return b;
}

/** Gambit ile Hızlı Çöz: savaşı baştan sona Taktik Planı ile çözer. */
export function resolveGambit(snapshot: Snapshot, kind: BattleKind, seed: bigint, opts: BattleOptions = {}): Battle {
  const b = new Battle(snapshot, kind, new SeededRng(seed), opts);
  b.runToEnd();
  return b;
}
