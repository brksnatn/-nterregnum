-- Interregnum 04 · Katalog: sınıflar, nadirlikler, eşya tabanları, affix havuzu,
-- düşmanlar, bölgeler, kontratlar, zindan katları ve ganimet tabloları.
--
-- Bunlar "tükenmeyen genişleme motoru"nun veri tablolarıdır: yeni bölge, düşman ya da
-- eşya eklemek şema değişikliği değil, satır eklemektir. Herkes okuyabilir; yazma
-- yalnızca migrasyon ve service_role ile yapılır.
--
-- Bu dosya yalnızca nadirlikleri, 6 sınıfı ve başkent bölgesini doldurur. Yetenekler
-- (Adım 2) ve eşya / düşman / kontrat içeriği (Adım 3) sonraki migrasyonlarla gelir.

-- ---------------------------------------------------------------------------
-- Nadirlik kademeleri
-- ---------------------------------------------------------------------------
create table game.rarities (
  id            game.rarity primary key,
  name          text not null,
  color         text not null,
  affix_min     smallint not null,
  affix_max     smallint not null,
  has_socket    boolean not null default false,
  has_legendary boolean not null default false,
  shop_allowed  boolean not null default false,  -- NPC dükkânında satılabilir (en fazla Nadir)
  sort          smallint not null unique,
  constraint rarities_color_chk check (color ~ '^#[0-9a-f]{6}$'),
  constraint rarities_affix_chk check (affix_min between 0 and 5 and affix_max between affix_min and 5)
);

insert into game.rarities (id, name, color, affix_min, affix_max, has_socket, has_legendary, shop_allowed, sort) values
  ('siradan',  'Sıradan',  '#8a8a85', 0, 1, false, false, true,  1),  -- Kül Grisi
  ('islenmis', 'İşlenmiş', '#4f6b3a', 2, 2, false, false, true,  2),  -- Yosun Yeşili
  ('nadir',    'Nadir',    '#1f3a5f', 3, 3, false, false, true,  3),  -- Gece Mavisi
  ('kadim',    'Kadim',    '#5b2a6e', 4, 4, true,  false, false, 4),  -- Okült Moru
  ('yadigar',  'Yadigâr',  '#b8862b', 4, 4, true,  true,  false, 5);  -- Kızıl Altın

-- ---------------------------------------------------------------------------
-- Sınıflar ve yetenekler
-- ---------------------------------------------------------------------------
create table game.classes (
  id             game.class_id primary key,
  name           text not null,
  primary_stat   game.stat not null,
  secondary_stat game.stat not null,
  hit_die        smallint not null,
  armor_max      game.armor_weight not null,   -- kuşanabileceği en ağır gövde zırhı
  passive_key    text not null unique,
  passive_name   text not null,
  passive_text   text not null,
  role_text      text not null default '',
  sort           smallint not null unique,
  constraint classes_hit_die_chk check (hit_die in (6, 8, 10, 12)),
  constraint classes_stats_chk check (primary_stat <> secondary_stat)
);

