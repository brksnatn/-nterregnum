-- Interregnum 18 · Katedral Mahzeni & Sınır Kapısı: kademeli solo zindan, Kelle Ödülü Panosu, Dünya Boss'u.
--
-- DURUM: 2026-12-16 kullanıcı onayıyla canlıya uygulandı (Frankfurt, sürüm 20261216154658); işlevler, yetkiler ve RLS doğrulandı.
-- Yalnızca game şemasına dokunur (public/forum tabloları ve malikane-media kovası değil). Hiçbir tablo silinmez.
--
-- Kurallar (hepsi sunucuda; savaşlar mevcut d20 + Gambit motoruyla Edge Function "battle" üzerinden çözülür):
--   * Solo Zindan: 10 kat. Kata inmek için kat <= en yüksek kat + 1 ve seviye şartı. Her giriş 1 Zindan Bileti
--     harcar; bilet saatte 1 yenilenir (en fazla dungeon_ticket_max). Düşman canı / AC'si / isabeti kata göre
--     ölçeklenir (dungeon_floors.hp_pct, ac_bonus, hit_bonus; svc_battle_start anlık görüntüyü ölçekler).
--     Ganimet: loot_zindan_1..4 tabloları İşlenmiş / Nadir / Kadim eşya düşürür (kuşanınca bağlanır).
--   * Kelle Ödülü Panosu: şablonlardan günlük (3) ve haftalık (1) isimli elit hedefler, istemci okuduğunda
--     tembel (lazy) olarak üretilir; pg_cron gerekmez. Kelle başına karakter başına tek ödül (mevcut kural).
--   * Dünya Boss'u: sunucu çapında ortak can havuzu, süreli. Hasar payına göre ödül (svc_boss_finalize).
--     Boss düşünce ödüller otomatik dağıtılır ve Şehir Tellalı forum duyurusu açılır (_tellal_announce).
--   * İstemci yalnızca okuma RPC'lerini (dungeon_overview, bounty_board, boss_overview) çağırır; zarlar ve
--     ödüller sunucuda kalır.

-- ---------------------------------------------------------------------------
-- Ayarlar
-- ---------------------------------------------------------------------------
update game.config set value = '3600'::jsonb, updated_at = now() where key = 'dungeon_ticket_seconds';

insert into game.config (key, value, note) values
  ('bounty_daily_count',   '3', 'Kelle Ödülü Panosu: günlük ilan sayısı'),
  ('bounty_weekly_count',  '1', 'Kelle Ödülü Panosu: haftalık ilan sayısı'),
  ('world_boss_gap_hours', '2', 'Bir Dünya Boss''u bitince (düşünce ya da kaçınca) sonrakinin doğmasına kadar bekleme'),
  ('world_boss_cycle',
   '[{"enemy":"kara_baron","name":"Kara Baron Vael · Sınır Kuşatması","hp":6000,"hours":72},
     {"enemy":"sinir_devi","name":"Sınır Devi Gorrak · Kapı Yıkıcı","hp":8000,"hours":72}]',
   'Dünya Boss''u dönüşümü (sırayla doğar): düşman, ad, ortak can havuzu, süre (saat)'),
  ('world_boss_rewards',
   '{"ilk5":{"xp":800,"gold":[400,600],"loot_table":"loot_boss_1"},
     "ilk25":{"xp":500,"gold":[250,400],"loot_table":"loot_elit_2"},
     "katilim":{"xp":250,"gold":[100,200],"loot_table":"loot_elit_1"},
     "son_vurus":{"gold":[300,500],"loot_table":"loot_boss_1"}}',
   'Dünya Boss''u ödül kademeleri (ilk %5, ilk %25, katılım, son vuruş)')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Zindan katı ölçekleme sütunları
-- ---------------------------------------------------------------------------
alter table game.dungeon_floors
  add column hp_pct    smallint not null default 100,
  add column ac_bonus  smallint not null default 0,
  add column hit_bonus smallint not null default 0,
  add constraint dungeon_floors_scale_chk check (hp_pct between 50 and 400 and ac_bonus between 0 and 8 and hit_bonus between 0 and 10);

-- Düşman anlık görüntüsünü kata göre ölçekler (can yüzdesi, AC, saldırı isabeti ve hasar bonusu).
create function game._scale_enemy(p_snap jsonb, p_hp_pct integer, p_ac integer, p_hit integer) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when p_snap is null or (coalesce(p_hp_pct, 100) = 100 and coalesce(p_ac, 0) = 0 and coalesce(p_hit, 0) = 0) then p_snap
    else p_snap
         || jsonb_build_object(
              'hp', greatest(1, round((p_snap ->> 'hp')::numeric * coalesce(p_hp_pct, 100) / 100)::integer),
              'ac', (p_snap ->> 'ac')::integer + coalesce(p_ac, 0),
              'attacks', coalesce((
                select jsonb_agg(a || jsonb_build_object(
                         'hit', coalesce((a ->> 'hit')::integer, 0) + coalesce(p_hit, 0),
                         'bonus', coalesce((a ->> 'bonus')::integer, 0) + (coalesce(p_hit, 0) + 1) / 2))
                  from jsonb_array_elements(p_snap -> 'attacks') as a), '[]'::jsonb))
  end
