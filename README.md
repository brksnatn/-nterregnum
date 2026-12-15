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

Migration'lar `supabase/migrations/` altındadır ve projeye uygulanmıştır.

### Yeni oyun tablosu şablonu

```sql
create table game.characters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null
);
alter table game.characters enable row level security;
grant select, insert, update on game.characters to authenticated;  -- açıkça ver
create policy characters_own on game.characters
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
```

`game` şemasındaki fonksiyonlar Postgres varsayılanıyla `PUBLIC`'e açılır; RPC'lerde
gerekirse `revoke execute on function game.x() from public, anon;` ekleyin.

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
