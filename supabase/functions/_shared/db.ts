// Edge Function → Supabase (PostgREST + Auth) erişimi. Bağımlılıksız: yalnızca fetch.
// Gizli anahtar yalnızca sunucuda okunur ve `apikey` başlığında gönderilir.

export class GameError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** SQL'in `IG_KOD: mesaj` hatasını HTTP durumuna çevirir. */
export function gameErrorFrom(message: string): GameError | null {
  const m = /^(IG_[A-Z_]+):\s*(.*)$/s.exec(message ?? '');
  if (!m) return null;
  const status = m[1] === 'IG_CONFLICT' ? 409 : m[1] === 'IG_NO_CHARACTER' ? 404 : 400;
  return new GameError(m[1], m[2], status);
}

/** Servis katmanının veritabanından beklediği tek şey: game.svc_* RPC'leri ve katalog adları. */
export interface GameDb {
  rpc(fn: string, args: Record<string, unknown>): Promise<unknown>;
  catalogNames(): Promise<Record<string, string>>;
}

const BIG_KEYS = new Set(['seed', 'secret_seed']);

/**
 * JSON'u çözer; `seed` / `secret_seed` alanlarını kesinlik kaybı olmadan BigInt yapar
 * (PostgreSQL bigint, JS number'a sığmaz). JSON.parse kaynak metin erişimi (ES2025) ile.
 */
export function parseGameJson(text: string): unknown {
  return JSON.parse(text, function (this: unknown, key: string, value: unknown, ctx?: { source?: string }) {
    if (BIG_KEYS.has(key) && typeof value === 'number') {
      if (ctx?.source && /^-?\d+$/.test(ctx.source)) return BigInt(ctx.source);
      throw new Error('tohum kesin okunamadı (JSON.parse kaynak erişimi yok)');
    }
    return value;
  } as (key: string, value: unknown) => unknown);
}

export function secretKeyFromEnv(get: (k: string) => string | undefined): string {
  const keys = get('SUPABASE_SECRET_KEYS');
  if (keys) {
    try {
      const k = JSON.parse(keys)?.default;
      if (typeof k === 'string' && k) return k;
    } catch { /* eski anahtara düş */ }
  }
  const legacy = get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  throw new Error('SUPABASE_SECRET_KEYS / SUPABASE_SERVICE_ROLE_KEY tanımlı değil');
}

export class PostgrestDb implements GameDb {
  #url: string;
  #key: string;
  #fetch: typeof fetch;
  static #names: { at: number; map: Record<string, string> } | null = null;

  constructor(url: string, secretKey: string, fetchFn: typeof fetch = fetch) {
    this.#url = url.replace(/\/+$/, '');
    this.#key = secretKey;
    this.#fetch = fetchFn;
  }

  #headers(extra: Record<string, string> = {}): Record<string, string> {
    const h: Record<string, string> = { apikey: this.#key, 'Accept-Profile': 'game', 'Content-Profile': 'game', ...extra };
    // Eski service_role anahtarı bir JWT'dir; yeni sb_secret_ anahtarı Authorization'a konmaz.
    if (this.#key.startsWith('eyJ')) h.Authorization = `Bearer ${this.#key}`;
    return h;
  }

  async rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
    const res = await this.#fetch(`${this.#url}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: this.#headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(args),
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text;
      try { msg = JSON.parse(text)?.message ?? text; } catch { /* düz metin */ }
      throw gameErrorFrom(msg) ?? new Error(`rpc ${fn} ${res.status}: ${msg}`);
    }
    return text ? parseGameJson(text) : null;
  }

  async catalogNames(): Promise<Record<string, string>> {
    const c = PostgrestDb.#names;
    if (c && Date.now() - c.at < 10 * 60_000) return c.map;
    const map: Record<string, string> = {};
    for (const t of ['abilities', 'stack_defs', 'item_bases']) {
      const res = await this.#fetch(`${this.#url}/rest/v1/${t}?select=id,name`, { headers: this.#headers() });
      if (!res.ok) continue; // adlar yalnızca günlük metni içindir; yoksa kimlik yazılır
      for (const r of (await res.json()) as { id: string; name: string }[]) map[r.id] = r.name;
    }
    PostgrestDb.#names = { at: Date.now(), map };
    return map;
  }

  /** Kullanıcı oturum anahtarını Supabase Auth'a doğrulatır; geçerliyse kullanıcı kimliği. */
  async userIdFromToken(token: string): Promise<string | null> {
    const res = await this.#fetch(`${this.#url}/auth/v1/user`, {
      headers: { apikey: this.#key, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const u = (await res.json()) as { id?: string };
    return typeof u?.id === 'string' ? u.id : null;
  }
}