$$;

-- ---------------------------------------------------------------------------
-- İçerik: yeni düşmanlar (isimli elitler + ikinci Dünya Boss'u)
-- ---------------------------------------------------------------------------
-- (Bu içerik blokları yalnızca MVP içeriği (migrasyon 14) yüklüyse eklenir; boş test kataloğunda atlanır.)
do $seed$ begin
if exists (select 1 from game.loot_tables where id = 'loot_elit_1') then
insert into game.enemies (id, name, title, kind, level, ac, hp, stats, attacks, traits,
                          xp, gold_min, gold_max, loot_table_id) values
  ('demir_yeminli_garrik', 'Demir Yeminli Garrik', 'Kapı Muhafızlarının Haini', 'elit', 4, 16, 52,
   '{"str":16,"dex":10,"con":15,"int":9,"wis":8,"cha":10}',
   '[{"name":"Ağır Kılıç","hit":5,"dice":"1d10","bonus":3,"type":"fiziksel","weight":3},
     {"name":"Kalkan Çarpması","hit":5,"dice":"1d6","bonus":3,"type":"fiziksel","weight":1,
      "apply":[{"status":"sersem","turns":1,"save":"str","dc":13}]}]',
   '{"weak":["kutsal"],"save":{"wis":-3}}', 260, 45, 80, 'loot_elit_1'),
  ('cadi_morwen', 'Cadı Morwen', 'Bataklık Sarmaşığı', 'elit', 5, 12, 58,
   '{"str":8,"dex":12,"con":11,"int":16,"wis":12,"cha":14}',
   '[{"name":"Zehirli Fısıltı","hit":6,"dice":"1d8","bonus":3,"type":"zehir","weight":2,
      "apply":[{"status":"zehir","turns":3,"dice":"1d4","save":"con","dc":13}]},
     {"name":"Kemik Asası","hit":6,"dice":"1d6","bonus":2,"type":"fiziksel","weight":1}]',
   '{"immune":["zehir"],"weak":["ates"],"save":{"con":-2}}', 320, 55, 95, 'loot_elit_1'),
  ('gece_avcisi_riva', 'Gece Avcısı Riva', 'Çatılarda Yürüyen Gölge', 'elit', 6, 15, 56,
   '{"str":10,"dex":18,"con":12,"int":12,"wis":13,"cha":11}',
   '[{"name":"Çifte Hançer","hit":7,"dice":"1d6","bonus":4,"type":"fiziksel","weight":3},
     {"name":"Zehirli Ok","hit":7,"dice":"1d6","bonus":3,"type":"zehir","weight":1,
      "apply":[{"status":"zehir","turns":2,"dice":"1d4","save":"con","dc":13}]}]',
   '{"save":{"str":-2}}', 400, 65, 110, 'loot_elit_1'),
  ('mezarlik_bekcisi_ulf', 'Mezarlık Bekçisi Ulf', 'Ölülerin Kapıcısı', 'elit', 7, 14, 90,
   '{"str":17,"dex":9,"con":17,"int":6,"wis":10,"cha":6}',
   '[{"name":"Kürek Baltası","hit":7,"dice":"1d12","bonus":3,"type":"fiziksel","weight":2},
     {"name":"Toprak Altı Pençesi","hit":7,"dice":"1d8","bonus":3,"type":"fiziksel","weight":1,
      "apply":[{"status":"kanama","turns":3,"dice":"1d4","save":"con","dc":14}]}]',
   '{"immune":["sersem"],"weak":["kutsal"],"save":{"int":-3}}', 520, 80, 130, 'loot_elit_1'),
  ('kan_rahibesi_seraphine', 'Kan Rahibesi Seraphine', 'Sunağın Kanlı Gelini', 'elit', 9, 15, 130,
   '{"str":10,"dex":13,"con":14,"int":16,"wis":9,"cha":18}',
   '[{"name":"Kan Mızrağı","hit":9,"dice":"2d6","bonus":3,"type":"lanet","weight":2},
     {"name":"Kasvet Laneti","hit":9,"dice":"1d6","bonus":3,"type":"lanet","weight":1,
      "apply":[{"status":"lanet","turns":3,"save":"wis","dc":15}]}]',
   '{"weak":["kutsal","ates"],"resist":["lanet"],"save":{"wis":-3}}', 1200, 140, 220, 'loot_elit_2'),
  ('cellat_baskani_dorn', 'Cellat Başı Dorn', 'Darağacının Efendisi', 'elit', 10, 17, 160,
   '{"str":19,"dex":10,"con":17,"int":8,"wis":8,"cha":10}',
   '[{"name":"İnfaz Baltası","hit":10,"dice":"2d8","bonus":4,"type":"fiziksel","weight":3},
     {"name":"Zincir Kıskacı","hit":10,"dice":"1d8","bonus":4,"type":"fiziksel","weight":1,
      "apply":[{"status":"sersem","turns":1,"save":"str","dc":15}]}]',
   '{"weak":["kutsal"],"save":{"wis":-2,"con":-1}}', 1500, 180, 280, 'loot_elit_2'),
  ('sinir_devi', 'Sınır Devi Gorrak', 'Kapıyı Yıkan Dev', 'boss', 12, 16, 400,
   '{"str":22,"dex":8,"con":20,"int":6,"wis":8,"cha":6}',
   '[{"name":"Taş Yumruk","hit":11,"dice":"2d10","bonus":5,"type":"fiziksel","weight":3},
     {"name":"Yıkıcı Basış","hit":11,"dice":"1d10","bonus":5,"type":"fiziksel","weight":1,
      "apply":[{"status":"sersem","turns":1,"save":"str","dc":16}]}]',
   '{"weak":["ates"],"save":{"int":-3,"wis":-2}}', 4000, 400, 600, 'loot_boss_1')
