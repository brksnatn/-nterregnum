// Deterministik zar kaynağı. Motor her zarı yalnızca `die(n)` ile atar; aynı tohum ve aynı
// eylem dizisi her zaman aynı savaşı üretir (savaş bitince tohum battles.seed'de açıklanır
// ve savaş aynı motor sürümüyle yeniden oynatılabilir).

/** Zar kaynağı: 1..n arasında eşit dağılımlı tamsayı. */
export interface DiceSource {
  die(n: number): number;
}

const MASK64 = (1n << 64n) - 1n;

/** SplitMix64 → xoshiro128** (32 bit işlemler, tohum: PostgreSQL bigint). */
export class SeededRng implements DiceSource {
  #s: Uint32Array;

  constructor(seed: bigint) {
    let x = BigInt.asUintN(64, seed);
    const next64 = (): bigint => {
      x = (x + 0x9e3779b97f4a7c15n) & MASK64;
      let z = x;
      z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK64;
      z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK64;
      return z ^ (z >> 31n);
    };
    const a = next64();
    const b = next64();
    this.#s = new Uint32Array([
      Number(a & 0xffffffffn), Number(a >> 32n), Number(b & 0xffffffffn), Number(b >> 32n),
    ]);
    if (this.#s.every((v) => v === 0)) this.#s[0] = 1;
  }

  nextU32(): number {
    const s = this.#s;
    const r = Math.imul(rotl(Math.imul(s[1], 5), 7), 9) >>> 0;
    const t = (s[1] << 9) >>> 0;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = rotl(s[3], 11);
    return r;
  }

  die(n: number): number {
    if (!Number.isInteger(n) || n < 1) throw new Error(`geçersiz zar: d${n}`);
    // Reddetmeli örnekleme: modulo sapması yok.
    const limit = 0x100000000 - (0x100000000 % n);
    for (;;) {
      const v = this.nextU32();
      if (v < limit) return (v % n) + 1;
    }
  }
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

/**
 * Test zar kaynağı: sıradaki zarı kuyruktan verir. Zar büyüklüğü beklenenden farklıysa ya da
 * kuyruk biterse hata atar; böylece testler motorun zar sırasını da doğrular.
 * Girdi: [20, 14] gibi sayılar (yalnızca değer) ya da "d20:14" gibi metinler (boyut denetimli).
 */
export class ScriptedDice implements DiceSource {
  #queue: { n: number | null; v: number }[];
  rolled: { n: number; v: number }[] = [];

  constructor(script: (number | string)[]) {
    this.#queue = script.map((s) => {
      if (typeof s === 'number') return { n: null, v: s };
      const m = /^d(\d+):(\d+)$/.exec(s);
      if (!m) throw new Error(`geçersiz senaryo zarı: ${s}`);
      return { n: Number(m[1]), v: Number(m[2]) };
    });
  }

  die(n: number): number {
    const next = this.#queue.shift();
    if (!next) throw new Error(`senaryo zarı bitti (istenen d${n}, atılan ${this.rolled.length})`);
    if (next.n !== null && next.n !== n) {
      throw new Error(`senaryo zarı uyuşmadı: d${next.n} beklendi, d${n} istendi (sıra ${this.rolled.length + 1})`);
    }
    if (next.v < 1 || next.v > n) throw new Error(`d${n} için geçersiz değer ${next.v}`);
    this.rolled.push({ n, v: next.v });
    return next.v;
  }

  get remaining(): number {
    return this.#queue.length;
  }
}
