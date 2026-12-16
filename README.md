# Interregnum

Malikane (malikaneforum.tr) ile aynı Supabase projesini ve aynı hesapları kullanan oyun istemcisi.

## Kurulum

```bash
cp .env.example .env.local   # VITE_SUPABASE_ANON_KEY değerini doldurun
npm install
npm run dev                  # http://localhost:5173 (port sabit)
```

Değişkenler `VITE_` önekiyle tanımlıdır, çünkü Vite tarayıcıya yalnızca bu önekli
değişkenleri aktarır. `SUPABASE_` önekini açmak, yanlışlıkla eklenen bir
`SUPABASE_SERVICE_ROLE_KEY`'in de pakete gömülmesine yol açardı. İstemci, legacy
`service_role` JWT'si ya da `sb_secret_` anahtarı verilirse başlamayı reddeder.

## Supabase yapısı

| Öğe | Açıklama |
| --- | --- |
| Proje | Malikane Frankfurt (`adxsesfclazxalryucwb`, eu-central-1) |
| `game` şeması | Oyun tabloları. `anon`/`authenticated`/`service_role` için `USAGE` var. `service_role` yeni nesnelerde tam yetkili; `anon`/`authenticated` için varsayılan tablo yetkisi **yok**. |
| `game-assets` kovası | Herkese açık okuma. Yazma: forumda `admin` ve üstü (`private.my_weight() >= 3`) ya da sunucu (`service_role`). 20 MB, png/jpeg/webp/avif/gif/svg/json. |
| `public.*` | Forum tabloları; oyundan yalnızca okunur (`forumDb`). |

## Migrasyonlar

| Dosya | İçerik | Canlıda |
| --- | --- | --- |
| `01_game_schema` | `game` şeması ve varsayılan yetkiler | uygulandı |
| `02_game_assets_bucket` | `game-assets` kovası ve politikaları | uygulandı |
| `03_core` | enum'lar, `game.config` (denge değerleri), CSPRNG ve yardımcılar | uygulandı |
| `04_catalog` | nadirlik, sınıf, yetenek, eşya tabanı, affix, ganimet, düşman, bölge, kontrat, zindan katı | uygulandı |
| `05_characters` | karakter, eşya, istif, kemer, Taktik Planı, Gece Nöbeti, altın defteri ve RPC'leri | uygulandı |
| `06_battles` | savaş kaydı, gizli tohum, `svc_battle_*` (Edge Function) | uygulandı |
| `07_market` | Kara Borsa (emanet teklif, hemen al, vergi, süre bitişi) | uygulandı |
| `08_guilds` | Cemiyet, başvuru, rütbe, kasa, binalar | uygulandı |
| `09_world` | Dünya Boss'u, kelle ilanları, Şeref Ligi (Elo, sezon, Arena Lordu) | uygulandı |
| `10_bridge` | Şehir Tellalı duyuruları, herkese açık imza kartı, kozmetikler | uygulandı |
| `11_tellal_room` | forumda `w-interregnum` kategorisi ve `sehir-tellali` odası (forum verisine INSERT) | uygulandı |
| `12_fk_indexes` | silme yolundaki 18 yabancı anahtar için indeks (yalnızca `game`, yalnızca `CREATE INDEX`) | uygulandı |
| `13_starter_by_class` | `character_create`: başlangıç eşyası sınıfa göre, başlangıç iksiri ve kemer (yalnızca o döngü değişir) | uygulandı |
| `14_seed_mvp_content` | MVP içeriği: 18 yetenek, 56 eşya tabanı, affix havuzu, 6 Yadigâr pasifi, ganimet, 11 düşman, 9 kontrat, 5 zindan katı, başlangıç ayarları | uygulandı |
| `15_stack_take_fix` | `game._stack_take`: yığının son adedi alınırken `stacks_qty_chk` ihlali düzeltmesi (yalnızca bu fonksiyon, `CREATE OR REPLACE`) | uygulandı |

### Güvenlik modeli

- İstemci (`anon`/`authenticated`) hiçbir oyun tablosuna yazamaz. RLS ile yalnızca kendi
  satırlarını (ve katalog gibi herkese açık verileri) **okur**.
- Her değişiklik `SECURITY DEFINER`, `search_path = ''` olan RPC'lerden geçer
  (`supabase.rpc('character_create', …)`). Zar, hasar, ganimet ve ekonomi sunucuda hesaplanır.
- `svc_*` fonksiyonları yalnızca `service_role` (Edge Function) içindir; `_*` fonksiyonları
  iç yardımcıdır ve hiçbir role açık değildir. Her dosya sonunda
  `revoke execute on all functions in schema game from public` çalışır.
- Savaş tohumu `game.battle_seeds` içinde saklanır, istemci okuyamaz; savaş bitince
  `battles.seed` alanında açıklanır.
- Hata biçimi: `IG_KOD: Türkçe mesaj` (SQLSTATE `P0001`).

### Yerel test