on conflict (id) do nothing;
end if; end $seed$;

-- ---------------------------------------------------------------------------
-- Zindan ganimeti: İşlenmiş / Nadir / Kadim eşya şansı (kuşanınca bağlanır; migrasyon 05)
-- ---------------------------------------------------------------------------
insert into game.loot_tables (id, entries, nothing_w, rolls)
select t.id,
       coalesce((select jsonb_agg(jsonb_build_object('w', 4, 'base', b.id, 'rarity', t.rar) order by b.id)
                   from game.item_bases b where b.min_level between t.lo and t.hi), '[]'::jsonb) || t.stacks,
       t.nothing, t.rolls
  from (values
    ('loot_zindan_1', 1, 3,  '{"islenmis":80,"nadir":18,"kadim":2}'::jsonb, 90, 1::smallint,
     '[{"w":30,"stack":"demir_parcasi","min":1,"max":2},{"w":25,"stack":"deri_parcasi","min":1,"max":2},
       {"w":20,"stack":"iksir_can_kucuk","min":1,"max":2},{"w":10,"stack":"kemik_tozu","min":1,"max":2}]'::jsonb),
    ('loot_zindan_2', 3, 6,  '{"islenmis":60,"nadir":32,"kadim":8}'::jsonb, 70, 1::smallint,
     '[{"w":30,"stack":"demir_parcasi","min":1,"max":3},{"w":20,"stack":"okult_tozu","min":1,"max":1},
       {"w":20,"stack":"iksir_can_kucuk","min":1,"max":2},{"w":10,"stack":"iksir_can_buyuk","min":1,"max":1}]'::jsonb),
    ('loot_zindan_3', 6, 10, '{"islenmis":40,"nadir":42,"kadim":18}'::jsonb, 55, 2::smallint,
     '[{"w":25,"stack":"demir_parcasi","min":2,"max":4},{"w":20,"stack":"okult_tozu","min":1,"max":2},
       {"w":15,"stack":"iksir_can_buyuk","min":1,"max":1},{"w":8,"stack":"run_isabet","min":1,"max":1},
       {"w":8,"stack":"run_zirh","min":1,"max":1}]'::jsonb),
    ('loot_zindan_4', 7, 10, '{"islenmis":25,"nadir":50,"kadim":25}'::jsonb, 40, 2::smallint,
     '[{"w":25,"stack":"okult_tozu","min":2,"max":3},{"w":20,"stack":"iksir_can_buyuk","min":1,"max":2},
       {"w":10,"stack":"run_isabet","min":1,"max":1},{"w":10,"stack":"run_zirh","min":1,"max":1},
       {"w":8,"stack":"run_kan","min":1,"max":1}]'::jsonb)
  ) as t(id, lo, hi, rar, nothing, rolls, stacks)
on conflict (id) do nothing;

-- Mevcut 1-5. katlar ölçeklenir ve yeni ganimet tablolarına bağlanır; 6-10. katlar eklenir.
do $seed$ begin
if exists (select 1 from game.dungeon_floors) then
update game.dungeon_floors f set hp_pct = v.hp, ac_bonus = v.ac, hit_bonus = v.hit,
       reward = f.reward || jsonb_build_object('loot_table', v.loot)
  from (values (1, 100, 0, 0, 'loot_zindan_1'), (2, 105, 0, 0, 'loot_zindan_1'), (3, 110, 0, 0, 'loot_zindan_2'),
               (4, 115, 0, 1, 'loot_zindan_2'), (5, 120, 1, 1, 'loot_zindan_2')) as v(fl, hp, ac, hit, loot)
 where f.floor = v.fl;

