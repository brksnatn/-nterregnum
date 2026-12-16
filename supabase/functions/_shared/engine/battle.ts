// Interregnum d20 savaş akışı. Tek giriş noktası `Battle`: anlık görüntü + zar kaynağı ile
// kurulur, `playRound(eylem?)` ile tur tur ilerler. Canlı modda A tarafının eylemini oyuncu
// verir; verilmezse (Gambit ile Hızlı Çöz, PvP) Taktik Planı seçer. Düşman ağırlıklı
// saldırı seçer. Her şey `log`a okunabilir JSON satırları olarak yazılır.
import { edgeOf, rollD20, rollDice } from './dice.ts';
import type { Edge } from './dice.ts';
import {
  currentAc, fighterFromCharacter, fighterFromEnemy, hasDisadvantageMod, mod, modSum,
} from './fighter.ts';
import type { AbilityState, Fighter } from './fighter.ts';
import { describeRule, pickGambit } from './gambit.ts';
import { applyPercent, hitOutcome, mistPercent, saveDc } from './rules.ts';
import type { DiceSource } from './rng.ts';
import type {
  AbilityEffect, Action, BattleKind, BattleResult, DamageType, LogEntry, Mods, PotionEffect, SelfEffect,
  Side, SnapEnemy, Snapshot, Stat, StatusEntry, StatusId,
} from './types.ts';