insert into game.classes (id, name, primary_stat, secondary_stat, hit_die, armor_max, passive_key, passive_name, passive_text, role_text, sort) values
  ('sovalye',  'Şövalye',  'str', 'con', 10, 'agir',  'demir_irade',      'Demir İrade',
   'Kalkan kuşanılınca AC +2 artar, alınan kritik hasar azalır.',
   'Ağır plaka, sersemletme, zırh delme, uzun savaş dayanıklılığı', 1),
  ('silahsor', 'Silahşör', 'dex', 'wis',  8, 'orta',  'ilk_kursun',       'İlk Kurşun',
   '1. turdaki çakmaklı atış Avantajlı (2d20) atılır ve hedef AC''sinin bir kısmını yok sayar.',
   'Yüksek burst hasar, hedef işaretleme, canavar/okült avı', 2),
  ('simyaci',  'Simyacı',  'int', 'con',  8, 'hafif', 'bulasici_karisim', 'Bulaşıcı Karışım',
   'Zehir veya kanama uygularken hedefin CON kurtarma zarına -2 ceza verir.',
   'Tur başı hasar (DoT), stat zayıflatma, savaş içi kendini onarma', 3),
  ('ruhban',   'Ruhban',   'wis', 'str',  8, 'orta',  'muhurlu_zihin',    'Mühürlü Zihin',
   'Büyü ve lanetlere karşı WIS kurtarma zarlarını Avantajlı atar.',
   'Gürz/teber + kutsal mühürler, rakibin özel yeteneklerini 1 tur Susturma', 4),
  ('haydut',   'Haydut',   'dex', 'cha',  8, 'hafif', 'kontra',           'Kontra (Riposte)',
   'Rakip saldırıyı ıskaladığında bedava karşı darbe zarı atar.',
   'Baston-kılıç, yüksek kaçınma, CHA ile rakibe Dezavantaj verme', 5),
  ('buyucu',   'Büyücü',   'int', 'cha',  6, 'hafif', 'kan_bedeli',       'Kan Bedeli',
   'Kendi canından belirli bir yüzde feda ederek sonraki ayinin hasar zarını 2 katına çıkarır.',
   'Yüksek risk/ödül büyü hasarı, can çalma, iyileşme kesen lanetler', 6);

create table game.abilities (
  id           text primary key,
  class_id     game.class_id not null references game.classes(id),
  name         text not null,
  description  text not null default '',
  cooldown     smallint not null,
  unlock_level smallint not null default 1,
  effect       jsonb not null default '{}'::jsonb,   -- savaş motoru (Adım 2) yorumlar
  sort         smallint not null default 0,
  constraint abilities_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint abilities_cooldown_chk check (cooldown between 2 and 4),
  constraint abilities_level_chk check (unlock_level between 1 and 50),
  constraint abilities_effect_chk check (jsonb_typeof(effect) = 'object')
);
create index abilities_class_idx on game.abilities (class_id);

-- ---------------------------------------------------------------------------
-- Yığılabilir kalemler: zanaat materyali, iksir, rün/mühür (tek tabloda)
-- ---------------------------------------------------------------------------
create table game.stack_defs (
  id          text primary key,
  kind        game.stack_kind not null,
  name        text not null,
  description text not null default '',
  effect      jsonb not null default '{}'::jsonb,
  rarity      game.rarity not null default 'siradan',
  max_stack   integer not null default 999,
  icon_path   text,
  constraint stack_defs_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint stack_defs_effect_chk check (jsonb_typeof(effect) = 'object'),
  constraint stack_defs_max_chk check (max_stack between 1 and 100000)
);

-- ---------------------------------------------------------------------------
-- Eşya tabanları, affix havuzu, Yadigâr pasifleri
-- ---------------------------------------------------------------------------
create table game.item_bases (
  id           text primary key,
  slot         game.equip_slot not null,
  name         text not null,
  min_level    smallint not null default 1,
  armor_weight game.armor_weight,            -- gövde zırhında dolu; DEX sınırı buna göre
  base_ac      smallint not null default 0,
  is_shield    boolean not null default false,
  damage_dice  text,                         -- '1d8', '2d6' …
  damage_stat  game.stat,                    -- isabet/hasarın dayandığı stat
  two_handed   boolean not null default false,
  req_stat     game.stat,
  req_value    smallint,
  price        integer not null default 0,   -- NPC taban fiyatı (Adım 3)
  icon_path    text,
  constraint item_bases_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint item_bases_level_chk check (min_level between 1 and 50),
  constraint item_bases_ac_chk check (base_ac between 0 and 10),
  constraint item_bases_dice_chk check (damage_dice is null or damage_dice ~ '^[1-4]d(4|6|8|10|12)$'),
  constraint item_bases_weapon_chk check ((damage_dice is null) = (damage_stat is null)),
  constraint item_bases_two_handed_chk check (not two_handed or slot = 'ana_silah'),
  constraint item_bases_shield_chk check (not is_shield or slot = 'yan_el'),
  constraint item_bases_req_chk check ((req_stat is null) = (req_value is null) and (req_value is null or req_value between 1 and 30)),
  constraint item_bases_price_chk check (price >= 0)
);
create index item_bases_slot_idx on game.item_bases (slot);