insert into game.dungeon_floors (floor, name, enemy_ids, min_level, reward, hp_pct, ac_bonus, hit_bonus)
select * from (values
  (6::smallint,  'Kemikhane Koridoru',   '{lanetli_nobetci,katakomp_ghulu}'::text[],                  7::smallint,
   '{"xp":640,"gold":[110,180],"loot_table":"loot_zindan_3"}'::jsonb, 120::smallint, 1::smallint, 1::smallint),
  (7::smallint,  'Kan Sunağı',           '{katakomp_ghulu,kan_ayini_rahibi}'::text[],                 8::smallint,
   '{"xp":780,"gold":[130,210],"loot_table":"loot_zindan_3"}'::jsonb, 130::smallint, 1::smallint, 1::smallint),
  (8::smallint,  'Cellatlar Geçidi',     '{cellat,lanetli_nobetci,kan_ayini_rahibi}'::text[],         9::smallint,
   '{"xp":950,"gold":[160,250],"loot_table":"loot_zindan_3"}'::jsonb, 140::smallint, 1::smallint, 2::smallint),
  (9::smallint,  'Mühürlü Kripta',       '{cellat,kan_ayini_rahibi,cellat}'::text[],                  10::smallint,
   '{"xp":1150,"gold":[200,300],"loot_table":"loot_zindan_4"}'::jsonb, 150::smallint, 2::smallint, 2::smallint),
  (10::smallint, 'Kara Baronun Odası',   '{cellat,kara_baron}'::text[],                               10::smallint,
   '{"xp":1500,"gold":[260,400],"loot_table":"loot_zindan_4"}'::jsonb, 160::smallint, 2::smallint, 3::smallint)
) as t(floor, name, enemy_ids, min_level, reward, hp_pct, ac_bonus, hit_bonus)
on conflict (floor) do nothing;
end if; end $seed$;

-- ---------------------------------------------------------------------------
-- Kelle Ödülü şablonları ve tembel dönüşüm
-- ---------------------------------------------------------------------------
create table game.bounty_templates (
  id          text primary key,
  enemy_id    text not null references game.enemies(id),
  kind        text not null,
  title       text not null,
  hint        text not null,
  energy_cost smallint,
  reward      jsonb not null default '{}'::jsonb,
  is_active   boolean not null default true,
  constraint bounty_templates_kind_chk check (kind in ('gunluk', 'haftalik')),
  constraint bounty_templates_reward_chk check (jsonb_typeof(reward) = 'object')
);
alter table game.bounties add column template_id text references game.bounty_templates(id);
create unique index bounties_template_start_uq on game.bounties (template_id, starts_at);

do $seed$ begin
if exists (select 1 from game.enemies where id = 'cadi_morwen') then
insert into game.bounty_templates (id, enemy_id, kind, title, hint, energy_cost, reward) values
  ('kelle_garrik', 'demir_yeminli_garrik', 'gunluk', 'Demir Yeminli Garrik''in Kellesi',
   'Yüksek AC (16): zırhı delen ya da isabet bonusu yüksek hamleler. Düşük WIS kurtarma zarı: lanet ve zihin etkileri tutar.',
   15, '{"xp":300,"gold":[60,100],"loot_table":"loot_elit_1"}'),
  ('kelle_morwen', 'cadi_morwen', 'gunluk', 'Cadı Morwen''in Kellesi',
   'Düşük AC (12) ama zehire bağışık. Ateşe zayıf; CON kurtarma zarı düşük, kanama ve sersem tutar.',
   15, '{"xp":360,"gold":[70,110],"loot_table":"loot_elit_1"}'),
  ('kelle_riva', 'gece_avcisi_riva', 'gunluk', 'Gece Avcısı Riva''nın Kellesi',
   'Çevik: AC 15 ve isabeti yüksek. STR kurtarma zarı düşük; sersemletme ve itme etkileri işe yarar.',
   18, '{"xp":450,"gold":[80,130],"loot_table":"loot_elit_1"}'),
  ('kelle_ulf', 'mezarlik_bekcisi_ulf', 'gunluk', 'Mezarlık Bekçisi Ulf''un Kellesi',
   'Sersemlemeye bağışık, kutsal hasara zayıf. INT kurtarma zarı çok düşük; büyücü hileleri tutar.',
   18, '{"xp":580,"gold":[90,150],"loot_table":"loot_elit_1"}'),
  ('kelle_seraphine', 'kan_rahibesi_seraphine', 'haftalik', 'Kan Rahibesi Seraphine''in Kellesi',
   'Yüksek AC (15). Kutsal ve ateşe zayıf, lanete dirençli. WIS kurtarma zarı çok düşük (−3).',
   25, '{"xp":1400,"gold":[200,320],"loot_table":"loot_elit_2"}'),
  ('kelle_dorn', 'cellat_baskani_dorn', 'haftalik', 'Cellat Başı Dorn''un Kellesi',
   'En yüksek AC (17) ve ağır vuruş. WIS ve CON kurtarma zarları zayıf; sersem ve kanama güvenilir.',
   25, '{"xp":1700,"gold":[240,380],"loot_table":"loot_elit_2"}')