const DOT: Partial<Record<StatusId, DamageType>> = { zehir: 'zehir', kanama: 'kanama', yaniyor: 'ates' };
const STATUS_NAME: Record<StatusId, string> = {
  zehir: 'Zehir', kanama: 'Kanama', sersem: 'Sersem', susturma: 'Susturma', lanet: 'Lanet',
  yaniyor: 'Yanıyor', isaretli: 'İşaretli',
};
const STAT_NAME: Record<Stat, string> = { str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA' };
const EDGE_NAME: Record<Edge, string> = { avantaj: ' (Avantajlı)', dezavantaj: ' (Dezavantajlı)', normal: '' };

export interface BattleOptions {
  /** Kimlik → görünen ad (yetenek, iksir, eşya tabanı). Yalnızca `msg` metnini etkiler. */
  names?: Record<string, string>;
}

interface AttackSpec {
  eylem: string; // temel_saldiri | yetenek kimliği | düşman saldırısı adı | kontra
  label: string;
  hitMod: number;
  dice: string;
  dmgFlat: number;
  type: DamageType;
  ignoreAc: number;
  adv: boolean;
  advIf?: StatusId[];
  lifestealPct?: number;
  onHit?: StatusEntry[];
  onHitDc?: number;
  isAbility: boolean;
  isRiposte: boolean;
  withExtraDice: boolean;
}

interface PotionLedger {
  drunk: number;
  charged: Map<string, number>;
  freeUsed: boolean;
}

export class Battle {
  readonly kind: BattleKind;
  readonly rules: Snapshot['rules'];
  readonly snapshot: Snapshot;
  readonly dice: DiceSource;
  readonly names: Record<string, string>;
  A: Fighter;
  D: Fighter;
  readonly waves: SnapEnemy[];
  wave = 0;
  turn = 0; // oynanan son tur (0 = hazırlık)
  order: Side[] = ['A', 'D'];
  log: LogEntry[] = [];
  result: BattleResult | null = null;
  skill: 'basari' | 'basarisiz' | null = null;
  /** Kütüphane & Arşiv: bu savaşta haftalık yeniden atış kullanıldı mı? */
  rerolled = false;
  damage: Record<Side, number> = { A: 0, D: 0 };
  potions: Record<Side, PotionLedger> = {
    A: { drunk: 0, charged: new Map(), freeUsed: false },
    D: { drunk: 0, charged: new Map(), freeUsed: false },
  };
  #enemyFirstAttackAdv = false;
  #actor: Side | null = null;
  #needInitiative = false;
  #deathOrder: Side[] = [];

  constructor(snapshot: Snapshot, kind: BattleKind, dice: DiceSource, opts: BattleOptions = {}) {
    this.snapshot = snapshot;
    this.kind = kind;
    this.rules = snapshot.rules;
    this.dice = dice;
    this.names = opts.names ?? {};
    this.A = fighterFromCharacter(snapshot.attacker, 'A');
    const ctx = snapshot.context ?? {};
    if (snapshot.defender.type === 'karakter') {
      this.waves = [];
      this.D = fighterFromCharacter(snapshot.defender, 'D');
    } else {
      this.waves = ctx.waves && ctx.waves.length > 0 ? ctx.waves : [snapshot.defender];
      const pool = (kind === 'boss' || kind === 'baskin') && ctx.boss ? { hp: ctx.boss.hp, max: ctx.boss.max_hp } : undefined;
      this.D = fighterFromEnemy(this.waves[0], 'D', pool);
    }
    this.#prelude();
  }

  get finished(): boolean {
    return this.result !== null;
  }

  // ------------------------------------------------------------------ hazırlık
  #prelude(): void {
    const { A, D } = this;
    this.#log({
      olay: 'basla', tur: 0,
      A: { ad: A.name, sinif: A.cls, seviye: A.level, can: A.hp, ac: currentAc(A) },
      D: { ad: D.name, seviye: D.level, can: D.hp, ac: currentAc(D), dalga: this.waves.length || undefined },
      msg: `${A.name} (Sv.${A.level}, ${A.hp} can, AC ${currentAc(A)}) karşısında ${D.name} (Sv.${D.level}, ${D.hp} can, AC ${currentAc(D)}).`,
    });
    const sc = this.snapshot.context?.contract?.skill_check;
    if (this.kind === 'kontrat' && sc && sc.stat && typeof sc.dc === 'number') {
      let r = rollD20(this.dice, 'normal');
      const bonus = mod(A, sc.stat) + A.prof + A.skillBonus;
      let total = r.natural + bonus;
      if (total < sc.dc && (Number(this.snapshot.attacker.guild?.reroll) || 0) > 0) {
        // Kütüphane & Arşiv: haftalık ek yeniden atış (başarısız yetenek zarı bir kez yinelenir).
        this.rerolled = true;
        this.#log({
          olay: 'yetenek_zari_tekrar', tur: 0, kim: 'A', stat: sc.stat, zar: r.rolls, bonus, toplam: total, dc: sc.dc,
          msg: `Yetenek zarı (${STAT_NAME[sc.stat]}): d20 [${r.natural}] ${sign(bonus)} = ${total} / ZZ ${sc.dc} → tutmadı. ` +
            `Kütüphane & Arşiv: haftalık yeniden atış hakkı kullanıldı.`,
        });
        r = rollD20(this.dice, 'normal');
        total = r.natural + bonus;
      }
      this.skill = total >= sc.dc ? 'basari' : 'basarisiz';
      if (this.skill === 'basarisiz') this.#enemyFirstAttackAdv = true;
      const flavor = this.skill === 'basari' ? sc.basari : sc.basarisiz;
      this.#log({
        olay: 'yetenek_zari', tur: 0, kim: 'A', stat: sc.stat, zar: r.rolls, bonus, toplam: total, dc: sc.dc,
        sonuc: this.skill,
        msg: `Yetenek zarı (${STAT_NAME[sc.stat]}): d20 [${r.natural}] ${sign(bonus)} = ${total} / ZZ ${sc.dc} → ` +
          `${this.skill === 'basari' ? 'BAŞARI: 1. turda Avantajlı saldırırsın.' : 'BAŞARISIZ: düşmanın ilk saldırısı Avantajlı.'}` +
          (flavor ? ` ${flavor}` : ''),
      });
    }
    this.#rollInitiative();
  }

  #rollInitiative(): void {
    const { A, D } = this;
    const ra = this.dice.die(20);
    const rd = this.dice.die(20);
    const ta = ra + mod(A, 'dex') + A.initBonus + modSum(A, 'init');
    const td = rd + mod(D, 'dex') + D.initBonus + modSum(D, 'init');
    let first: Side;
    let tie: string | undefined;
    if (ta !== td) first = ta > td ? 'A' : 'D';
    else if (A.stats.dex !== D.stats.dex) {
      first = A.stats.dex > D.stats.dex ? 'A' : 'D';
      tie = 'dex';
    } else {
      first = this.dice.die(2) === 1 ? 'A' : 'D';
      tie = 'yazi_tura';
    }
    this.order = first === 'A' ? ['A', 'D'] : ['D', 'A'];
    this.#log({
      olay: 'inisiyatif', tur: this.turn, A: { zar: ra, toplam: ta }, D: { zar: rd, toplam: td }, ilk: first, esitlik: tie,
      msg: `İnisiyatif: ${A.name} d20 [${ra}] = ${ta}, ${D.name} d20 [${rd}] = ${td}` +
        `${tie === 'dex' ? ' (eşitlik: yüksek DEX)' : tie ? ' (eşitlik: kura)' : ''} → önce ${this.#f(first).name}.`,
    });
  }

  // ------------------------------------------------------------------ tur
  /** Canlı modda yapılacak eylem şu an geçerli mi? Geçersizse nedenini döndürür. */
  validateAction(action: Action): string | null {
    const next = this.turn + 1;
    return this.#whyNot(this.A, action, next);
  }

  /**
   * Bir tur oynar: inisiyatif sırasıyla iki taraf birer kez davranır. `aAction` verilirse A
   * tarafı (canlı mod) onu yapar, verilmezse Taktik Planı seçer. Bu turda eklenen günlük
   * satırlarını döndürür.
   */
  playRound(aAction?: Action): LogEntry[] {
    if (this.result) throw new Error('savaş bitti');
    const from = this.log.length;
    this.turn++;
    if (this.#needInitiative) {
      this.#needInitiative = false;
      this.#rollInitiative();
    }
    const pct = mistPercent(this.turn, this.rules);
    this.#log({
      olay: 'tur', tur: this.turn, sis: pct > 100 ? pct / 100 : undefined,
      msg: pct > 100 ? `— ${this.turn}. tur · Kanlı Sis: hasar ×${(pct / 100).toFixed(1)} —` : `— ${this.turn}. tur —`,
    });
    if (this.turn === this.rules.bloody_mist_turn) {
      this.#log({
        olay: 'kanli_sis', tur: this.turn, yuzde: this.rules.bloody_mist_pct,
        msg: `Kanlı Sis çöktü: bu turdan itibaren her tur verilen hasar %${this.rules.bloody_mist_pct} daha artar.`,
      });
    }
    const wave = this.wave;
    for (const side of [...this.order]) {
      if (this.result || this.wave !== wave) break;
      this.#takeTurn(side, side === 'A' ? aAction : undefined);
    }
    if (!this.result && this.turn >= this.rules.turn_cap) this.#finish('beraberlik');
    return this.log.slice(from);
  }

  /** Savaşı Taktik Planı ile sonuna kadar oynar. */
  runToEnd(): void {
    while (!this.result) this.playRound();
  }

  #takeTurn(side: Side, provided?: Action): void {
    const me = this.#f(side);
    const foe = this.#f(other(side));
    this.#actor = side;
    try {
      // 1 · Tur başı durum hasarı (zehir, kanama, yanma)
      for (const [st, s] of [...me.statuses]) {
        const type = DOT[st];
        if (!type || !s.dice) continue;
        const r = rollDice(this.dice, s.dice);
        const d = this.#dealDamage(foe, me, r.total, type);
        this.#log({
          olay: 'durum_hasari', tur: this.turn, kim: side, durum: st, zar: r.rolls, hasar: d.final, can: me.hp,
          msg: `${me.name} ${STATUS_NAME[st]} etkisinde: ${s.dice} [${r.rolls.join('+')}] = ${d.final} ${type} hasar` +
            `${d.note}. Can ${me.hp}/${me.maxHp}.`,
        });
        if (this.#settle()) return;
      }
      // 2 · Eylem
      if (me.statuses.has('sersem')) {
        this.#log({ olay: 'sersem', tur: this.turn, kim: side, msg: `${me.name} sersemlemiş; bu tur hiçbir şey yapamaz.` });
      } else {
        const action = this.#choose(me, foe, provided);
        this.#execute(me, foe, action);
        if (this.#settle()) return;
      }
    } finally {
      // 3 · Tur sonu: sahibinin süreleri azalır (savaş bittiyse ya da yeni dalga geldiyse değil)
      if (!this.result && this.#f(side) === me) this.#tickDown(me);
      this.#actor = null;
    }
  }

  #choose(me: Fighter, foe: Fighter, provided?: Action): Action {
    if (me.kind === 'dusman') return { k: 'temel_saldiri' };
    if (provided) {
      const why = this.#whyNot(me, provided, this.turn);
      if (!why) return provided;
      this.#log({
        olay: 'eylem_gecersiz', tur: this.turn, kim: me.side, eylem: provided, neden: why,
        msg: `${me.name} istediği eylemi yapamıyor (${why}); temel saldırıya geçer.`,
      });
      return { k: 'temel_saldiri' };
    }
    const pick = pickGambit(me.gambit, {
      turn: this.turn, self: me, foe,
      canDo: (a) => this.#whyNot(me, a, this.turn) === null,
      hasPotion: () => me.belt.some((b) => this.#whyNot(me, { k: 'iksir', v: b.pos }, this.turn) === null),
    });
    if (pick.row !== null) {
      this.#log({
        olay: 'taktik', tur: this.turn, kim: me.side, satir: pick.row,
        msg: `Taktik Planı ${pick.row}. satır: ${describeRule(me.gambit[pick.row - 1], this.names)}.`,
      });
    }
    return pick.action;
  }

  #whyNot(me: Fighter, a: Action, turn: number): string | null {
    if (a.k === 'temel_saldiri') return null;
    if (a.k === 'yetenek') {
      const ab = typeof a.v === 'string' ? me.abilities.get(a.v) : undefined;
      if (!ab) return 'yetenek yok';
      if (me.statuses.has('susturma')) return 'susturuldu';
      if (turn < ab.readyAt) return `bekleme süresi (${ab.readyAt}. turda hazır)`;
      if (ab.effect.kind === 'heal' && me.statuses.has('lanet')) return 'lanetli: iyileşemez';
      return null;
    }
    if (a.k === 'iksir') {
      const b = me.belt.find((x) => x.pos === Number(a.v));
      if (!b) return 'kemerde iksir yok';
      const led = this.potions[me.side];
      if (led.drunk >= this.rules.potions_per_battle) return `savaş başına en çok ${this.rules.potions_per_battle} iksir`;
      if (b.qty - (led.charged.get(b.id) ?? 0) <= 0) return 'iksir tükendi';
      if (!b.effect || !['heal', 'buff', 'cleanse'].includes(b.effect.kind)) return 'iksir etkisi tanımsız';
      if (b.effect.kind === 'heal' && me.statuses.has('lanet')) return 'lanetli: iyileşemez';
      return null;
    }
    return 'bilinmeyen eylem';
  }

  #execute(me: Fighter, foe: Fighter, a: Action): void {
    if (me.kind === 'dusman') return this.#enemyAttack(me, foe);
    if (a.k === 'yetenek') return this.#useAbility(me, foe, me.abilities.get(String(a.v))!);
    if (a.k === 'iksir') return this.#drinkPotion(me, Number(a.v));
    this.#weaponAttack(me, foe, false);
  }

  // ------------------------------------------------------------------ saldırılar
  #weaponAttack(me: Fighter, foe: Fighter, riposte: boolean): void {
    const w = me.weapon;
    this.#attack(me, foe, {
      eylem: riposte ? 'kontra' : 'temel_saldiri', label: riposte ? `Kontra (${this.#n(w.name)})` : this.#n(w.name),
      hitMod: me.prof + mod(me, w.stat) + me.hitBonus, dice: w.dice, dmgFlat: mod(me, w.stat), type: w.type,
      ignoreAc: 0, adv: false, isAbility: false, isRiposte: riposte, withExtraDice: true,
    });
  }

  #enemyAttack(me: Fighter, foe: Fighter): void {
    if (me.attacks.length === 0) return;
    const silenced = me.statuses.has('susturma');
    let pool = silenced ? me.attacks.filter((a) => !a.apply || a.apply.length === 0) : me.attacks;
    const suppressApply = silenced && pool.length === 0;
    if (pool.length === 0) pool = me.attacks;
    let atk = pool[0];
    if (pool.length > 1) {
      const total = pool.reduce((s, a) => s + Math.max(1, a.weight ?? 1), 0);
      let r = this.dice.die(total);
      for (const a of pool) {
        r -= Math.max(1, a.weight ?? 1);
        if (r <= 0) { atk = a; break; }
      }
    }
    this.#attack(me, foe, {
      eylem: atk.name, label: atk.name, hitMod: atk.hit, dice: atk.dice, dmgFlat: atk.bonus ?? 0,
      type: atk.type ?? 'fiziksel', ignoreAc: 0, adv: false,
      onHit: suppressApply ? [] : atk.apply, isAbility: false, isRiposte: false, withExtraDice: false,
    });
  }

  #attack(me: Fighter, foe: Fighter, s: AttackSpec): void {
    const first = this.turn === 1;
    const why: string[] = [];
    let adv = s.adv;
    if (s.adv) why.push('yetenek');
    if (s.advIf?.some((st) => foe.statuses.has(st))) { adv = true; why.push('hedefin durumu'); }
    let ignore = s.ignoreAc + me.pierce;
    if (first && !s.isRiposte && me.legend.has('ilk_tur_avantaj')) { adv = true; why.push('Pusu Ustası'); }
    if (first && !s.isRiposte && me.side === 'A' && this.skill === 'basari') { adv = true; why.push('yetenek zarı'); }
    if (first && !s.isRiposte && me.passive === 'ilk_kursun') {
      adv = true;
      ignore += ILK_KURSUN_IGNORE_AC;
      why.push('İlk Kurşun');
    }
    if (me.kind === 'dusman' && this.#enemyFirstAttackAdv) {
      this.#enemyFirstAttackAdv = false;
      adv = true;
      why.push('başarısız yetenek zarı');
    }
    const dis = hasDisadvantageMod(me);
    const edge = edgeOf(adv, dis);
    const r = rollD20(this.dice, edge);
    const marked = foe.statuses.has('isaretli') ? 2 : 0;
    const bonus = s.hitMod + modSum(me, 'hit') + marked;
    const total = r.natural + bonus;
    const ac = currentAc(foe) - ignore;
    const critMin = me.legend.has('kritik_19') ? 19 : 20;
    const out = hitOutcome(r.natural, total, ac, critMin);
    const entry: LogEntry = {
      olay: s.isRiposte ? 'kontra' : 'saldiri', tur: this.turn, kim: me.side, hedef: foe.side, eylem: s.eylem,
      zar: r.rolls, secilen: r.natural, kenar: edge, kenar_neden: why.length ? why : undefined, bonus, toplam: total,
      ac, sonuc: out, msg: '',
    };
    const head = `${s.isRiposte ? 'KONTRA! ' : ''}${me.name} → ${foe.name} · ${s.label}${EDGE_NAME[edge]}: ` +
      `d20 [${r.rolls.join(', ')}] ${sign(bonus)} = ${total} / AC ${ac}`;

    if (out === 'iska' || out === 'kesin_iska') {
      entry.msg = `${head} → ${out === 'kesin_iska' ? 'SAF 1, KESİN ISKA' : 'ISKA'}.`;
      this.#log(entry);
      // Kontra (Haydut): ıskalanan saldırıya bedava karşı darbe.
      if (!s.isRiposte && foe.passive === 'kontra' && foe.hp > 0 && me.hp > 0 && !foe.statuses.has('sersem')) {
        this.#weaponAttack(foe, me, true);
      }
      return;
    }

    // İsabet: hasar zarı çarpanları
    const crit = out === 'kritik';
    let sets = 1;
    const notes: string[] = [];
    if (!s.isRiposte && me.legend.has('ilk_darbe_cift') && !me.firstHitDone) { sets *= 2; notes.push('İlk Kan ×2'); }
    const kb = s.isAbility ? this.#takeDmgMult(me) : 1;
    if (kb > 1) { sets *= kb; notes.push(`Kan Bedeli ×${kb}`); }
    if (!s.isRiposte) me.firstHitDone = true;
    const base = rollDice(this.dice, s.dice, sets);
    let diceDmg = base.total;
    let critRolls: number[] = [];
    if (crit) {
      const extra = rollDice(this.dice, s.dice, sets);
      critRolls = extra.rolls;
      if (foe.passive === 'demir_irade') {
        diceDmg += Math.floor(extra.total / 2);
        notes.push('Demir İrade: kritik ek zarı yarıya indi');
      } else diceDmg += extra.total;
    }
    const flat = s.dmgFlat + modSum(me, 'dmg');
    const main = Math.max(1, diceDmg + flat);
    const parts: { type: DamageType; amount: number; label: string }[] = [
      { type: s.type, amount: main, label: `${s.dice}${sets > 1 ? `×${sets}` : ''}${crit ? ' ×2 (kritik)' : ''} [${[...base.rolls, ...critRolls].join('+')}] ${sign(flat)}` },
    ];
    if (s.withExtraDice) {
      for (const x of me.extraDice) {
        const rr = rollDice(this.dice, x.dice, crit ? 2 : 1);
        parts.push({ type: x.type, amount: rr.total, label: `${x.dice}${crit ? '×2' : ''} [${rr.rolls.join('+')}]` });
      }
    }
    let dealt = 0;
    const dmgLog: unknown[] = [];
    const pieces: string[] = [];
    for (const p of parts) {
      const d = this.#dealDamage(me, foe, p.amount, p.type);
      dealt += d.final;
      dmgLog.push({ tur: p.type, ham: p.amount, net: d.final, carpan: d.tags.length ? d.tags : undefined });
      pieces.push(`${p.label} = ${d.final} ${p.type}${d.note}`);
    }
    entry.kritik = crit || undefined;
    entry.hasar = dmgLog;
    entry.toplam_hasar = dealt;
    entry.notlar = notes.length ? notes : undefined;
    entry.can = foe.hp;
    entry.msg = `${head} → ${crit ? 'KRİTİK İSABET' : 'İSABET'}. Hasar: ${pieces.join(' + ')}` +
      `${notes.length ? ` (${notes.join('; ')})` : ''}. ${foe.name} ${foe.hp}/${foe.maxHp}.`;
    this.#log(entry);

    if (s.lifestealPct && dealt > 0) this.#heal(me, Math.floor((dealt * s.lifestealPct) / 100), 'can çalma');
    if (foe.hp > 0) for (const st of s.onHit ?? []) this.#applyStatus(me, foe, st, st.dc ?? s.onHitDc);
  }

  // ------------------------------------------------------------------ yetenekler
  #useAbility(me: Fighter, foe: Fighter, ab: AbilityState): void {
    const e: AbilityEffect = ab.effect;
    ab.readyAt = this.turn + ab.cooldown;
    const name = this.#n(ab.id);
    switch (e.kind) {
      case 'attack': {
        const stat = e.stat ?? me.weapon.stat;
        this.#attack(me, foe, {
          eylem: ab.id, label: name, hitMod: me.prof + mod(me, stat) + me.hitBonus + (e.hit_bonus ?? 0),
          dice: e.dice ?? me.weapon.dice, dmgFlat: mod(me, stat) + (e.flat ?? 0), type: e.type ?? 'fiziksel',
          ignoreAc: e.ignore_ac ?? 0, adv: e.adv === true, advIf: e.adv_if, lifestealPct: e.lifesteal_pct,
          onHit: e.on_hit, onHitDc: saveDc(me.prof, mod(me, stat)), isAbility: true, isRiposte: false, withExtraDice: true,
        });
        break;
      }
      case 'save': {
        const stat = e.stat ?? 'int';
        const dc = saveDc(me.prof, mod(me, stat));
        const fail = e.on_fail ?? [];
        const penalty = me.passive === 'bulasici_karisim' && fail.some((x) => x.status === 'zehir' || x.status === 'kanama') ? 2 : 0;
        this.#log({ olay: 'yetenek', tur: this.turn, kim: me.side, hedef: foe.side, eylem: ab.id, msg: `${me.name}: ${name}.` });
        const saved = this.#savingThrow(foe, e.save ?? 'con', dc, name, penalty);
        if (e.dice) {
          const kb = this.#takeDmgMult(me);
          const r = rollDice(this.dice, e.dice, kb);
          const raw = saved ? (e.half ? Math.floor(r.total / 2) : 0) : r.total;
          if (raw > 0) {
            const d = this.#dealDamage(me, foe, raw, e.type ?? 'fiziksel');
            this.#log({
              olay: 'hasar', tur: this.turn, kim: me.side, hedef: foe.side, eylem: ab.id, zar: r.rolls,
              hasar: d.final, yari: saved || undefined, can: foe.hp,
              msg: `${name}: ${e.dice}${kb > 1 ? `×${kb} (Kan Bedeli)` : ''} [${r.rolls.join('+')}]` +
                `${saved ? ' ÷2 (kurtardı)' : ''} = ${d.final} ${e.type ?? 'fiziksel'}${d.note}. ${foe.name} ${foe.hp}/${foe.maxHp}.`,
            });
          } else if (saved) {
            this.#log({ olay: 'hasar', tur: this.turn, kim: me.side, hedef: foe.side, eylem: ab.id, hasar: 0, msg: `${name}: ${foe.name} etkiden tamamen kurtuldu.` });
          }
        }
        if (!saved && foe.hp > 0) for (const st of fail) this.#applyStatus(me, foe, st, dc);
        break;
      }
      case 'heal': {
        const r = e.dice ? rollDice(this.dice, e.dice) : { rolls: [], total: 0 };
        const amount = r.total + (e.stat ? mod(me, e.stat) : 0) + (e.flat ?? 0);
        this.#log({ olay: 'yetenek', tur: this.turn, kim: me.side, eylem: ab.id, zar: r.rolls, msg: `${me.name}: ${name}.` });
        this.#heal(me, Math.max(0, amount), name);
        break;
      }
      case 'buff': {
        this.#log({ olay: 'yetenek', tur: this.turn, kim: me.side, eylem: ab.id, msg: `${me.name}: ${name}.` });
        if (e.mods && Object.keys(e.mods).length > 0) this.#addMods(me, ab.id, e.mods, e.turns ?? 1);
        break;
      }
      case 'debuff': {
        this.#log({ olay: 'yetenek', tur: this.turn, kim: me.side, hedef: foe.side, eylem: ab.id, msg: `${me.name}: ${name}.` });
        let resisted = false;
        if (e.save) resisted = this.#savingThrow(foe, e.save, saveDc(me.prof, mod(me, e.stat ?? 'cha')), name, 0);
        if (!resisted && e.mods) this.#addMods(foe, ab.id, e.mods, e.turns ?? 1);
        break;
      }
    }
    if (e.self) this.#applySelf(me, e.self, e.turns ?? 1, ab.id);
  }

  #applySelf(me: Fighter, s: SelfEffect, turns: number, source: string): void {
    if (s.cost_pct && s.cost_pct > 0) {
      const cost = Math.max(1, Math.floor((me.maxHp * s.cost_pct) / 100));
      const before = me.hp;
      me.hp = Math.max(1, me.hp - cost); // Kan Bedeli ölümcül olamaz
      this.#log({
        olay: 'kan_bedeli', tur: this.turn, kim: me.side, bedel: before - me.hp, can: me.hp,
        msg: `${me.name} canının %${s.cost_pct}'ini feda eder: −${before - me.hp} can (${me.hp}/${me.maxHp}).`,
      });
    }
    if (s.next_dmg_mult && s.next_dmg_mult > 1) {
      me.nextDmgMult = { mult: s.next_dmg_mult, turns, fresh: true };
      this.#log({
        olay: 'guclendirme', tur: this.turn, kim: me.side, kaynak: source, carpan: s.next_dmg_mult, sure: turns,
        msg: `${me.name}: sonraki ayinin hasar zarı ×${s.next_dmg_mult} (${turns} tur içinde).`,
      });
    }
    if (s.heal) {
      const r = s.heal.dice ? rollDice(this.dice, s.heal.dice) : { rolls: [], total: 0 };
      this.#heal(me, Math.max(0, r.total + (s.heal.stat ? mod(me, s.heal.stat) : 0) + (s.heal.flat ?? 0)), this.#n(source));
    }
  }

  #takeDmgMult(me: Fighter): number {
    if (!me.nextDmgMult) return 1;
    const m = me.nextDmgMult.mult;
    me.nextDmgMult = null;
    return m;
  }

  // ------------------------------------------------------------------ iksir
  #drinkPotion(me: Fighter, pos: number): void {
    const b = me.belt.find((x) => x.pos === pos)!;
    const led = this.potions[me.side];
    led.drunk++;
    let free = false;
    if (me.legend.has('ilk_iksir_bedava') && !led.freeUsed) {
      led.freeUsed = true;
      free = true;
    } else led.charged.set(b.id, (led.charged.get(b.id) ?? 0) + 1);
    const name = this.#n(b.id);
    this.#log({
      olay: 'iksir', tur: this.turn, kim: me.side, eylem: b.id, kemer: pos, bedava: free || undefined,
      msg: `${me.name} ${name} içer${free ? ' (Bitmeyen Şişe: harcanmadı)' : ''}. (${led.drunk}/${this.rules.potions_per_battle})`,
    });
    const e: PotionEffect = b.effect;
    if (e.kind === 'heal') {
      const r = e.dice ? rollDice(this.dice, e.dice) : { rolls: [], total: 0 };
      const amount = Math.floor(((r.total + (e.flat ?? 0)) * (100 + me.potionPct)) / 100);
      this.#heal(me, amount, name);
    } else if (e.kind === 'buff' && e.mods) {
      this.#addMods(me, b.id, e.mods, e.turns ?? 1);
    } else if (e.kind === 'cleanse') {
      const gone = (e.statuses ?? []).filter((s) => me.statuses.delete(s));
      this.#log({
        olay: 'arinma', tur: this.turn, kim: me.side, durumlar: gone,
        msg: gone.length ? `${me.name} arındı: ${gone.map((s) => STATUS_NAME[s]).join(', ')} geçti.` : `${me.name} üzerinde arındırılacak durum yok.`,
      });
    }
  }

  // ------------------------------------------------------------------ yardımcı kurallar
  /** Kurtarma zarı: 1d20 + savunma stat mod ≥ ZZ. Kurtardıysa true. */
  #savingThrow(t: Fighter, stat: Stat, dc: number, source: string, penalty: number): boolean {
    const adv = t.passive === 'muhurlu_zihin' && stat === 'wis'; // Mühürlü Zihin
    const edge = edgeOf(adv, false);
    const r = rollD20(this.dice, edge);
    const lanet = t.statuses.has('lanet') ? 1 : 0;
    const bonus = mod(t, stat) + t.saveBonus + modSum(t, 'save') + (t.traits.save?.[stat] ?? 0) - lanet - penalty;
    const total = r.natural + bonus;
    const ok = total >= dc;
    const notes: string[] = [];
    if (adv) notes.push('Mühürlü Zihin');
    if (lanet) notes.push('Lanet −1');
    if (penalty) notes.push(`Bulaşıcı Karışım −${penalty}`);
    this.#log({
      olay: 'kurtarma', tur: this.turn, kim: t.side, stat, kaynak: source, zar: r.rolls, kenar: edge, bonus, toplam: total, dc,
      sonuc: ok ? 'basari' : 'basarisiz', notlar: notes.length ? notes : undefined,
      msg: `${t.name} ${STAT_NAME[stat]} kurtarma zarı${EDGE_NAME[edge]} (${source}): d20 [${r.rolls.join(', ')}] ${sign(bonus)} = ${total} / ZZ ${dc}` +
        `${notes.length ? ` (${notes.join('; ')})` : ''} → ${ok ? 'KURTARDI' : 'KURTARAMADI'}.`,
    });
    return ok;
  }

  #applyStatus(src: Fighter, t: Fighter, e: StatusEntry, dc: number | undefined): void {
    const name = STATUS_NAME[e.status] ?? e.status;
    if (t.traits.immune?.includes(e.status)) {
      this.#log({ olay: 'durum', tur: this.turn, kim: t.side, durum: e.status, sonuc: 'bagisik', msg: `${t.name} ${name} durumuna bağışık.` });
      return;
    }
    if (e.save) {
      const penalty = src.passive === 'bulasici_karisim' && (e.status === 'zehir' || e.status === 'kanama') ? 2 : 0;
      if (this.#savingThrow(t, e.save, dc ?? 10, name, penalty)) {
        this.#log({ olay: 'durum', tur: this.turn, kim: t.side, durum: e.status, sonuc: 'kurtardi', msg: `${t.name} ${name} durumundan kurtuldu.` });
        return;
      }
    }
    const prev = t.statuses.get(e.status);
    t.statuses.set(e.status, {
      turns: Math.max(prev?.turns ?? 0, e.turns),
      dice: e.dice ?? prev?.dice,
      fresh: this.#actor === t.side,
    });
    this.#log({
      olay: 'durum', tur: this.turn, kim: t.side, durum: e.status, sure: e.turns, zar: e.dice, sonuc: 'uygulandi',
      msg: `${t.name}: ${name} (${e.turns} tur${e.dice ? `, tur başı ${e.dice}` : ''}).`,
    });
  }

  #addMods(t: Fighter, source: string, mods: Mods, turns: number): void {
    t.mods = t.mods.filter((m) => m.source !== source); // aynı kaynak yenilenir, yığılmaz
    t.mods.push({ source, mods: { ...mods }, turns, fresh: this.#actor === t.side });
    const txt = Object.entries(mods).map(([k, v]) => (k === 'disadvantage' ? 'saldırıları Dezavantajlı' : `${k.toUpperCase()} ${sign(Number(v))}`)).join(', ');
    this.#log({
      olay: t.side === this.#actor ? 'guclendirme' : 'zayiflatma', tur: this.turn, kim: t.side, kaynak: source, mods, sure: turns,
      msg: `${t.name}: ${txt} (${turns} tur).`,
    });
  }

  #heal(f: Fighter, amount: number, source: string): void {
    if (f.statuses.has('lanet')) {
      this.#log({ olay: 'iyilesme', tur: this.turn, kim: f.side, miktar: 0, engel: 'lanet', msg: `${f.name} lanetli: ${source} iyileştirmez.` });
      return;
    }
    const before = f.hp;
    f.hp = Math.min(f.maxHp, f.hp + amount);
    this.#log({
      olay: 'iyilesme', tur: this.turn, kim: f.side, miktar: f.hp - before, can: f.hp,
      msg: `${f.name} ${f.hp - before} can kazanır (${source}). Can ${f.hp}/${f.maxHp}.`,
    });
  }

  /** Hasar uygular: bağışıklık/direnç/zayıflık → Kanlı Sis → can (Ölümden Dönüş). */
  #dealDamage(src: Fighter, t: Fighter, amount: number, type: DamageType): { final: number; note: string; tags: string[] } {
    let x = Math.max(0, Math.floor(amount));
    const tags: string[] = [];
    if (t.traits.immune?.includes(type)) { x = 0; tags.push('bagisik'); }
    else if (t.traits.resist?.includes(type)) { x = Math.floor(x / 2); tags.push('direnc'); }
    else if (t.traits.weak?.includes(type)) { x *= 2; tags.push('zayiflik'); }
    const pct = mistPercent(this.turn, this.rules);
    if (pct > 100 && x > 0) {
      if (t.legend.has('sis_bagisik')) tags.push('sis_bagisik');
      else { x = applyPercent(x, pct); tags.push(`sis×${(pct / 100).toFixed(1)}`); }
    }
    if (x > 0 && t.hp > 0) {
      const before = t.hp;
      t.hp -= x;
      if (t.hp <= 0 && t.legend.has('olumden_don') && !t.deathSaveUsed) {
        t.deathSaveUsed = true;
        t.hp = 1;
        this.#log({ olay: 'olumden_don', tur: this.turn, kim: t.side, msg: `${t.name} ölümcül darbeye rağmen 1 canla ayakta kalır (Ölümden Dönüş)!` });
      }
      if (t.hp <= 0) {
        t.hp = 0;
        this.#deathOrder.push(t.side);
      }
      this.damage[src.side] += before - t.hp;
    }
    const NOTE: Record<string, string> = { bagisik: ' (bağışık)', direnc: ' (direnç ÷2)', zayiflik: ' (zayıflık ×2)', sis_bagisik: ' (Sisin Evladı: sis yok)' };
    const note = tags.map((g) => NOTE[g] ?? ` (Kanlı Sis ${g.slice(3)})`).join('');
    return { final: x, note, tags };
  }

  #tickDown(f: Fighter): void {
    for (const [id, s] of [...f.statuses]) {
      if (s.fresh) { s.fresh = false; continue; }
      if (--s.turns <= 0) {
        f.statuses.delete(id);
        this.#log({ olay: 'durum_bitti', tur: this.turn, kim: f.side, durum: id, msg: `${f.name}: ${STATUS_NAME[id]} geçti.` });
      }
    }
    f.mods = f.mods.filter((m) => {
      if (m.fresh) { m.fresh = false; return true; }
      return --m.turns > 0;
    });
    if (f.nextDmgMult) {
      if (f.nextDmgMult.fresh) f.nextDmgMult.fresh = false;
      else if (--f.nextDmgMult.turns <= 0) f.nextDmgMult = null;
    }
  }

  /** Ölüm kontrolü. Savaş bittiyse ya da yeni dalga geldiyse true (tur kesilir). */
  #settle(): boolean {
    const deadA = this.A.hp <= 0;
    const deadD = this.D.hp <= 0;
    if (!deadA && !deadD) return false;
    if (deadA && (!deadD || this.#deathOrder.indexOf('A') < this.#deathOrder.indexOf('D'))) {
      this.#log({ olay: 'dustu', tur: this.turn, kim: 'A', msg: `${this.A.name} yere düştü.` });
      this.#finish('yenilgi');
      return true;
    }
    this.#log({ olay: 'dustu', tur: this.turn, kim: 'D', msg: `${this.D.name} yere düştü.` });
    if (this.wave + 1 < this.waves.length) {
      this.wave++;
      this.D = fighterFromEnemy(this.waves[this.wave], 'D');
      this.#deathOrder = [];
      this.#needInitiative = true;
      this.#log({
        olay: 'dalga', tur: this.turn, dalga: this.wave + 1, toplam: this.waves.length, D: { ad: this.D.name, can: this.D.hp, ac: this.D.baseAc },
        msg: `Dalga ${this.wave + 1}/${this.waves.length}: ${this.D.name} (Sv.${this.D.level}, ${this.D.hp} can, AC ${this.D.baseAc}) belirir.`,
      });
      return true;
    }
    this.#finish('zafer');
    return true;
  }

  #finish(r: BattleResult): void {
    this.result = r;
    const TXT: Record<BattleResult, string> = { zafer: 'ZAFER', yenilgi: 'YENİLGİ', beraberlik: 'BERABERLİK (tur sınırı)' };
    this.#log({
      olay: 'bitis', tur: this.turn, sonuc: r, turlar: this.turn, hasar: { ...this.damage },
      can: { A: this.A.hp, D: this.D.hp },
      msg: `${TXT[r]} · ${this.turn} tur · ${this.A.name} ${this.damage.A} hasar verdi, ${this.damage.D} hasar aldı.`,
    });
  }

  // ------------------------------------------------------------------ dış görünüm
  /** svc_battle_commit p_potions: harcanan (bedava olmayan) iksirler. */
  potionsUsed(): { id: string; qty: number }[] {
    return [...this.potions.A.charged].map(([id, qty]) => ({ id, qty }));
  }

  /** İstemciye gösterilebilecek durum (tohum ve zar kaynağı içermez). */
  view(): Record<string, unknown> {
    const fv = (f: Fighter) => ({
      ad: f.name, tip: f.kind, sinif: f.cls ?? undefined, seviye: f.level, can: f.hp, max_can: f.maxHp, ac: currentAc(f),
      durumlar: [...f.statuses].map(([id, s]) => ({ id, tur: s.turns })),
      etkiler: f.mods.map((m) => ({ kaynak: m.source, mods: m.mods, tur: m.turns })),
      sonraki_hasar_carpani: f.nextDmgMult?.mult,
      yetenekler: [...f.abilities.values()].map((a) => ({ id: a.id, hazir_tur: a.readyAt, hazir: this.turn + 1 >= a.readyAt })),
      kemer: f.belt.map((b) => ({ pos: b.pos, id: b.id, kalan: b.qty - (this.potions[f.side].charged.get(b.id) ?? 0) })),
    });
    return {
      tur: this.turn, bitti: this.finished, sonuc: this.result ?? undefined, sira: this.order,
      dalga: this.waves.length > 1 ? { no: this.wave + 1, toplam: this.waves.length } : undefined,
      iksir: { icilen: this.potions.A.drunk, sinir: this.rules.potions_per_battle },
      kanli_sis: mistPercent(this.turn + 1, this.rules) > 100 ? mistPercent(this.turn + 1, this.rules) / 100 : undefined,
      A: fv(this.A), D: fv(this.D),
    };
  }

  #f(s: Side): Fighter {
    return s === 'A' ? this.A : this.D;
  }

  #n(id: string): string {
    return this.names[id] ?? id;
  }

  #log(e: LogEntry): void {
    this.log.push(compact(e));
  }
}

/** İlk Kurşun: 1. turdaki atış hedef AC'sinin bu kadarını yok sayar. */
export const ILK_KURSUN_IGNORE_AC = 2;

/** Günlük satırı JSON'a birebir dönüşsün diye tanımsız alanları (iç içe) atar. */
function compact<T>(v: T): T {
  if (Array.isArray(v)) return v.map(compact) as T;
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) if (x !== undefined) out[k] = compact(x);
    return out as T;
  }
  return v;
}

function other(s: Side): Side {
  return s === 'A' ? 'D' : 'A';
}

function sign(n: number): string {
  return n >= 0 ? `+${n}` : `−${-n}`;
}
