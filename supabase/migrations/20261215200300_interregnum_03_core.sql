-- Interregnum 03 · Çekirdek: enum'lar, oyun ayarları ve ortak yardımcılar.
--
-- Yalnızca game şemasında nesne oluşturur. public / private / auth / storage
-- şemalarında hiçbir tabloya yazmaz, hiçbir nesneyi değiştirmez; forumdan yalnızca
-- okur (public.profiles, public.site_settings, private.ban_active).
--
-- Yetki kuralı (bütün oyun migrasyonları için):
--   * Postgres yeni fonksiyonları PUBLIC'e açar. Şema bazlı ALTER DEFAULT PRIVILEGES
--     bunu geri alamadığı için her dosyanın sonunda
--     `revoke execute on all functions in schema game from public` çalışır ve
--     fonksiyonlar kime açılacaksa açıkça GRANT edilir.
--   * game._* fonksiyonları iç yardımcıdır: kimseye açılmaz (service_role hariç,
--     01 numaralı migrasyonun varsayılan yetkisi gereği).

-- ---------------------------------------------------------------------------
-- Enum'lar: yalnızca kalıcı, genişlemesi beklenmeyen kümeler. Genişleyen içerik
-- (bölgeler, düşmanlar, eşyalar, affix'ler) 04'teki katalog tablolarındadır.
-- ---------------------------------------------------------------------------
create type game.stat as enum ('str', 'dex', 'con', 'int', 'wis', 'cha');
create type game.class_id as enum ('sovalye', 'silahsor', 'simyaci', 'ruhban', 'haydut', 'buyucu');
create type game.rarity as enum ('siradan', 'islenmis', 'nadir', 'kadim', 'yadigar');
create type game.equip_slot as enum (
  'ana_silah', 'yan_el', 'baslik', 'govde', 'eldiven',
  'cizme', 'pelerin', 'yuzuk', 'tilsim', 'iksir_kemeri'
);
create type game.armor_weight as enum ('hafif', 'orta', 'agir');                      -- sıralı: hafif < orta < agir
create type game.guild_rank as enum ('cirak', 'kidemli', 'kahya', 'ustat');            -- sıralı: cirak < … < ustat
create type game.league as enum ('serseri', 'avci', 'muhafiz', 'yargic', 'lord');      -- sıralı
create type game.battle_kind as enum ('kontrat', 'zindan', 'arena', 'boss', 'kelle', 'baskin', 'cemiyet_savasi');
create type game.battle_status as enum ('devam', 'bitti', 'iptal');
create type game.battle_result as enum ('zafer', 'yenilgi', 'beraberlik', 'kacis');
create type game.auction_status as enum ('acik', 'satildi', 'iptal', 'suresi_doldu');
create type game.region_axis as enum ('baskent', 'dis_sefer', 'yeralti');
create type game.stack_kind as enum ('materyal', 'iksir', 'run');

-- ---------------------------------------------------------------------------
-- Oyun ayarları. Değerler Faz 1 başlangıç değerleridir; Adım 3 (ekonomi dengesi)
-- bunları günceller. İstemci okuyabilir (gizli değer tutulmaz).
-- ---------------------------------------------------------------------------
create table game.config (
  key        text primary key,
  value      jsonb not null,
  note       text not null default '',
  updated_at timestamptz not null default now(),
  constraint config_key_chk check (key ~ '^[a-z0-9_]{2,60}$'),
  constraint config_note_chk check (char_length(note) <= 300)
);
comment on table game.config is 'Interregnum oyun ayarları (denge değerleri). Yalnızca migrasyon / service_role yazar.';

insert into game.config (key, value, note) values
  -- Tempo
  ('energy_max',               '100',  'Günlük enerji havuzu üst sınırı'),
  ('energy_regen_seconds',     '900',  '1 enerji / 15 dk (~96 / gün)'),
  ('arena_ticket_max',         '6',    'Arena bileti birikim sınırı'),
  ('arena_ticket_seconds',     '7200', '2 saatte 1 arena bileti'),
  ('dungeon_ticket_max',       '6',    'Zindan bileti birikim sınırı'),
  ('dungeon_ticket_seconds',   '7200', '2 saatte 1 zindan bileti'),
  -- Karakter
  ('level_max',                '50',   ''),
  ('stat_points_per_level',    '1',    'Her seviye atlamada dağıtılabilir stat puanı'),
  ('stat_cap',                 '20',   'Eşyasız taban stat üst sınırı (Bounded Accuracy)'),
  ('point_buy_budget',         '27',   'Karakter oluşturma: D&D puan satın alma bütçesi'),
  ('point_buy_costs',          '{"8":0,"9":1,"10":2,"11":3,"12":4,"13":5,"14":7,"15":9}', 'Taban stat → puan maliyeti'),
  ('class_bonus',              '[2, 1]', 'Sınıfın ana statına +2, ikincil statına +1'),
  ('bag_size',                 '40',   'Kuşanılmamış eşya kapasitesi; dolunca yeni ganimet düşmez'),
  ('starter_items',            '[]',   'Yeni karaktere verilecek item_bases kimlikleri (Adım 3)'),
  -- Ganimet
  ('rarity_weights',           '{"siradan":60,"islenmis":25,"nadir":11,"kadim":3.5,"yadigar":0.5}', 'Varsayılan nadirlik ağırlıkları'),
  ('cha_gold_bonus_pct',       '2',    'Kontrat altını: CHA modifiyesi başına +%'),
  ('contract_skill_bonus_pct', '10',   'Kontratta yetenek zarı başarılıysa altın +%'),
  -- Savaş kuralları (anlık görüntüye kopyalanır; eski savaşlar kendi kurallarıyla yeniden oynatılabilir)
  ('bloody_mist_turn',         '15',   'Kanlı Sis başlangıç turu'),
  ('bloody_mist_pct',          '20',   'Kanlı Sis: her tur verilen hasara +%'),
  ('turn_cap',                 '50',   'Savaş tur üst sınırı'),
  ('potions_per_battle',       '2',    'Savaş başına en fazla iksir'),
  ('boss_energy_cost',         '10',   'Dünya Boss''u saldırısı enerji bedeli'),
  ('bounty_energy_cost',       '15',   'Kelle ödülü avı varsayılan enerji bedeli'),
  -- Kara Borsa
  ('market_tax',               '0.09', 'Satış vergisi (%8–10 aralığında)'),
  ('market_durations',         '[12, 24, 48]', 'İzin verilen ilan süreleri (saat)'),
  ('market_min_increment',     '0.05', 'Asgari teklif artışı oranı'),
  ('market_max_listings',      '10',   'Karakter başına açık ilan sınırı'),
  ('market_antisnipe_seconds', '300',  'Son anda gelen teklif süreyi bu kadar uzatır'),
  ('market_settle_batch',      '50',   'Bir çağrıda kapatılacak süresi dolmuş ilan sayısı'),
  -- Gece Nöbeti
  ('night_watch_gold_per_hour',  '20',   'Saat başı taban altın'),
  ('night_watch_gold_per_level', '2',    'Saat başı seviye başına ek altın'),
  ('night_watch_loot_table',     'null', 'Nöbette materyal ganimet tablosu (Adım 3)'),
  ('night_watch_loot_chance',    '0.15', 'Saat başı materyal şansı'),
  ('night_watch_con_bonus',      '0.02', 'CON modifiyesi başına ek materyal şansı'),
  -- Cemiyetler
  ('guild_found_level',        '10',   'Cemiyet kurma seviyesi'),
  ('guild_found_gold',         '5000', 'Cemiyet kurma bedeli (yakılır)'),
  ('guild_capacity_base',      '10',   ''),
  ('guild_capacity_per_konak', '2',    'Ana Konak seviyesi başına ek üye'),
  ('guild_capacity_max',       '30',   ''),
  ('guild_building_max',       '10',   ''),
  ('guild_building_costs',     '[1000,2000,4000,7000,11000,16000,22000,30000,40000,52000]', 'Seviye 1..10 yükseltme bedeli (kasadan, yakılır)'),
  ('guild_max_applications',   '3',    'Karakter başına bekleyen başvuru sınırı'),
  ('guild_kutuphane_xp_pct',   '2',    'Kütüphane seviyesi başına kontrat/zindan XP +%'),
  ('guild_mahzen_watch_pct',   '1',    'Simya Mahzeni seviyesi başına nöbet materyal şansı +puan'),
  -- Arena
  ('arena_honor_start',        '1000', 'Başlangıç Şeref puanı'),
  ('arena_elo_k',              '32',   'Elo K katsayısı'),
  ('arena_league_min',         '{"avci":1100,"muhafiz":1250,"yargic":1400,"lord":1600}', 'Lig alt sınırları'),
  ('arena_win_gold',           '25',   'Arena galibiyeti altını (saldıran)'),
  ('arena_season_days',        '7',    'Şeref Ligi sezon uzunluğu'),
  ('arena_lord_min_matches',   '10',   'Arena Lordu olabilmek için en az maç'),
  ('arena_opponent_pool',      '15',   'Rakip önerisi için en yakın aday sayısı'),
  ('arena_season_rewards',     '{}',   'Sezon sonu lig ödülleri (Adım 3)'),
  -- Gambit sözlüğü (motor Adım 2'de yorumlar). Değer türleri: yuzde 1..99, tur 1..50,
  -- yetenek = sınıf yeteneği kimliği, durum = gambit_statuses, kemer = 1|2, null = değer almaz.
  ('gambit_conditions',        '{"her_zaman":null,"can_alti":"yuzde","rakip_can_alti":"yuzde","tur_en_az":"tur","tur_esit":"tur","yetenek_hazir":"yetenek","rakip_durum":"durum","kendi_durum":"durum","iksir_var":null}', ''),
  ('gambit_actions',           '{"temel_saldiri":null,"yetenek":"yetenek","iksir":"kemer"}', ''),
  ('gambit_statuses',          '["zehir","kanama","sersem","susturma","lanet","yaniyor","isaretli"]', ''),
  -- Forum köprüsü
  ('assets_base_url',          '"https://adxsesfclazxalryucwb.supabase.co/storage/v1/object/public/game-assets/"', 'game-assets herkese açık adresi'),
  ('tellal_profile_id',        'null', 'Şehir Tellalı sistem profili (public.profiles.id)'),
  ('tellal_room_id',           'null', 'Tellal duyurularının düştüğü forum odası (public.rooms.id)'),
  ('era_label',                '"Interregnum XVII"', 'Fermanlarda kullanılan çağ etiketi');

-- Seviye 1..50 birikimli XP tablosu (dizi indeksi = seviye - 1). Adım 3 eğriyi yeniden çıkarır.
insert into game.config (key, value, note)
select 'xp_table',
       jsonb_agg(round(250 * power(l - 1, 1.75))::bigint order by l),
       'Seviyeye ulaşmak için gereken toplam XP (geçici eğri)'
from generate_series(1, 50) as l;

-- ---------------------------------------------------------------------------
-- Ortak yardımcılar (iç kullanım)
-- ---------------------------------------------------------------------------
create function game._cfg(p_key text) returns jsonb
language sql stable set search_path = '' as $$
  select c.value from game.config c where c.key = p_key
$$;

create function game._cfg_int(p_key text) returns integer
language sql stable set search_path = '' as $$
  select (game._cfg(p_key) #>> '{}')::integer
$$;

create function game._cfg_num(p_key text) returns numeric
language sql stable set search_path = '' as $$
  select (game._cfg(p_key) #>> '{}')::numeric
$$;

create function game._cfg_text(p_key text) returns text
language sql stable set search_path = '' as $$
  select game._cfg(p_key) #>> '{}'
$$;

-- Kriptografik rastgele sayı, (0, 1) açık aralığında (pgcrypto, extensions şeması).
create function game._rand() returns double precision
language sql volatile set search_path = '' as $$
  select ((('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint) + 1)::double precision
         / 281474976710657.0
$$;

-- [p_lo, p_hi] aralığında eşit dağılımlı tamsayı.
create function game._rand_int(p_lo integer, p_hi integer) returns integer
language sql volatile set search_path = '' as $$
  select case when p_hi <= p_lo then p_lo
              else p_lo + floor(game._rand() * (p_hi - p_lo + 1))::integer end
$$;

-- Savaş tohumu (deterministik motor için).
create function game._rand_seed() returns bigint
language sql volatile set search_path = '' as $$
  select ('x' || encode(extensions.gen_random_bytes(8), 'hex'))::bit(64)::bigint
$$;

-- D&D stat modifiyesi: floor((stat - 10) / 2).
create function game._mod(p_stat integer) returns integer
language sql immutable parallel safe set search_path = '' as $$
  select floor((p_stat - 10) / 2.0)::integer
$$;

-- Zamanla dolan kaynak (enerji, bilet): değer ve sayacın yeni başlangıcı.
-- Dolu kaynakta sayaç "şimdi"den başlar; kısmi ilerleme korunur.
create function game._regen(p_val integer, p_at timestamptz, p_max integer, p_secs integer,
                            out val integer, out at timestamptz)
language plpgsql stable set search_path = '' as $$
declare n bigint;
begin
  if p_val >= p_max or p_secs <= 0 then
    val := p_val; at := now(); return;
  end if;
  n := floor(extract(epoch from (now() - p_at)) / p_secs);
  if n <= 0 then
    val := p_val; at := p_at;
  elsif p_val + n >= p_max then
    val := p_max; at := now();
  else
    val := p_val + n::integer; at := p_at + make_interval(secs => n * p_secs);
  end if;
end $$;

-- Bu kullanıcı oyunu oynayabilir mi? private.my_weight() >= 1 ile aynı kural:
-- onaylı, yasaklı/askıda değil; bakım modunda yalnızca mod ve üstü.
create function game._user_can_play(p_uid uuid) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((
    select p.is_confirmed
       and not private.ban_active(p.is_suspended, p.banned_until)
       and not (public.role_weight(p.role) <= 1
                and coalesce((select s.maintenance_mode from public.site_settings s where s.id = 1), false))
    from public.profiles p
    where p.id = p_uid), false)
$$;

-- Metni güvenle uuid'ye çevirir; geçersizse NULL.
create function game._uuid(p text) returns uuid
language sql immutable parallel safe set search_path = '' as $$
  select case when p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p::uuid end
$$;

-- updated_at tetikleyicisi.
create function game._touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler
-- ---------------------------------------------------------------------------
alter table game.config enable row level security;
create policy config_read on game.config for select to anon, authenticated using (true);
grant select on game.config to anon, authenticated;

revoke execute on all functions in schema game from public;