-- ranges: nadirlik başına [en az, en çok], örn. {"islenmis":[1,2],"nadir":[2,3]}.
-- Bir nadirlik anahtarı yoksa affix o nadirlikte çıkmaz. slots boşsa her slota gelebilir.
create table game.affix_defs (
  id     text primary key,
  grp    text not null,
  name   text not null,         -- '{v}' yer tutucusu değerle değiştirilir: '+{v} Güç'
  slots  game.equip_slot[] not null default '{}',
  ranges jsonb not null,
  weight integer not null default 100,
  constraint affix_defs_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint affix_defs_grp_chk check (grp in ('stat', 'savas', 'kesif')),
  constraint affix_defs_ranges_chk check (jsonb_typeof(ranges) = 'object'),
  constraint affix_defs_weight_chk check (weight > 0)
);

create table game.legendary_passives (
  id          text primary key,
  name        text not null,
  rule_key    text not null,     -- motorun tanıdığı kural, örn. 'kritik_19', 'ilk_tur_avantaj'
  description text not null,
  slots       game.equip_slot[] not null default '{}',
  constraint legendary_passives_id_chk check (id ~ '^[a-z0-9_]{2,40}$')
);

-- ---------------------------------------------------------------------------
-- Ganimet tabloları
-- entries: [{"w":ağırlık, "base":"item_base_id", "rarity":{"nadir":70,"kadim":30}}
--           | {"w":ağırlık, "stack":"stack_def_id", "min":1, "max":3}]
-- nothing_w: "hiçbir şey düşmedi" ağırlığı. rolls: kaç kez çekilir.
-- ---------------------------------------------------------------------------
create table game.loot_tables (
  id        text primary key,
  entries   jsonb not null default '[]'::jsonb,
  nothing_w integer not null default 0,
  rolls     smallint not null default 1,
  constraint loot_tables_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint loot_tables_entries_chk check (jsonb_typeof(entries) = 'array'),
  constraint loot_tables_nothing_chk check (nothing_w >= 0),
  constraint loot_tables_rolls_chk check (rolls between 0 and 5)
);