on conflict (id) do nothing;
end if; end $seed$;

-- Günlük (Europe/Istanbul gün başlangıcı) ve haftalık (pazartesi) ilanları yoksa açar.
create function game._bounty_rotate() returns void
language plpgsql set search_path = '' as $$
declare
  v_day  date := (now() at time zone 'Europe/Istanbul')::date;
  v_week date := date_trunc('week', now() at time zone 'Europe/Istanbul')::date;
begin
  perform pg_advisory_xact_lock(hashtext('ig_bounty_rotate'));
  insert into game.bounties (enemy_id, kind, title, hint, starts_at, ends_at, energy_cost, reward, template_id)
  select t.enemy_id, t.kind, t.title, t.hint,
         v_day::timestamp at time zone 'Europe/Istanbul', (v_day + 1)::timestamp at time zone 'Europe/Istanbul',
         t.energy_cost, t.reward, t.id
    from game.bounty_templates t
   where t.kind = 'gunluk' and t.is_active
   order by md5(t.id || v_day::text)
   limit game._cfg_int('bounty_daily_count')
  on conflict (template_id, starts_at) do nothing;
  insert into game.bounties (enemy_id, kind, title, hint, starts_at, ends_at, energy_cost, reward, template_id)
  select t.enemy_id, t.kind, t.title, t.hint,
         v_week::timestamp at time zone 'Europe/Istanbul', (v_week + 7)::timestamp at time zone 'Europe/Istanbul',
         t.energy_cost, t.reward, t.id
    from game.bounty_templates t
   where t.kind = 'haftalik' and t.is_active
   order by md5(t.id || v_week::text)
   limit game._cfg_int('bounty_weekly_count')
  on conflict (template_id, starts_at) do nothing;
end $$;

-- ---------------------------------------------------------------------------
-- Dünya Boss'u: tembel doğuş, süresi dolanları kapatma, otomatik ödül + Tellal duyurusu
-- ---------------------------------------------------------------------------
-- Boss düşünce (son vuruşun hasar satırı da yazıldıktan sonra) ödüller dağıtılır ve duyuru açılır.
create function game._boss_defeated_trg() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from game.world_bosses b
              where b.id = new.boss_id and b.status = 'dusuruldu' and b.finalized_at is null) then
    perform game.svc_boss_finalize(new.boss_id);
  end if;
  return null;
end $$;
create trigger world_boss_damage_defeated
  after insert or update on game.world_boss_damage
  for each row execute function game._boss_defeated_trg();

create function game._boss_rotate() returns void
language plpgsql set search_path = '' as $$
declare
  v_cycle jsonb := game._cfg('world_boss_cycle');
  v_n     integer;
  v_e     jsonb;
  v_last  timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('ig_boss_rotate'));
  perform game.svc_boss_expire_due();
  if exists (select 1 from game.world_bosses b where b.status = 'aktif' and b.ends_at > now() and b.hp > 0) then
    return;
  end if;
  if jsonb_typeof(v_cycle) <> 'array' or jsonb_array_length(v_cycle) = 0 then
    return;
  end if;
  select max(coalesce(b.defeated_at, b.ends_at)), count(*) into v_last, v_n from game.world_bosses b;
  if v_last is not null and now() < v_last + make_interval(hours => game._cfg_int('world_boss_gap_hours')) then
    return;
  end if;
  v_e := v_cycle -> (v_n % jsonb_array_length(v_cycle));
  perform game.svc_boss_spawn(v_e ->> 'enemy', (v_e ->> 'hp')::bigint, (v_e ->> 'hours')::integer,
                              game._cfg('world_boss_rewards'), v_e ->> 'name');
end $$;