Canlı projeye dokunmadan, boş bir PostgreSQL'de Supabase taklidiyle (`supabase/tests/00_supabase_stub.sql`)
bütün migrasyonları uygular ve iki test çalıştırır: `smoke.sql` (oyun akışları, seed'siz küçük
katalogla) ve `seed_check.sql` (MVP içeriği: JSON sözleşmesi, kimlik bütünlüğü, sınıfa göre
başlangıç kuşanımı, ganimet çekilişleri, her kontrat ve zindan katı baştan sona):

```bash
PGHOST=/var/lib/postgresql PGPORT=54329 supabase/tests/run_local.sh
```

Seed'li veritabanında ayrıca `engine_e2e.ts` savaş motorunu gerçek `svc_battle_*` fonksiyonlarına
karşı uçtan uca çalıştırır (Node ≥ 22.6 gerekir; `--no-e2e` ile atlanır).

Savaş motorunun yorumlayacağı JSON alanlarının anlamı `docs/engine-contract.md` içindedir.

## Savaş motoru ve Edge Function `battle`

`supabase/functions/` altında: d20 + Taktik Planı (Gambit) motoru, canlı sıra tabanlı mod,
okunur JSON savaş günlüğü ve `svc_battle_start/load/commit` akışını yürüten Edge Function.
Kurallar, yorumlar, istek/yanıt biçimi ve dağıtım notları: [`docs/battle-engine.md`](docs/battle-engine.md).

```bash
npm run test:engine          # motor + servis + HTTP işleyici birim testleri (Node ≥ 22.6)
```

Edge Function **dağıtıldı** (`battle`, motor `d20-1.0.0`):
`https://<proje>.supabase.co/functions/v1/battle`, `verify_jwt = false` (kullanıcı kodda
doğrulanır); ek sır gerekmez. İstemciden `supabase.functions.invoke('battle', { body })` ile
çağrılır (oturum anahtarını supabase-js kendisi ekler).

## Ön yüz (MVP) — yerel çalıştırma

Vanilla JS + Vite; dört ekran: **Giriş** (e-posta/şifre, forumla aynı Auth), **Karakter oluşturma**
(isim, 6 sınıf, 27 puanlık stat dağıtımı, portre galerisi), **Kuzgun Hanı** (karakter özeti, kuşanım,
Taktik Planı düzenleyici, kontratlar) ve **Savaş** (canlı hamle seçimi ya da "Gambit ile Hızlı Çöz",
zar çipli savaş günlüğü). Zar, hasar, ganimet ve enerji istemcide hesaplanmaz; her şey `battle`
Edge Function'ından ve `game.*` RPC'lerinden gelir.

```bash
npm install
cp .env.example .env.local      # VITE_SUPABASE_ANON_KEY değerini doldur (yalnızca anon/publishable anahtar)
npm run dev                     # http://localhost:5173
```

- Portreler `game-assets/portraits/<sınıf>_<1-3>.webp` yolundan yüklenir (ör. `sovalye_1.webp`);
  dosya yoksa CSS ile çizilmiş gotik yer tutucu görünür. Seçim şimdilik tarayıcıda saklanır; dosya
  yüklenince `character_profile_update` sunucuda kaydeder.
- Seviye 1 karakterde yalnızca 1. seviye yeteneği kullanılabilir; diğerleri Sv. 3 ve 5'te açılır.

## İstemci (`src/lib/supabase.js`)

- `supabase`: varsayılan şema `game` (`supabase.from('characters')` → `game.characters`).
- `forumDb`: `public` şeması, örn. `forumDb.from('profiles')`.
- `getMyProfile()`: giriş yapmış kullanıcının `public.profiles` kaydı.
- `sendMagicLink(email)`: yalnızca mevcut Malikane hesaplarına giriş bağlantısı (oyundan yeni hesap açılmaz).
- `assetUrl(path)`: `game-assets` içindeki dosyanın herkese açık adresi.

**Oturum paylaşımı:** Aynı Auth projesi olduğu için forum hesabıyla oyuna giriş yapılır.
Tarayıcı oturumu kendiliğinden yalnızca aynı origin içinde paylaşılır. Oyun
`oyun.malikaneforum.tr` gibi bir alt alan adında yayınlanırsa `VITE_AUTH_COOKIE_DOMAIN=.malikaneforum.tr`
ile oturum çerezde tutulur. Forumun da aynı depoyu (`src/lib/sharedCookieStorage.js`)
kullanması gerekir; o zaman forumda açık olan oturum oyunda doğrudan okunur.

## Supabase panelinden elle yapılacaklar

Bu ayarlar Management API ister; bu repodaki araçlarla değiştirilemedi.

1. **Exposed schemas**: <https://supabase.com/dashboard/project/adxsesfclazxalryucwb/settings/api>
   → *Exposed schemas* listesine, mevcut `public` ve `graphql_public` kalarak, `game` ekleyin → Save.
2. **Redirect URLs**: <https://supabase.com/dashboard/project/adxsesfclazxalryucwb/auth/url-configuration>
   → *Redirect URLs* → *Add URL*:
   - `<CANLI_OYUN_URL>/**`
   - `http://localhost:5173/**`

   *Site URL* (`malikaneforum.tr`) ve mevcut adresler olduğu gibi kalmalı.