-- ---------------------------------------------------------------------------
-- Düşmanlar (sıradan, elit, boss, dünya boss'u)
-- ---------------------------------------------------------------------------
create table game.enemies (
  id            text primary key,
  name          text not null,
  title         text not null default '',
  kind          text not null default 'siradan',
  level         smallint not null,
  ac            smallint not null,
  hp            integer not null,
  stats         jsonb not null,                       -- {"str":14,"dex":12,…}
  attacks       jsonb not null default '[]'::jsonb,   -- motor yorumlar
  traits        jsonb not null default '{}'::jsonb,   -- direnç / zayıflık
  xp            integer not null default 0,
  gold_min      integer not null default 0,
  gold_max      integer not null default 0,
  loot_table_id text references game.loot_tables(id),
  portrait_path text,
  constraint enemies_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint enemies_kind_chk check (kind in ('siradan', 'elit', 'boss', 'dunya_bossu')),
  constraint enemies_level_chk check (level between 1 and 60),
  constraint enemies_ac_chk check (ac between 5 and 30),
  constraint enemies_hp_chk check (hp > 0),
  constraint enemies_stats_chk check (jsonb_typeof(stats) = 'object'),
  constraint enemies_attacks_chk check (jsonb_typeof(attacks) = 'array'),
  constraint enemies_traits_chk check (jsonb_typeof(traits) = 'object'),
  constraint enemies_reward_chk check (xp >= 0 and gold_min >= 0 and gold_max >= gold_min)
);

-- ---------------------------------------------------------------------------
-- Bölgeler (genişleme eksenleri), kontratlar, zindan katları
-- ---------------------------------------------------------------------------
create table game.regions (
  id           text primary key,
  axis         game.region_axis not null,
  name         text not null,
  description  text not null default '',
  unlock_level smallint not null default 1,
  is_open      boolean not null default false,   -- "sis çekildi mi"
  art_path     text,
  sort         smallint not null default 0,
  constraint regions_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint regions_level_chk check (unlock_level between 1 and 50)
);

insert into game.regions (id, axis, name, description, unlock_level, is_open, sort) values
  ('baskent', 'baskent', 'Sınır Başkenti', 'Surların içi: Kuzgun Hanı, Darağacı Meydanı ve çarşılar.', 1, true, 0);

-- skill_check: {"stat":"dex","dc":13,"basari":"…","basarisiz":"…"} — giriş sahnesi.
-- reward: {"xp":…, "gold":[min,max], "loot_table":"…"}; boş anahtarlar düşmandan alınır.
create table game.contract_defs (
  id          text primary key,
  region_id   text not null references game.regions(id),
  name        text not null,
  intro       text not null default '',
  min_level   smallint not null default 1,
  energy_cost smallint not null,
  skill_check jsonb not null,
  enemy_id    text not null references game.enemies(id),
  reward      jsonb not null default '{}'::jsonb,
  is_active   boolean not null default true,
  sort        smallint not null default 0,
  constraint contract_defs_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint contract_defs_level_chk check (min_level between 1 and 50),
  constraint contract_defs_energy_chk check (energy_cost between 1 and 50),
  constraint contract_defs_check_chk check (jsonb_typeof(skill_check) = 'object'),
  constraint contract_defs_reward_chk check (jsonb_typeof(reward) = 'object')
);
create index contract_defs_region_idx on game.contract_defs (region_id);

create table game.dungeon_floors (
  floor     smallint primary key,
  name      text not null,
  enemy_ids text[] not null,                    -- sırayla gelen dalgalar
  min_level smallint not null default 1,
  reward    jsonb not null default '{}'::jsonb,
  constraint dungeon_floors_floor_chk check (floor between 1 and 1000),
  constraint dungeon_floors_enemies_chk check (cardinality(enemy_ids) between 1 and 5),
  constraint dungeon_floors_level_chk check (min_level between 1 and 50),
  constraint dungeon_floors_reward_chk check (jsonb_typeof(reward) = 'object')
);

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler: herkes okur, kimse (istemciden) yazamaz.
-- ---------------------------------------------------------------------------
alter table game.rarities           enable row level security;
alter table game.classes            enable row level security;
alter table game.abilities          enable row level security;
alter table game.stack_defs         enable row level security;
alter table game.item_bases         enable row level security;
alter table game.affix_defs         enable row level security;
alter table game.legendary_passives enable row level security;
alter table game.loot_tables        enable row level security;
alter table game.enemies            enable row level security;
alter table game.regions            enable row level security;
alter table game.contract_defs      enable row level security;
alter table game.dungeon_floors     enable row level security;

create policy rarities_read           on game.rarities           for select to anon, authenticated using (true);
create policy classes_read            on game.classes            for select to anon, authenticated using (true);
create policy abilities_read          on game.abilities          for select to anon, authenticated using (true);
create policy stack_defs_read         on game.stack_defs         for select to anon, authenticated using (true);
create policy item_bases_read         on game.item_bases         for select to anon, authenticated using (true);
create policy affix_defs_read         on game.affix_defs         for select to anon, authenticated using (true);
create policy legendary_passives_read on game.legendary_passives for select to anon, authenticated using (true);
create policy enemies_read            on game.enemies            for select to anon, authenticated using (true);
create policy regions_read            on game.regions            for select to anon, authenticated using (true);
create policy contract_defs_read      on game.contract_defs      for select to anon, authenticated using (is_active);
create policy dungeon_floors_read     on game.dungeon_floors     for select to anon, authenticated using (true);
-- loot_tables bilerek okunamaz: düşme oranları sunucuda kalır.

grant select on game.rarities, game.classes, game.abilities, game.stack_defs, game.item_bases,
                game.affix_defs, game.legendary_passives, game.enemies, game.regions,
                game.contract_defs, game.dungeon_floors
  to anon, authenticated;

revoke execute on all functions in schema game from public;