-- ---------------------------------------------------------------------------
-- Okuma yardımcıları
-- ---------------------------------------------------------------------------
create function game._enemy_card(p_enemy text, p_hp_pct integer default 100, p_ac integer default 0) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
           'id', e.id, 'name', e.name, 'title', e.title, 'kind', e.kind, 'level', e.level,
           'ac', e.ac + coalesce(p_ac, 0), 'hp', greatest(1, round(e.hp * coalesce(p_hp_pct, 100) / 100.0)::integer),
           'weak', coalesce(e.traits -> 'weak', '[]'::jsonb), 'resist', coalesce(e.traits -> 'resist', '[]'::jsonb),
           'immune', coalesce(e.traits -> 'immune', '[]'::jsonb), 'save', coalesce(e.traits -> 'save', '{}'::jsonb))
    from game.enemies e where e.id = p_enemy
$$;

-- Ganimet tablosunun herkese gösterilebilir özeti (tablo satırları gizli kalır).
create function game._drop_preview(p_table text) returns jsonb
language sql stable set search_path = '' as $$
  select case when t.id is null then null else jsonb_build_object(
    'table', t.id, 'rolls', t.rolls,
    'item_pct', round(100.0 * coalesce(i.w, 0) / nullif(coalesce(i.w, 0) + coalesce(s.w, 0) + t.nothing_w, 0), 1),
    'rarity', coalesce(r.pct, '{}'::jsonb)) end
    from (select 1) d
    left join game.loot_tables t on t.id = p_table
    left join lateral (select sum((x ->> 'w')::numeric) as w from jsonb_array_elements(coalesce(t.entries, '[]')) x where x ? 'base') i on true
    left join lateral (select sum((x ->> 'w')::numeric) as w from jsonb_array_elements(coalesce(t.entries, '[]')) x where not (x ? 'base')) s on true
    left join lateral (
      select jsonb_object_agg(k.key, round(100 * k.val::numeric / nullif(tot.s, 0), 1)) as pct
        from (select x -> 'rarity' as rw from jsonb_array_elements(coalesce(t.entries, '[]')) x where x ? 'base' limit 1) f,
             lateral jsonb_each_text(f.rw) as k(key, val),
             lateral (select sum(v.val::numeric) as s from jsonb_each_text(f.rw) v(key, val)) tot
    ) r on true
$$;

-- ---------------------------------------------------------------------------
-- İstemci RPC'leri
-- ---------------------------------------------------------------------------
-- Solo Zindan: bilet havuzu, en yüksek kat, katların önizlemesi.
create function game.dungeon_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   game.characters;
  v_t    record;
  v_max  integer := game._cfg_int('dungeon_ticket_max');
  v_secs integer := game._cfg_int('dungeon_ticket_seconds');
begin
  v_me := game._me(false);
  select * into v_t from game._regen(v_me.dungeon_tickets, v_me.dungeon_at, v_max, v_secs);
  return jsonb_build_object(
    'tickets', v_t.val, 'ticket_max', v_max, 'ticket_seconds', v_secs,
    'next_ticket_at', case when v_t.val < v_max then v_t.at + make_interval(secs => v_secs) end,
    'highest_floor', v_me.dungeon_floor,
    'level', v_me.level,
    'floors', coalesce((
      select jsonb_agg(jsonb_build_object(
               'floor', f.floor, 'name', f.name, 'min_level', f.min_level,
               'cleared', f.floor <= v_me.dungeon_floor,
               'locked', f.floor > v_me.dungeon_floor + 1 or v_me.level < f.min_level,
               'lock_reason', case when f.floor > v_me.dungeon_floor + 1 then 'kat'
                                   when v_me.level < f.min_level then 'seviye' end,
               'scale', jsonb_build_object('hp_pct', f.hp_pct, 'ac_bonus', f.ac_bonus, 'hit_bonus', f.hit_bonus),
               'enemies', (select jsonb_agg(game._enemy_card(w.eid, f.hp_pct, f.ac_bonus) order by w.ord)
                             from unnest(f.enemy_ids) with ordinality as w(eid, ord)),
               'reward', jsonb_build_object('xp', f.reward -> 'xp', 'gold', f.reward -> 'gold',
                                            'drops', game._drop_preview(f.reward ->> 'loot_table')))
             order by f.floor)
        from game.dungeon_floors f), '[]'::jsonb));
end $$;

-- Kelle Ödülü Panosu: aktif günlük + haftalık isimli hedefler (yoksa üretilir).
create function game.bounty_board() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me(false);
  perform game._bounty_rotate();
  return jsonb_build_object(
    'energy_default', game._cfg_int('bounty_energy_cost'),
    'bounties', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', b.id, 'kind', b.kind, 'title', b.title, 'hint', b.hint,
               'starts_at', b.starts_at, 'ends_at', b.ends_at,
               'energy', coalesce(b.energy_cost, game._cfg_int('bounty_energy_cost')),
               'claimed', exists (select 1 from game.bounty_claims c where c.bounty_id = b.id and c.char_id = v_me.id),
               'enemy', game._enemy_card(b.enemy_id),
               'reward', jsonb_build_object('xp', b.reward -> 'xp', 'gold', b.reward -> 'gold',
                                            'drops', game._drop_preview(b.reward ->> 'loot_table')))
             order by b.kind, b.ends_at, b.title)
        from game.bounties b
       where b.starts_at <= now() and b.ends_at > now()), '[]'::jsonb));
end $$;

-- Dünya Boss'u: güncel (ya da en son biten) boss, kendi hasarın ve sıralama.
create function game.boss_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   game.characters;
  v_b    game.world_bosses;
  v_mine record;
  v_rank integer;
begin
  v_me := game._me(false);
  perform game._boss_rotate();
  select * into v_b from game.world_bosses
   order by (status = 'aktif' and ends_at > now()) desc, starts_at desc limit 1;
  if not found then
    return jsonb_build_object('boss', null, 'energy_cost', game._cfg_int('boss_energy_cost'));
  end if;
  select d.damage, d.hits into v_mine from game.world_boss_damage d where d.boss_id = v_b.id and d.char_id = v_me.id;
  if found then
    select count(*) + 1 into v_rank from game.world_boss_damage d where d.boss_id = v_b.id and d.damage > v_mine.damage;
  end if;
  return jsonb_build_object(
    'energy_cost', game._cfg_int('boss_energy_cost'),
    'boss', jsonb_build_object(
      'id', v_b.id, 'name', v_b.name, 'enemy', game._enemy_card(v_b.enemy_id),
      'max_hp', v_b.max_hp, 'hp', v_b.hp,
      'status', case when v_b.status = 'aktif' and v_b.ends_at <= now() then 'kacti' else v_b.status end,
      'open', v_b.status = 'aktif' and v_b.ends_at > now() and v_b.hp > 0,
      'starts_at', v_b.starts_at, 'ends_at', v_b.ends_at, 'defeated_at', v_b.defeated_at,
      'last_hit', (select ch.name from game.characters ch where ch.id = v_b.last_hit_char),
      'participants', (select count(*) from game.world_boss_damage d where d.boss_id = v_b.id),
      'rewards', v_b.rewards),
    'mine', case when v_mine.damage is null then null
                 else jsonb_build_object('damage', v_mine.damage, 'hits', v_mine.hits, 'rank', v_rank) end,
    'leaderboard', game.boss_leaderboard(v_b.id, 20));
end $$;

-- ---------------------------------------------------------------------------
-- Savaş başlatma: zindan katı ölçeklemesi (yalnızca zindan dalı değişti; geri kalanı migrasyon 06 ile aynı)
-- ---------------------------------------------------------------------------
create or replace function game.svc_battle_start(p_user uuid, p_kind game.battle_kind, p_ref text,
                                      p_mode text default 'gambit', p_opponent uuid default null,
                                      p_engine text default '0') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me     game.characters;
  v_opp    game.characters;
  v_con    record;
  v_floor  game.dungeon_floors;
  v_boss   record;
  v_bounty record;
  v_mode   text := coalesce(p_mode, 'gambit');
  v_enemy  text;
  v_ref    text := p_ref;
  v_def    uuid;
  v_ctx    jsonb := '{}'::jsonb;
  v_snap   jsonb;
  v_seed   bigint;
  v_id     uuid;
begin
  v_me := game._char_for_user(p_user, true);
  if v_mode not in ('canli', 'gambit') then
    raise exception 'IG_MODE: Mod canli ya da gambit olmalı.' using errcode = 'P0001';
  end if;
  if p_kind in ('arena', 'cemiyet_savasi') and v_mode <> 'gambit' then
    raise exception 'IG_MODE: PvP savaşları yalnızca Taktik Planı ile çözülür.' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.night_watch where owner_id = v_me.id) then
    raise exception 'IG_ON_WATCH: Gece Nöbetindeyken savaşa çıkılamaz.' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.battles where attacker_id = v_me.id and status = 'devam') then
    raise exception 'IG_BATTLE_OPEN: Önce açık savaşını bitir.' using errcode = 'P0001';
  end if;

  case p_kind
    when 'kontrat' then
      select d.*, r.is_open as region_open, r.unlock_level as region_level into v_con
        from game.contract_defs d join game.regions r on r.id = d.region_id
       where d.id = p_ref and d.is_active;
      if not found then
        raise exception 'IG_CONTRACT: Kontrat bulunamadı.' using errcode = 'P0001';
      end if;
      if not v_con.region_open or v_me.level < greatest(v_con.min_level, v_con.region_level) then
        raise exception 'IG_LEVEL: Bu kontrat için seviyen ya da bölgen yetersiz.' using errcode = 'P0001';
      end if;
      perform game._spend_energy(v_me.id, v_con.energy_cost);
      v_enemy := v_con.enemy_id;
      v_ctx := jsonb_build_object('contract', jsonb_build_object(
                 'id', v_con.id, 'name', v_con.name, 'intro', v_con.intro, 'skill_check', v_con.skill_check));

    when 'zindan' then
      if p_ref is null or p_ref !~ '^[0-9]{1,4}$' then
        raise exception 'IG_FLOOR: Geçersiz kat.' using errcode = 'P0001';
      end if;
      select * into v_floor from game.dungeon_floors where floor = p_ref::smallint;
      if not found then
        raise exception 'IG_FLOOR: Kat bulunamadı.' using errcode = 'P0001';
      end if;
      if v_floor.floor > v_me.dungeon_floor + 1 or v_me.level < v_floor.min_level then
        raise exception 'IG_FLOOR: Bu kata henüz inemezsin.' using errcode = 'P0001';
      end if;
      perform game._spend_ticket(v_me.id, 'zindan');
      v_enemy := v_floor.enemy_ids[1];
      v_ctx := jsonb_build_object('floor', v_floor.floor, 'waves', (
                 select jsonb_agg(game._scale_enemy(game._enemy_snapshot(w.eid), v_floor.hp_pct,
                                                    v_floor.ac_bonus, v_floor.hit_bonus) order by w.ord)
                   from unnest(v_floor.enemy_ids) with ordinality as w(eid, ord)));

    when 'arena' then
      select * into v_opp from game.characters where id = p_opponent;
      if not found or v_opp.id = v_me.id or not game._user_can_play(v_opp.user_id) then
        raise exception 'IG_OPPONENT: Bu rakiple düello yapılamaz.' using errcode = 'P0001';
      end if;
      perform game._spend_ticket(v_me.id, 'arena');
      v_def := v_opp.id;
      v_ref := null;

    when 'boss' then
      select * into v_boss from game.world_bosses where id = game._uuid(p_ref);
      if not found or v_boss.status <> 'aktif' or now() not between v_boss.starts_at and v_boss.ends_at
         or v_boss.hp <= 0 then
        raise exception 'IG_BOSS: Bu Dünya Boss''u şu an saldırıya açık değil.' using errcode = 'P0001';
      end if;
      perform game._spend_energy(v_me.id, game._cfg_int('boss_energy_cost'));
      v_enemy := v_boss.enemy_id;
      v_ctx := jsonb_build_object('boss', jsonb_build_object(
                 'id', v_boss.id, 'name', v_boss.name, 'hp', v_boss.hp, 'max_hp', v_boss.max_hp));

    when 'kelle' then
      select * into v_bounty from game.bounties where id = game._uuid(p_ref);
      if not found or now() not between v_bounty.starts_at and v_bounty.ends_at then
        raise exception 'IG_BOUNTY: Bu kelle ilanı geçerli değil.' using errcode = 'P0001';
      end if;
      if exists (select 1 from game.bounty_claims where bounty_id = v_bounty.id and char_id = v_me.id) then
        raise exception 'IG_BOUNTY: Bu kelleyi zaten aldın.' using errcode = 'P0001';
      end if;
      perform game._spend_energy(v_me.id, coalesce(v_bounty.energy_cost, game._cfg_int('bounty_energy_cost')));
      v_enemy := v_bounty.enemy_id;
      v_ctx := jsonb_build_object('bounty', jsonb_build_object(
                 'id', v_bounty.id, 'title', v_bounty.title, 'hint', v_bounty.hint));

    else
      raise exception 'IG_NOT_YET: Bu savaş türü henüz açılmadı.' using errcode = 'P0001';
  end case;

  v_snap := jsonb_build_object(
    'rules',    game._battle_rules(),
    'attacker', game._combatant(v_me.id, case when p_kind in ('arena', 'cemiyet_savasi') then 'pvp' else 'pve' end),
    'defender', case when v_def is not null then game._combatant(v_def, 'pvp')
                     else game._enemy_snapshot(v_enemy) end,
    'context',  v_ctx);
  v_seed := game._rand_seed();

  insert into game.battles (kind, mode, attacker_id, defender_id, enemy_id, ref_id, engine_version, snapshot)
  values (p_kind, v_mode, v_me.id, v_def, v_enemy, v_ref, left(coalesce(p_engine, '0'), 20), v_snap)
  returning id into v_id;
  insert into game.battle_seeds (battle_id, seed) values (v_id, v_seed);

  return jsonb_build_object('battle_id', v_id, 'version', 0, 'seed', v_seed,
                            'kind', p_kind, 'mode', v_mode, 'snapshot', v_snap);
end $$;

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler
-- ---------------------------------------------------------------------------
alter table game.bounty_templates enable row level security;   -- istemciye kapalı (politika yok)

revoke execute on all functions in schema game from public;
grant execute on function
  game.dungeon_overview(),
  game.bounty_board(),
  game.boss_overview()
to authenticated;
