-- Interregnum 22 · Cemiyet Konakları (Lonca Sistemi): liste/genel bakış RPC'leri, bina etkileri, haftalık
-- Cemiyet Baskını (PvE), Cemiyet Savaşları (eleme zinciri) ve malikaneforum.tr köprüsü.
--
-- DURUM: 2026-12-16 kullanıcı onayıyla canlıya uygulandı (Frankfurt, sürüm 20261216203417; ardından 22b düzeltmesi
-- 20261216203615 beş işlevi bu dosyadaki hâline eşitledi: _raid_damage, _war_finish, _war_record, svc_war_next,
-- svc_battle_commit). Edge Function "battle" sürüm 2 dağıtıldı; işlev gövdesi özetleri yerel testle eşleşti.
-- Yalnızca game şemasına dokunur (public/forum tabloları ve malikane-media kovası değil; forum yalnızca
-- mevcut Şehir Tellalı köprüsüyle yazılır). Hiçbir tablo silinmez.
--
-- Zaten var olanlar (migrasyon 08): cemiyet kurma/başvuru/rütbe/kasa/bina yükseltme/forum bağlantısı, üye kapasitesi
-- (10 + Ana Konak × 2, en çok 30), haftalık baskın ve savaş tabloları. Bu migrasyon şunları ekler:
--   * guild_browse (liste + arama), guild_overview (konak, binalar, bonuslar, üyeler, başvurular, kasa defteri),
--     guild_topic_candidates (forum diplomasi konusu seçimi).
--   * Bina etkileri: Kütüphane haftalık ek yeniden atış (yetenek zarı), Simya Mahzeni iksir etkisi (_combatant),
--     Savaş Odası baskın katı ve ödül artışı + savaş kadrosu sınırı.
--   * Cemiyet Baskını: kat başına ortak boss canı (üye sayısıyla ölçeklenir), savaş türü 'baskin',
--     günlük vuruş sınırı, kat temizlenince kasa + katılımcı ödülü.
--   * Cemiyet Savaşı: kadro (hazırlık süresinde katıl/ayrıl), düşükten yükseğe eleme zinciri; kazanan kalan canıyla
--     sonraki rakibe çıkar; her maç svc_battle_* hattından geçer, günlük arşivlenir; sonuçta kasa ödülü + Tellal duyurusu.
--   * Sunucu işlevleri svc_war_next / _war_record (Edge Function "battle", action "war").

-- ---------------------------------------------------------------------------
-- Yapılandırma
-- ---------------------------------------------------------------------------
insert into game.config (key, value, note) values
  ('guild_raid_floor_hp',      '[1200,1800,2600,3600,4800,6200,7800,9600,11800,14400]', 'Baskın kat canı (10 üyelik cemiyet için; üye sayısına göre ölçeklenir)'),
  ('guild_raid_floor_gold',    '[600,900,1300,1800,2400,3100,3900,4800,5900,7200]',      'Kat temizlenince kasaya giren altın'),
  ('guild_raid_energy_cost',   '15',   'Baskın vuruşu enerji maliyeti'),
  ('guild_raid_daily_hits',    '3',    'Üye başına günlük baskın vuruşu'),
  ('guild_raid_member_pct',    '10',   'Kat/savaş ödülünün katılımcılara kişi başı dağıtılan yüzdesi'),
  ('guild_savas_reward_pct',   '5',    'Savaş Odası seviyesi başına baskın/savaş ödülü +%'),
  ('guild_mahzen_potion_pct',  '3',    'Simya Mahzeni seviyesi başına savaşta iksir etkisi +%'),
  ('guild_war_prep_hours',     '12',   'Cemiyet Savaşı hazırlık süresi (saat)'),
  ('guild_war_roster_base',    '5',    'Savaş kadrosu: taban kişi (Savaş Odası seviyesi başına +1, en çok 15)'),
  ('guild_war_reward_gold',    '4000', 'Savaşı kazanan cemiyetin kasasına giren altın')
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Tablolar (istemciye doğrudan kapalı; RPC ile okunur)
-- ---------------------------------------------------------------------------
create table game.guild_raid_hits (
  raid_id   uuid not null references game.guild_raids(id) on delete cascade,
  char_id   uuid not null references game.characters(id) on delete cascade,
  damage    bigint not null default 0,
  hits      integer not null default 0,
  last_hit_at timestamptz not null default now(),
  primary key (raid_id, char_id),
  constraint guild_raid_hits_chk check (damage >= 0 and hits >= 0)
);
create table game.guild_raid_daily (
  char_id uuid not null references game.characters(id) on delete cascade,
  day     date not null,
  hits    integer not null default 0,
  primary key (char_id, day)
);
create table game.guild_weekly_use (
  char_id    uuid not null references game.characters(id) on delete cascade,
  week_start date not null,
  rerolls    integer not null default 0,
  primary key (char_id, week_start)
);
create table game.guild_war_roster (
  war_id    uuid not null references game.guild_wars(id) on delete cascade,
  char_id   uuid not null references game.characters(id) on delete cascade,
  guild_id  uuid not null references game.guilds(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (war_id, char_id)
);
create index guild_war_roster_guild_idx on game.guild_war_roster (war_id, guild_id);
alter table game.guild_raid_hits  enable row level security;
alter table game.guild_raid_daily enable row level security;
alter table game.guild_weekly_use enable row level security;
alter table game.guild_war_roster enable row level security;

-- ---------------------------------------------------------------------------
-- Yardımcılar
-- ---------------------------------------------------------------------------
-- Hafta başı (Pazartesi, İstanbul saati).
create function game._guild_week() returns date
language sql stable set search_path = '' as $$
  select date_trunc('week', now() at time zone 'Europe/Istanbul')::date
$$;

-- Kütüphane & Arşiv: haftalık ek yetenek zarı yeniden atışı (Sv.1+ → 1, Sv.6+ → 2).
create function game._guild_reroll_cap(p_lv integer) returns integer
language sql immutable set search_path = '' as $$
  select case when p_lv >= 6 then 2 when p_lv >= 1 then 1 else 0 end
$$;

-- Savaş Odası: baskın/savaş ödül çarpanı (%).
create function game._guild_savas_pct(p_lv integer) returns numeric
language sql stable set search_path = '' as $$
  select coalesce(p_lv, 0) * game._cfg_num('guild_savas_reward_pct')
$$;

-- Savaş kadrosu sınırı.
create function game._guild_war_cap(p_lv integer) returns integer
language sql stable set search_path = '' as $$
  select least(15, game._cfg_int('guild_war_roster_base') + coalesce(p_lv, 0))
$$;

-- Savaş anlık görüntüsü: cemiyet bonusları (Kütüphane yeniden atış hakkı, Mahzen iksir etkisi). Yalnızca
-- `guild` nesnesi genişledi; geri kalanı migrasyon 19 ile aynı.
create or replace function game._combatant(p_char uuid, p_context text) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  return (
    select jsonb_build_object(
      'type', 'karakter', 'id', ch.id, 'name', ch.name, 'class', ch.class_id, 'level', ch.level,
      'stats', jsonb_build_object('str', ch.str, 'dex', ch.dex, 'con', ch.con,
                                  'int', ch.int, 'wis', ch.wis, 'cha', ch.cha),
      'hit_die', cl.hit_die,
      'passive', cl.passive_key,
      'abilities', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'cooldown', a.cooldown, 'effect', a.effect)
                         order by a.sort, a.id)
          from game.abilities a
         where a.class_id = ch.class_id and a.unlock_level <= ch.level), '[]'::jsonb),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', i.id, 'slot', i.slot, 'rarity', i.rarity, 'upgrade', i.upgrade,
                 'affixes', i.affixes || game._upgrade_affixes(i.slot, b.is_shield, i.upgrade), 'legendary', lp.rule_key, 'socket', sd.effect,
                 'base', jsonb_build_object('id', b.id, 'armor_weight', b.armor_weight, 'base_ac', b.base_ac,
                                            'is_shield', b.is_shield, 'damage_dice', b.damage_dice,
                                            'damage_stat', b.damage_stat, 'two_handed', b.two_handed))
                 order by i.slot)
          from game.items i
          join game.item_bases b on b.id = i.base_id
          left join game.legendary_passives lp on lp.id = i.legendary_id
          left join game.stack_defs sd on sd.id = i.socket_id
         where i.owner_id = ch.id and i.equipped), '[]'::jsonb),
      'gambit', coalesce((select g.rules from game.gambits g
                           where g.owner_id = ch.id and g.context = p_context), '[]'::jsonb),
      'belt', coalesce((
        select jsonb_agg(jsonb_build_object('pos', bl.pos, 'id', bl.def_id,
                                            'qty', coalesce(st.qty, 0), 'effect', d.effect)
                         order by bl.pos)
          from game.belt bl
          join game.stack_defs d on d.id = bl.def_id
          left join game.stacks st on st.owner_id = bl.owner_id and st.def_id = bl.def_id
         where bl.owner_id = ch.id
           and exists (select 1 from game.items k
                        where k.owner_id = ch.id and k.equipped and k.slot = 'iksir_kemeri')), '[]'::jsonb),
      'guild', (select jsonb_build_object(
                         'kutuphane', gu.lv_kutuphane, 'mahzen', gu.lv_mahzen, 'savas_odasi', gu.lv_savas_odasi,
                         'potion_pct', gu.lv_mahzen * game._cfg_int('guild_mahzen_potion_pct'),
                         'reroll', greatest(game._guild_reroll_cap(gu.lv_kutuphane) - coalesce((
                                     select w.rerolls from game.guild_weekly_use w
                                      where w.char_id = ch.id and w.week_start = game._guild_week()), 0), 0))
                  from game.guild_members m join game.guilds gu on gu.id = m.guild_id
                 where m.char_id = ch.id))
      from game.characters ch
      join game.classes cl on cl.id = ch.class_id
     where ch.id = p_char);
end $$;

-- ---------------------------------------------------------------------------
-- Liste, genel bakış, forum konusu adayları
-- ---------------------------------------------------------------------------
create function game.guild_browse(p_query text default null, p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_q text := nullif(btrim(coalesce(p_query, '')), '');
begin
  v_me := game._me(false);
  return jsonb_build_object(
    'total', (select count(*) from game.guilds g
               where v_q is null or g.name ilike '%' || v_q || '%' or g.tag ilike '%' || upper(v_q) || '%'),
    'guilds', coalesce((
      select jsonb_agg(x.j order by x.members desc, x.name)
        from (select g.name, (select count(*) from game.guild_members m where m.guild_id = g.id) as members,
                     jsonb_build_object(
                       'id', g.id, 'name', g.name, 'tag', g.tag, 'description', g.description, 'emblem_path', g.emblem_path,
                       'members', (select count(*) from game.guild_members m where m.guild_id = g.id),
                       'capacity', game._guild_capacity(g.lv_konak), 'lv_konak', g.lv_konak,
                       'leader', (select c.name from game.guild_members m join game.characters c on c.id = m.char_id
                                   where m.guild_id = g.id and m.rank = 'ustat'),
                       'applied', exists (select 1 from game.guild_applications a
                                           where a.guild_id = g.id and a.char_id = v_me.id)) as j
                from game.guilds g
               where v_q is null or g.name ilike '%' || v_q || '%' or g.tag ilike '%' || upper(v_q) || '%'
               order by 2 desc, g.name
               offset greatest(coalesce(p_offset, 0), 0) limit 20) x), '[]'::jsonb),
    'my_applications', (select count(*) from game.guild_applications a where a.char_id = v_me.id),
    'max_applications', game._cfg_int('guild_max_applications'),
    'found', jsonb_build_object('level', game._cfg_int('guild_found_level'), 'gold', game._cfg_int('guild_found_gold'),
                                'my_level', v_me.level, 'my_gold', v_me.gold),
    'in_guild', exists (select 1 from game.guild_members m where m.char_id = v_me.id));
end $$;

create function game.guild_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me game.characters; v_m game.guild_members; v_g game.guilds;
  v_costs jsonb := game._cfg('guild_building_costs'); v_max integer := game._cfg_int('guild_building_max');
  v_week date := game._guild_week(); v_used integer;
begin
  v_me := game._me(false);
  select * into v_m from game.guild_members where char_id = v_me.id;
  if not found then
    return jsonb_build_object('guild', null);
  end if;
  select * into v_g from game.guilds where id = v_m.guild_id;
  select coalesce(w.rerolls, 0) into v_used from game.guild_weekly_use w where w.char_id = v_me.id and w.week_start = v_week;
  v_used := coalesce(v_used, 0);
  return jsonb_build_object(
    'guild', jsonb_build_object(
      'id', v_g.id, 'name', v_g.name, 'tag', v_g.tag, 'description', v_g.description, 'emblem_path', v_g.emblem_path,
      'treasury', v_g.treasury, 'created_at', v_g.created_at,
      'members', (select count(*) from game.guild_members m where m.guild_id = v_g.id),
      'capacity', game._guild_capacity(v_g.lv_konak),
      'forum_topic', (select jsonb_build_object('id', t.id, 'title', t.title) from public.topics t where t.id = v_g.forum_topic_id)),
    'my_rank', v_m.rank,
    'my_gold', v_me.gold,
    'buildings', jsonb_build_array(
      jsonb_build_object('id', 'konak', 'name', 'Ana Konak', 'level', v_g.lv_konak, 'max', v_max,
        'next_cost', case when v_g.lv_konak < v_max then (v_costs ->> v_g.lv_konak)::bigint end,
        'effect', 'Kapasite ' || game._guild_capacity(v_g.lv_konak) || ' (her seviye +' || game._cfg_int('guild_capacity_per_konak') || '); diğer binaların seviye sınırı'),
      jsonb_build_object('id', 'kutuphane', 'name', 'Kütüphane & Arşiv', 'level', v_g.lv_kutuphane, 'max', v_max,
        'next_cost', case when v_g.lv_kutuphane < v_max and v_g.lv_kutuphane < v_g.lv_konak then (v_costs ->> v_g.lv_kutuphane)::bigint end,
        'effect', 'Kontrat/zindan XP +%' || (v_g.lv_kutuphane * game._cfg_num('guild_kutuphane_xp_pct'))
                  || '; haftalık ek yetenek zarı yeniden atışı: ' || game._guild_reroll_cap(v_g.lv_kutuphane)),
      jsonb_build_object('id', 'mahzen', 'name', 'Simya Mahzeni', 'level', v_g.lv_mahzen, 'max', v_max,
        'next_cost', case when v_g.lv_mahzen < v_max and v_g.lv_mahzen < v_g.lv_konak then (v_costs ->> v_g.lv_mahzen)::bigint end,
        'effect', 'Savaşta iksir etkisi +%' || (v_g.lv_mahzen * game._cfg_int('guild_mahzen_potion_pct'))
                  || '; Gece Nöbeti materyal şansı +' || (v_g.lv_mahzen * game._cfg_int('guild_mahzen_watch_pct')) || ' puan'),
      jsonb_build_object('id', 'savas_odasi', 'name', 'Savaş Odası', 'level', v_g.lv_savas_odasi, 'max', v_max,
        'next_cost', case when v_g.lv_savas_odasi < v_max and v_g.lv_savas_odasi < v_g.lv_konak then (v_costs ->> v_g.lv_savas_odasi)::bigint end,
        'effect', case when v_g.lv_savas_odasi = 0 then 'Baskın ve savaşa katılım hakkı için Sv.1 gerekir'
                       else 'Baskın ' || least(10, 5 + (v_g.lv_savas_odasi + 1) / 2) || ' kat; savaş kadrosu '
                            || game._guild_war_cap(v_g.lv_savas_odasi) || '; ödül +%' || game._guild_savas_pct(v_g.lv_savas_odasi) end)),
    'bonuses', jsonb_build_object(
      'xp_pct', v_g.lv_kutuphane * game._cfg_num('guild_kutuphane_xp_pct'),
      'reroll_cap', game._guild_reroll_cap(v_g.lv_kutuphane), 'reroll_left', greatest(game._guild_reroll_cap(v_g.lv_kutuphane) - v_used, 0),
      'potion_pct', v_g.lv_mahzen * game._cfg_int('guild_mahzen_potion_pct'),
      'watch_pct', v_g.lv_mahzen * game._cfg_int('guild_mahzen_watch_pct'),
      'reward_pct', game._guild_savas_pct(v_g.lv_savas_odasi)),
    'members', game.guild_roster(v_g.id),
    'applications', case when v_m.rank >= 'kahya' then coalesce((
        select jsonb_agg(jsonb_build_object('char_id', c.id, 'name', c.name, 'class', c.class_id, 'level', c.level,
                                            'message', a.message, 'created_at', a.created_at) order by a.created_at)
          from game.guild_applications a join game.characters c on c.id = a.char_id
         where a.guild_id = v_g.id), '[]'::jsonb) else '[]'::jsonb end,
    'ledger', case when v_m.rank >= 'kidemli' then coalesce((
        select jsonb_agg(jsonb_build_object('delta', l.delta, 'balance', l.balance, 'reason', l.reason,
                                            'actor', (select c.name from game.characters c where c.id = l.actor_id),
                                            'at', l.created_at) order by l.id desc)
          from (select * from game.ledger where guild_id = v_g.id order by id desc limit 15) l), '[]'::jsonb)
        else '[]'::jsonb end);
end $$;

-- Üstat/Kâhya forum diplomasi konusunu seçerken: üyelerin son açtığı konular.
create function game.guild_topic_candidates() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members;
begin
  v_me := game._me(false);
  select * into v_m from game.guild_members where char_id = v_me.id;
  if not found or v_m.rank < 'kahya' then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'author', c.name, 'created_at', t.created_at)
                     order by t.created_at desc)
      from (select t0.* from public.topics t0
             where t0.author_id in (select ch.user_id from game.guild_members gm
                                      join game.characters ch on ch.id = gm.char_id where gm.guild_id = v_m.guild_id)
             order by t0.created_at desc limit 20) t
      join game.characters c on c.user_id = t.author_id), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Cemiyet Baskını (PvE)
-- ---------------------------------------------------------------------------
create function game._raid_floor_hp(p_floor integer, p_members integer) returns bigint
language sql stable set search_path = '' as $$
  select round((game._cfg('guild_raid_floor_hp') ->> (least(greatest(p_floor, 1), 10) - 1))::numeric
               * greatest(p_members, 5) / 10)::bigint
$$;

create function game._raid_boss_enemy(p_floor integer) returns text
language sql stable set search_path = '' as $$
  select f.enemy_ids[array_length(f.enemy_ids, 1)] from game.dungeon_floors f
   where f.floor = least(greatest(p_floor, 1), 10)
$$;

-- Bu haftanın baskını: yoksa açar (üye sayısına göre kat canı).
create function game._raid_ensure(p_guild uuid) returns game.guild_raids
language plpgsql set search_path = '' as $$
declare v_r game.guild_raids; v_g game.guilds; v_n integer;
begin
  select * into v_r from game.guild_raids where guild_id = p_guild and week_start = game._guild_week();
  if found then
    return v_r;
  end if;
  select * into v_g from game.guilds where id = p_guild;
  select count(*) into v_n from game.guild_members where guild_id = p_guild;
  insert into game.guild_raids (guild_id, week_start, max_floor, state)
  values (p_guild, game._guild_week(), least(10, 5 + (v_g.lv_savas_odasi + 1) / 2),
          jsonb_build_object('hp', game._raid_floor_hp(1, v_n), 'max', game._raid_floor_hp(1, v_n), 'cleared', '[]'::jsonb))
  on conflict (guild_id, week_start) do nothing;
  select * into v_r from game.guild_raids where guild_id = p_guild and week_start = game._guild_week();
  return v_r;
end $$;

create function game.guild_raid_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me game.characters; v_m game.guild_members; v_g game.guilds; v_r game.guild_raids;
  v_floor integer; v_hits integer; v_cap integer := game._cfg_int('guild_raid_daily_hits');
  v_today date := (now() at time zone 'Europe/Istanbul')::date; v_done boolean; v_why text;
begin
  v_me := game._me(false);
  select * into v_m from game.guild_members where char_id = v_me.id;
  if not found then
    raise exception 'IG_NO_GUILD: Bir cemiyete üye değilsin.' using errcode = 'P0001';
  end if;
  select * into v_g from game.guilds where id = v_m.guild_id;
  v_r := game._raid_ensure(v_g.id);
  v_done := v_r.floor_reached >= v_r.max_floor;
  v_floor := least(v_r.floor_reached + 1, v_r.max_floor);
  select coalesce(d.hits, 0) into v_hits from game.guild_raid_daily d where d.char_id = v_me.id and d.day = v_today;
  v_hits := coalesce(v_hits, 0);
  v_why := case when v_g.lv_savas_odasi < 1 then 'Baskına katılmak için Savaş Odası Sv.1 gerekir.'
                when v_done then 'Bu haftaki baskın tamamlandı.'
                when v_hits >= v_cap then 'Bugünkü vuruş hakkın bitti.' end;
  return jsonb_build_object(
    'raid', jsonb_build_object(
      'id', v_r.id, 'week_start', v_r.week_start, 'ends_at', ((v_r.week_start + 7)::timestamp at time zone 'Europe/Istanbul'),
      'max_floor', v_r.max_floor, 'floor_reached', v_r.floor_reached, 'floor', v_floor, 'done', v_done,
      'hp', case when v_done then 0 else (v_r.state ->> 'hp')::bigint end,
      'max_hp', (v_r.state ->> 'max')::bigint,
      'boss', (select e.name from game.enemies e where e.id = game._raid_boss_enemy(v_floor)),
      'cleared', v_r.state -> 'cleared'),
    'mine', jsonb_build_object(
      'damage', coalesce((select h.damage from game.guild_raid_hits h where h.raid_id = v_r.id and h.char_id = v_me.id), 0),
      'hits', coalesce((select h.hits from game.guild_raid_hits h where h.raid_id = v_r.id and h.char_id = v_me.id), 0),
      'hits_today', v_hits, 'daily_cap', v_cap, 'energy_cost', game._cfg_int('guild_raid_energy_cost')),
    'can_attack', v_why is null, 'reason', v_why,
    'leaderboard', coalesce((
      select jsonb_agg(jsonb_build_object('name', c.name, 'class', c.class_id, 'damage', h.damage, 'hits', h.hits)
                       order by h.damage desc)
        from (select * from game.guild_raid_hits where raid_id = v_r.id order by damage desc limit 10) h
        join game.characters c on c.id = h.char_id), '[]'::jsonb));
end $$;

-- Baskın hasarı: kat canını düşürür; kat temizlenince kasa ve katılımcı ödülü. (Kilit: baskın satırı.)
create function game._raid_damage(p_raid uuid, p_char uuid, p_damage bigint) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_r game.guild_raids; v_g game.guilds; v_hp bigint; v_applied bigint; v_floor integer; v_n integer;
  v_gold bigint; v_pct numeric; v_final boolean; v_each bigint; v_hitter uuid;
begin
  select * into v_r from game.guild_raids where id = p_raid for update;
  if not found or v_r.week_start <> game._guild_week() or v_r.floor_reached >= v_r.max_floor then
    return jsonb_build_object('applied', 0);
  end if;
  v_hp := (v_r.state ->> 'hp')::bigint;
  v_applied := least(greatest(p_damage, 0), v_hp);
  insert into game.guild_raid_hits (raid_id, char_id, damage, hits)
  values (p_raid, p_char, v_applied, 1)
  on conflict (raid_id, char_id) do update
    set damage = game.guild_raid_hits.damage + excluded.damage, hits = game.guild_raid_hits.hits + 1, last_hit_at = now();
  v_hp := v_hp - v_applied;
  v_floor := v_r.floor_reached + 1;
  if v_hp > 0 then
    update game.guild_raids set state = state || jsonb_build_object('hp', v_hp) where id = p_raid;
    return jsonb_build_object('applied', v_applied, 'boss_hp', v_hp, 'floor', v_floor, 'floor_cleared', false);
  end if;

  -- Kat temizlendi.
  select * into v_g from game.guilds where id = v_r.guild_id for update;
  v_final := v_floor >= v_r.max_floor;
  v_pct := game._guild_savas_pct(v_g.lv_savas_odasi);
  v_gold := round((game._cfg('guild_raid_floor_gold') ->> (v_floor - 1))::numeric * (1 + v_pct / 100))
            * case when v_final then 2 else 1 end;
  perform game._guild_gold(v_g.id, v_gold, 'baskin_kat_' || v_floor, p_char);
  v_each := round(v_gold * game._cfg_num('guild_raid_member_pct') / 100);
  if v_each > 0 then
    for v_hitter in select h.char_id from game.guild_raid_hits h
                      join game.guild_members m on m.char_id = h.char_id and m.guild_id = v_g.id
                     where h.raid_id = p_raid order by h.char_id loop
      perform game._gold(v_hitter, v_each, 'baskin_odul', p_raid);
    end loop;
  end if;
  select count(*) into v_n from game.guild_members where guild_id = v_g.id;
  update game.guild_raids
     set floor_reached = v_floor,
         state = jsonb_build_object(
           'hp', case when v_final then 0 else game._raid_floor_hp(v_floor + 1, v_n) end,
           'max', case when v_final then (state ->> 'max')::bigint else game._raid_floor_hp(v_floor + 1, v_n) end,
           'cleared', coalesce(state -> 'cleared', '[]'::jsonb)
                      || jsonb_build_array(jsonb_build_object('floor', v_floor, 'at', now(),
                           'by', (select c.name from game.characters c where c.id = p_char), 'gold', v_gold)))
   where id = p_raid;
  return jsonb_build_object('applied', v_applied, 'boss_hp', 0, 'floor', v_floor, 'floor_cleared', true,
                            'raid_done', v_final, 'treasury_gold', v_gold, 'member_gold', v_each);
end $$;

-- ---------------------------------------------------------------------------
-- Cemiyet Savaşı: ilan, kadro, genel bakış, günlük
-- ---------------------------------------------------------------------------
create function game.guild_war_declare(p_target uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members; v_g game.guilds; v_t game.guilds; v_id uuid;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'kahya');
  select * into v_g from game.guilds where id = v_m.guild_id;
  if v_g.lv_savas_odasi < 1 then
    raise exception 'IG_SAVAS_ODASI: Savaş ilan etmek için Savaş Odası Sv.1 gerekir.' using errcode = 'P0001';
  end if;
  select * into v_t from game.guilds where id = p_target for update;
  if not found or v_t.id = v_g.id then
    raise exception 'IG_TARGET: Hedef cemiyet geçersiz.' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.guild_wars w where w.status in ('hazirlik', 'suruyor')
              and (w.attacker_guild in (v_g.id, v_t.id) or w.defender_guild in (v_g.id, v_t.id))) then
    raise exception 'IG_WAR_ACTIVE: Taraflardan biri zaten bir savaşta.' using errcode = 'P0001';
  end if;
  insert into game.guild_wars (attacker_guild, defender_guild, declared_by, starts_at)
  values (v_g.id, v_t.id, v_me.id, now() + make_interval(hours => game._cfg_int('guild_war_prep_hours')))
  returning id into v_id;
  return jsonb_build_object('war_id', v_id, 'starts_at', (select w.starts_at from game.guild_wars w where w.id = v_id));
end $$;

create function game.guild_war_join() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members; v_g game.guilds; v_w game.guild_wars; v_n integer;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'cirak');
  select * into v_g from game.guilds where id = v_m.guild_id;
  select * into v_w from game.guild_wars w
   where w.status = 'hazirlik' and v_g.id in (w.attacker_guild, w.defender_guild) for update;
  if not found or now() >= v_w.starts_at then
    raise exception 'IG_WAR_PREP: Katılabileceğin bir hazırlık dönemi yok.' using errcode = 'P0001';
  end if;
  if v_g.lv_savas_odasi < 1 then
    raise exception 'IG_SAVAS_ODASI: Savaşa katılmak için Savaş Odası Sv.1 gerekir.' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.guild_war_roster r where r.war_id = v_w.id and r.char_id = v_me.id) then
    raise exception 'IG_WAR_ROSTER: Zaten kadrodasın.' using errcode = 'P0001';
  end if;
  select count(*) into v_n from game.guild_war_roster r where r.war_id = v_w.id and r.guild_id = v_g.id;
  if v_n >= game._guild_war_cap(v_g.lv_savas_odasi) then
    raise exception 'IG_WAR_ROSTER: Savaş kadrosu dolu.' using errcode = 'P0001';
  end if;
  insert into game.guild_war_roster (war_id, char_id, guild_id) values (v_w.id, v_me.id, v_g.id);
  return jsonb_build_object('war_id', v_w.id, 'roster', v_n + 1);
end $$;

create function game.guild_war_leave() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_w game.guild_wars;
begin
  v_me := game._me();
  select w.* into v_w from game.guild_wars w
    join game.guild_war_roster r on r.war_id = w.id and r.char_id = v_me.id
   where w.status = 'hazirlik' for update of w;
  if not found or now() >= v_w.starts_at then
    raise exception 'IG_WAR_PREP: Kadrodan ayrılabileceğin bir hazırlık dönemi yok.' using errcode = 'P0001';
  end if;
  delete from game.guild_war_roster where war_id = v_w.id and char_id = v_me.id;
  return jsonb_build_object('war_id', v_w.id);
end $$;

-- Savaş görünümü (kadrolar, zincirin gidişi, maçlar).
create function game._war_view(p_war uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_w game.guild_wars;
begin
  select * into v_w from game.guild_wars where id = p_war;
  if not found then
    return null;
  end if;
  return jsonb_build_object(
    'id', v_w.id, 'status', v_w.status, 'declared_at', v_w.declared_at, 'starts_at', v_w.starts_at,
    'finished_at', v_w.finished_at, 'winner_guild', v_w.winner_guild, 'now', now(),
    'attacker', (select jsonb_build_object('id', g.id, 'name', g.name, 'tag', g.tag) from game.guilds g where g.id = v_w.attacker_guild),
    'defender', (select jsonb_build_object('id', g.id, 'name', g.name, 'tag', g.tag) from game.guilds g where g.id = v_w.defender_guild),
    'summary', jsonb_build_object(
      'wins_a', coalesce((v_w.summary ->> 'wins_a')::int, 0), 'wins_d', coalesce((v_w.summary ->> 'wins_d')::int, 0),
      'hp_a', v_w.summary -> 'hp_a', 'hp_d', v_w.summary -> 'hp_d',
      'ia', coalesce((v_w.summary ->> 'ia')::int, 0), 'id', coalesce((v_w.summary ->> 'id')::int, 0),
      'reason', v_w.summary ->> 'reason', 'reward_gold', v_w.summary -> 'reward_gold'),
    'roster', coalesce((
      select jsonb_agg(jsonb_build_object('char_id', c.id, 'name', c.name, 'class', c.class_id, 'level', c.level,
                                          'guild_id', r.guild_id) order by c.level, c.id)
        from game.guild_war_roster r join game.characters c on c.id = r.char_id where r.war_id = v_w.id), '[]'::jsonb),
    'matches', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', m.id, 'round', m.round, 'battle_id', m.battle_id,
               'attacker', (select c.name from game.characters c where c.id = m.attacker_char),
               'defender', (select c.name from game.characters c where c.id = m.defender_char),
               'attacker_level', (select c.level from game.characters c where c.id = m.attacker_char),
               'defender_level', (select c.level from game.characters c where c.id = m.defender_char),
               'winner', (select c.name from game.characters c where c.id = m.winner_char),
               'result', (select b.result from game.battles b where b.id = m.battle_id),
               'turns', (select b.turns from game.battles b where b.id = m.battle_id)) order by m.round)
        from game.guild_war_matches m where m.war_id = v_w.id), '[]'::jsonb));
end $$;

create function game.guild_war_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me game.characters; v_m game.guild_members; v_g game.guilds; v_w uuid;
begin
  v_me := game._me(false);
  select * into v_m from game.guild_members where char_id = v_me.id;
  if not found then
    raise exception 'IG_NO_GUILD: Bir cemiyete üye değilsin.' using errcode = 'P0001';
  end if;
  select * into v_g from game.guilds where id = v_m.guild_id;
  select w.id into v_w from game.guild_wars w
   where v_g.id in (w.attacker_guild, w.defender_guild)
   order by (w.status in ('hazirlik', 'suruyor')) desc, w.declared_at desc limit 1;
  return jsonb_build_object(
    'war', game._war_view(v_w),
    'my_guild', v_g.id,
    'my_rank', v_m.rank,
    'joined', exists (select 1 from game.guild_war_roster r where r.war_id = v_w and r.char_id = v_me.id),
    'roster_cap', game._guild_war_cap(v_g.lv_savas_odasi),
    'savas_odasi', v_g.lv_savas_odasi,
    'prep_hours', game._cfg_int('guild_war_prep_hours'),
    'targets', case when v_m.rank >= 'kahya' then coalesce((
        select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'tag', t.tag,
                                            'members', (select count(*) from game.guild_members x where x.guild_id = t.id),
                                            'busy', exists (select 1 from game.guild_wars w2 where w2.status in ('hazirlik', 'suruyor')
                                                             and t.id in (w2.attacker_guild, w2.defender_guild))) order by t.name)
          from (select * from game.guilds where id <> v_g.id order by name limit 50) t), '[]'::jsonb) else '[]'::jsonb end,
    'history', coalesce((
      select jsonb_agg(jsonb_build_object('id', w.id, 'status', w.status, 'finished_at', w.finished_at,
                         'attacker', (select g.name from game.guilds g where g.id = w.attacker_guild),
                         'defender', (select g.name from game.guilds g where g.id = w.defender_guild),
                         'winner', (select g.name from game.guilds g where g.id = w.winner_guild)) order by w.declared_at desc)
        from (select * from game.guild_wars ww where v_g.id in (ww.attacker_guild, ww.defender_guild)
                 and ww.status in ('bitti', 'iptal') order by ww.declared_at desc limit 8) w), '[]'::jsonb));
end $$;

-- Arşivlenen tam savaş günlüğü (taraflardan birinin üyesi okuyabilir).
create function game.guild_war_match_log(p_match bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_war_matches; v_w game.guild_wars; v_b game.battles;
begin
  v_me := game._me(false);
  select * into v_m from game.guild_war_matches where id = p_match;
  if not found then
    raise exception 'IG_MATCH: Maç bulunamadı.' using errcode = 'P0001';
  end if;
  select * into v_w from game.guild_wars where id = v_m.war_id;
  if not exists (select 1 from game.guild_members gm where gm.char_id = v_me.id
                  and gm.guild_id in (v_w.attacker_guild, v_w.defender_guild)) then
    raise exception 'IG_MATCH: Bu savaşın günlüğüne erişimin yok.' using errcode = 'P0001';
  end if;
  select * into v_b from game.battles where id = v_m.battle_id;
  return jsonb_build_object(
    'round', v_m.round, 'result', v_b.result, 'status', v_b.status, 'turns', v_b.turns,
    'attacker', (select c.name from game.characters c where c.id = v_m.attacker_char),
    'defender', (select c.name from game.characters c where c.id = v_m.defender_char),
    'winner', (select c.name from game.characters c where c.id = v_m.winner_char),
    'log', coalesce(v_b.log, '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- Savaş bitişi: kazanan, ödül, Tellal duyurusu (+ bağlı diplomasi konularına yanıt)
-- ---------------------------------------------------------------------------
create function game._war_finish(p_war uuid, p_reason text default null) returns void
language plpgsql set search_path = '' as $$
declare
  v_w game.guild_wars; v_s jsonb; v_win uuid; v_ga game.guilds; v_gd game.guilds; v_wg game.guilds;
  v_ia integer; v_id integer; v_na integer; v_nd integer; v_wa integer; v_wd integer; v_gold bigint; v_each bigint;
  v_chr uuid; v_title text; v_body text; v_why text := p_reason; v_author uuid; v_tid uuid;
begin
  select * into v_w from game.guild_wars where id = p_war for update;
  if not found or v_w.status in ('bitti', 'iptal') then
    return;
  end if;
  v_s := v_w.summary;
  v_na := coalesce(jsonb_array_length(v_s -> 'qa'), 0);
  v_nd := coalesce(jsonb_array_length(v_s -> 'qd'), 0);
  v_ia := coalesce((v_s ->> 'ia')::int, 0);
  v_id := coalesce((v_s ->> 'id')::int, 0);
  v_wa := coalesce((v_s ->> 'wins_a')::int, 0);
  v_wd := coalesce((v_s ->> 'wins_d')::int, 0);
  select * into v_ga from game.guilds where id = v_w.attacker_guild for update;
  select * into v_gd from game.guilds where id = v_w.defender_guild for update;

  if v_na = 0 and v_nd = 0 then
    update game.guild_wars set status = 'iptal', finished_at = now(), summary = v_s || jsonb_build_object('reason', 'Her iki kadro da boş.')
     where id = p_war;
    return;
  end if;
  if v_nd = 0 then
    v_win := v_ga.id; v_why := coalesce(v_why, 'Savunan cemiyet kadro çıkaramadı.');
  elsif v_na = 0 then
    v_win := v_gd.id; v_why := coalesce(v_why, 'Saldıran cemiyet kadro çıkaramadı.');
  elsif v_id >= v_nd and v_ia < v_na then
    v_win := v_ga.id; v_why := coalesce(v_why, 'Savunanın tüm savaşçıları elendi.');
  elsif v_ia >= v_na and v_id < v_nd then
    v_win := v_gd.id; v_why := coalesce(v_why, 'Saldıranın tüm savaşçıları elendi.');
  else   -- iki taraf da tükendi: galibiyet sayısı, eşitlikte savunan
    v_win := case when v_wa > v_wd then v_ga.id else v_gd.id end;
    v_why := coalesce(v_why, 'İki taraf da tükendi; galibiyet sayısıyla karar verildi.');
  end if;
  select * into v_wg from game.guilds where id = v_win;

  v_gold := round(game._cfg_int('guild_war_reward_gold') * (1 + game._guild_savas_pct(v_wg.lv_savas_odasi) / 100));
  perform game._guild_gold(v_win, v_gold, 'savas_odulu', null);
  v_each := round(v_gold * game._cfg_num('guild_raid_member_pct') / 100);
  if v_each > 0 then
    for v_chr in select r.char_id from game.guild_war_roster r
                   join game.guild_members m on m.char_id = r.char_id and m.guild_id = r.guild_id
                  where r.war_id = p_war and r.guild_id = v_win order by r.char_id loop
      perform game._gold(v_chr, v_each, 'savas_odulu', p_war);
    end loop;
  end if;

  update game.guild_wars
     set status = 'bitti', finished_at = now(), winner_guild = v_win,
         summary = v_s || jsonb_build_object('reason', v_why, 'reward_gold', v_gold, 'member_gold', v_each)
   where id = p_war;

  -- malikaneforum.tr köprüsü: Şehir Tellalı duyurusu (Tellal ayarlı değilse kuyrukta bekler).
  v_title := left('Cemiyet Savaşı: ' || v_wg.name || ' zafer kazandı', 90);
  v_body := format(E'**%s** [%s] ile **%s** [%s] arasındaki Cemiyet Savaşı sona erdi.\n\n**Galip:** %s\n**Gerekçe:** %s\n' ||
                   E'**Maç skoru:** %s – %s (saldıran – savunan)\n**Kasa ödülü:** %s altın',
                   v_ga.name, v_ga.tag, v_gd.name, v_gd.tag, v_wg.name, v_why, v_wa, v_wd, v_gold);
  perform game._tellal_announce('cemiyet_savasi', p_war::text, v_title, v_body);
  -- Bağlı diplomasi konularına da özet düşer (Tellal profiliyle; hata savaşı bozmaz).
  v_author := game._uuid(game._cfg_text('tellal_profile_id'));
  if v_author is not null and exists (select 1 from public.profiles p where p.id = v_author) then
    for v_tid in select t.id from public.topics t where t.id in (v_ga.forum_topic_id, v_gd.forum_topic_id) loop
      begin
        insert into public.posts (topic_id, author_id, body) values (v_tid, v_author, v_body);
      exception when others then
        null;
      end;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Savaş yürütme (yalnızca service_role / Edge Function "battle", action "war")
-- ---------------------------------------------------------------------------
create function game.svc_war_next(p_user uuid, p_war uuid, p_engine text default '0') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_w game.guild_wars; v_s jsonb; v_qa uuid[]; v_qd uuid[]; v_ia integer; v_id integer; v_a uuid; v_d uuid;
  v_pending record; v_snap jsonb; v_sa jsonb; v_sd jsonb; v_seed bigint; v_bid uuid; v_round integer;
begin
  select * into v_w from game.guild_wars where id = p_war for update;
  if not found then
    raise exception 'IG_WAR: Savaş bulunamadı.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from game.guild_members m join game.characters c on c.id = m.char_id
                  where c.user_id = p_user and m.guild_id in (v_w.attacker_guild, v_w.defender_guild)) then
    raise exception 'IG_WAR: Bu savaşın tarafı değilsin.' using errcode = 'P0001';
  end if;
  if v_w.status in ('bitti', 'iptal') then
    return jsonb_build_object('done', true, 'war', game._war_view(p_war));
  end if;
  if now() < v_w.starts_at then
    raise exception 'IG_WAR_PREP: Hazırlık süresi henüz dolmadı.' using errcode = 'P0001';
  end if;

  if v_w.status = 'hazirlik' then
    select coalesce(array_agg(r.char_id order by c.level, c.id), '{}') into v_qa
      from game.guild_war_roster r join game.characters c on c.id = r.char_id
      join game.guild_members m on m.char_id = r.char_id and m.guild_id = r.guild_id
     where r.war_id = p_war and r.guild_id = v_w.attacker_guild;
    select coalesce(array_agg(r.char_id order by c.level, c.id), '{}') into v_qd
      from game.guild_war_roster r join game.characters c on c.id = r.char_id
      join game.guild_members m on m.char_id = r.char_id and m.guild_id = r.guild_id
     where r.war_id = p_war and r.guild_id = v_w.defender_guild;
    v_s := jsonb_build_object('qa', to_jsonb(v_qa), 'qd', to_jsonb(v_qd), 'ia', 0, 'id', 0,
                              'hp_a', null, 'hp_d', null, 'wins_a', 0, 'wins_d', 0, 'round', 0);
    update game.guild_wars set status = 'suruyor', summary = v_s where id = p_war;
  else
    v_s := v_w.summary;
  end if;

  -- Yarım kalmış maç varsa aynı savaşı yeniden ver (tohum aynı; sonuç tek sefer işlenir).
  select m.id, b.id as bid, b.version, b.snapshot into v_pending
    from game.guild_war_matches m join game.battles b on b.id = m.battle_id
   where m.war_id = p_war and b.status = 'devam' order by m.id desc limit 1;
  if found then
    return jsonb_build_object('battle_id', v_pending.bid, 'version', v_pending.version,
                              'seed', (select s.seed from game.battle_seeds s where s.battle_id = v_pending.bid),
                              'kind', 'cemiyet_savasi', 'mode', 'gambit', 'snapshot', v_pending.snapshot);
  end if;

  v_ia := (v_s ->> 'ia')::int;
  v_id := (v_s ->> 'id')::int;
  if v_ia >= jsonb_array_length(v_s -> 'qa') or v_id >= jsonb_array_length(v_s -> 'qd') then
    perform game._war_finish(p_war);
    return jsonb_build_object('done', true, 'war', game._war_view(p_war));
  end if;

  v_a := (v_s -> 'qa' ->> v_ia)::uuid;
  v_d := (v_s -> 'qd' ->> v_id)::uuid;
  -- Saldıranın açık bir PvE savaşı varsa savaşa katılmak için ödülsüz kapatılır.
  update game.battles b
     set status = 'bitti', result = 'kacis', finished_at = now(), version = version + 1,
         seed = (select s.seed from game.battle_seeds s where s.battle_id = b.id)
   where b.attacker_id = v_a and b.status = 'devam';

  v_sa := game._combatant(v_a, 'pvp');
  v_sd := game._combatant(v_d, 'pvp');
  if (v_s ->> 'hp_a') is not null then
    v_sa := v_sa || jsonb_build_object('start_hp', (v_s ->> 'hp_a')::int);
  end if;
  if (v_s ->> 'hp_d') is not null then
    v_sd := v_sd || jsonb_build_object('start_hp', (v_s ->> 'hp_d')::int);
  end if;
  v_snap := jsonb_build_object('rules', game._battle_rules(), 'attacker', v_sa, 'defender', v_sd,
                               'context', jsonb_build_object('war', p_war));
  v_seed := game._rand_seed();
  insert into game.battles (kind, mode, attacker_id, defender_id, ref_id, engine_version, snapshot)
  values ('cemiyet_savasi', 'gambit', v_a, v_d, p_war::text, left(coalesce(p_engine, '0'), 20), v_snap)
  returning id into v_bid;
  insert into game.battle_seeds (battle_id, seed) values (v_bid, v_seed);
  v_round := coalesce((v_s ->> 'round')::int, 0) + 1;
  insert into game.guild_war_matches (war_id, round, attacker_char, defender_char, battle_id)
  values (p_war, v_round, v_a, v_d, v_bid);
  update game.guild_wars set summary = summary || jsonb_build_object('round', v_round) where id = p_war;

  return jsonb_build_object('battle_id', v_bid, 'version', 0, 'seed', v_seed,
                            'kind', 'cemiyet_savasi', 'mode', 'gambit', 'snapshot', v_snap);
end $$;

-- Maç sonucu: zincir ilerler; kazanan kalan canıyla sonraki rakibe çıkar. (svc_battle_commit içinden.)
create function game._war_record(p_battle uuid, p_result game.battle_result, p_hp_a integer, p_hp_d integer) returns void
language plpgsql set search_path = '' as $$
declare v_m game.guild_war_matches; v_w game.guild_wars; v_s jsonb; v_ia integer; v_id integer; v_win uuid;
begin
  select * into v_m from game.guild_war_matches where battle_id = p_battle;
  if not found then
    return;
  end if;
  select * into v_w from game.guild_wars where id = v_m.war_id for update;
  if v_w.status <> 'suruyor' then
    return;
  end if;
  v_s := v_w.summary;
  v_ia := (v_s ->> 'ia')::int;
  v_id := (v_s ->> 'id')::int;
  if p_result = 'zafer' then
    v_win := v_m.attacker_char;
    v_id := v_id + 1;
    v_s := v_s || jsonb_build_object('hp_a', greatest(coalesce(p_hp_a, 1), 1), 'hp_d', null,
                                     'wins_a', coalesce((v_s ->> 'wins_a')::int, 0) + 1);
  elsif p_result = 'yenilgi' then
    v_win := v_m.defender_char;
    v_ia := v_ia + 1;
    v_s := v_s || jsonb_build_object('hp_d', greatest(coalesce(p_hp_d, 1), 1), 'hp_a', null,
                                     'wins_d', coalesce((v_s ->> 'wins_d')::int, 0) + 1);
  else   -- beraberlik: ikisi de elenir
    v_ia := v_ia + 1;
    v_id := v_id + 1;
    v_s := v_s || jsonb_build_object('hp_a', null, 'hp_d', null);
  end if;
  update game.guild_war_matches set winner_char = v_win where id = v_m.id;
  update game.guild_wars set summary = v_s || jsonb_build_object('ia', v_ia, 'id', v_id) where id = v_w.id;
  if v_ia >= jsonb_array_length(v_s -> 'qa') or v_id >= jsonb_array_length(v_s -> 'qd') then
    perform game._war_finish(v_w.id);
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Savaş başlatma: 'baskin' dalı (diğer dallar migrasyon 18 ile aynı)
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
  v_raid   game.guild_raids;
  v_guild  game.guilds;
  v_mode   text := coalesce(p_mode, 'gambit');
  v_enemy  text;
  v_ref    text := p_ref;
  v_def    uuid;
  v_ctx    jsonb := '{}'::jsonb;
  v_snap   jsonb;
  v_seed   bigint;
  v_id     uuid;
  v_day    date := (now() at time zone 'Europe/Istanbul')::date;
  v_rfloor integer;
  v_en     jsonb;
begin
  v_me := game._char_for_user(p_user, true);
  if v_mode not in ('canli', 'gambit') then
    raise exception 'IG_MODE: Mod canli ya da gambit olmalı.' using errcode = 'P0001';
  end if;
  if p_kind = 'cemiyet_savasi' then
    raise exception 'IG_NOT_YET: Cemiyet Savaşları yalnızca Cemiyet Konakları üzerinden yürür.' using errcode = 'P0001';
  end if;
  if p_kind = 'arena' and v_mode <> 'gambit' then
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

    when 'baskin' then
      select g.* into v_guild from game.guild_members m join game.guilds g on g.id = m.guild_id
       where m.char_id = v_me.id;
      if not found then
        raise exception 'IG_NO_GUILD: Bir cemiyete üye değilsin.' using errcode = 'P0001';
      end if;
      if v_guild.lv_savas_odasi < 1 then
        raise exception 'IG_SAVAS_ODASI: Baskına katılmak için Savaş Odası Sv.1 gerekir.' using errcode = 'P0001';
      end if;
      v_raid := game._raid_ensure(v_guild.id);
      if p_ref is null or v_raid.id <> game._uuid(p_ref) or v_raid.floor_reached >= v_raid.max_floor then
        raise exception 'IG_RAID: Bu baskın şu an saldırıya açık değil.' using errcode = 'P0001';
      end if;
      insert into game.guild_raid_daily (char_id, day, hits) values (v_me.id, v_day, 0) on conflict do nothing;
      update game.guild_raid_daily set hits = hits + 1
       where char_id = v_me.id and day = v_day and hits < game._cfg_int('guild_raid_daily_hits');
      if not found then
        raise exception 'IG_RAID_DAILY: Bugünkü baskın vuruş hakkın bitti.' using errcode = 'P0001';
      end if;
      perform game._spend_energy(v_me.id, game._cfg_int('guild_raid_energy_cost'));
      v_rfloor := v_raid.floor_reached + 1;
      v_enemy := game._raid_boss_enemy(v_rfloor);
      v_en := game._scale_enemy(game._enemy_snapshot(v_enemy), 100, least(v_rfloor / 2, 8), least(v_rfloor / 2, 10));
      v_ctx := jsonb_build_object('boss', jsonb_build_object(
                 'id', v_raid.id, 'name', (v_en ->> 'name') || ' · Kat ' || v_rfloor,
                 'hp', (v_raid.state ->> 'hp')::bigint, 'max_hp', (v_raid.state ->> 'max')::bigint),
               'floor', v_rfloor);

    else
      raise exception 'IG_NOT_YET: Bu savaş türü henüz açılmadı.' using errcode = 'P0001';
  end case;

  v_snap := jsonb_build_object(
    'rules',    game._battle_rules(),
    'attacker', game._combatant(v_me.id, case when p_kind = 'arena' then 'pvp' else 'pve' end),
    'defender', case when v_def is not null then game._combatant(v_def, 'pvp')
                     when p_kind = 'baskin' then v_en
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
-- Savaş sonu: 'baskin' ve 'cemiyet_savasi' dalları, Kütüphane yeniden atış tüketimi
-- (diğer dallar migrasyon 06 ile aynı; kilit sırası: savaş → (boss | baskın) → karakter)
-- ---------------------------------------------------------------------------
create or replace function game.svc_battle_commit(p_battle uuid, p_version integer, p_state jsonb, p_log jsonb,
                                       p_turns integer, p_result game.battle_result default null,
                                       p_damage bigint default 0, p_potions jsonb default '[]'::jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_b      game.battles;
  v_me     game.characters;
  v_con    game.contract_defs;
  v_floor  game.dungeon_floors;
  v_bounty record;
  v_reward jsonb;
  v_rew    jsonb := '{}'::jsonb;
  v_lvl    integer;
  v_lib    integer;
  v_xp_pct numeric;
  v_pct    numeric;
  v_dmg    jsonb;
  v_applied bigint := 0;
  v_pot    jsonb;
  v_used   integer := 0;
  v_take   integer;
  v_cap    integer := game._cfg_int('potions_per_battle');
begin
  select * into v_b from game.battles where id = p_battle for update;
  if not found then
    raise exception 'IG_BATTLE: Savaş bulunamadı.' using errcode = 'P0001';
  end if;
  if v_b.status <> 'devam' then
    return jsonb_build_object('battle_id', v_b.id, 'status', v_b.status, 'result', v_b.result,
                              'rewards', v_b.rewards, 'version', v_b.version, 'already', true);
  end if;
  if v_b.version <> p_version then
    raise exception 'IG_CONFLICT: Savaş başka bir istekle ilerledi; yeniden yükle.' using errcode = 'P0001';
  end if;
  if p_log is not null and jsonb_typeof(p_log) <> 'array' then
    raise exception 'IG_LOG: Günlük bir liste olmalı.' using errcode = 'P0001';
  end if;
  if p_turns is null or p_turns < v_b.turns or p_turns > game._cfg_int('turn_cap') + 1 then
    raise exception 'IG_TURNS: Geçersiz tur sayısı.' using errcode = 'P0001';
  end if;
  if pg_column_size(v_b.log) + coalesce(pg_column_size(p_log), 0) > 1048576 then
    raise exception 'IG_LOG: Savaş günlüğü çok büyük.' using errcode = 'P0001';
  end if;

  update game.battles
     set state = coalesce(p_state, state), log = log || coalesce(p_log, '[]'::jsonb),
         turns = p_turns, version = version + 1
   where id = v_b.id;

  if p_result is null then
    return jsonb_build_object('battle_id', v_b.id, 'status', 'devam', 'version', v_b.version + 1);
  end if;

  -- Savaş bitti. Kilit sırası: savaş → (boss | baskın) → karakter. (Cemiyet Savaşı: _war_record savaş satırını kilitler.)
  if v_b.kind = 'boss' then
    perform 1 from game.world_bosses where id = game._uuid(v_b.ref_id) for update;
  elsif v_b.kind = 'baskin' then
    perform 1 from game.guild_raids where id = game._uuid(v_b.ref_id) for update;
  end if;
  select * into v_me from game.characters where id = v_b.attacker_id for update;

  -- İçilen iksirler (yalnızca kemerdekiler, savaş başına en fazla potions_per_battle).
  if jsonb_typeof(p_potions) = 'array' then
    for v_pot in select value from jsonb_array_elements(p_potions) loop
      exit when v_used >= v_cap;
      if exists (select 1 from game.belt where owner_id = v_me.id and def_id = v_pot ->> 'id') then
        v_take := least(greatest(coalesce((v_pot ->> 'qty')::integer, 1), 0), v_cap - v_used,
                        coalesce((select st.qty from game.stacks st
                                   where st.owner_id = v_me.id and st.def_id = v_pot ->> 'id'), 0));
        if v_take > 0 then
          perform game._stack_take(v_me.id, v_pot ->> 'id', v_take);
          v_used := v_used + v_take;
        end if;
      end if;
    end loop;
  end if;

  -- Kütüphane & Arşiv: kullanılan haftalık yeniden atış hakkı düşer (yalnızca kontrat zarında).
  if v_b.kind = 'kontrat' and coalesce(p_state ->> 'reroll_used', v_b.state ->> 'reroll_used') = 'true' then
    insert into game.guild_weekly_use (char_id, week_start, rerolls) values (v_me.id, game._guild_week(), 1)
    on conflict (char_id, week_start) do update set rerolls = game.guild_weekly_use.rerolls + 1;
  end if;

  select g.lv_kutuphane into v_lib
    from game.guild_members m join game.guilds g on g.id = m.guild_id
   where m.char_id = v_me.id;
  v_xp_pct := coalesce(v_lib, 0) * game._cfg_num('guild_kutuphane_xp_pct');
  select e.level into v_lvl from game.enemies e where e.id = v_b.enemy_id;
  v_lvl := coalesce(v_lvl, v_me.level);

  case v_b.kind
    when 'kontrat' then
      if p_result = 'zafer' then
        select * into v_con from game.contract_defs where id = v_b.ref_id;
        v_pct := greatest(game._mod(v_me.cha), 0) * game._cfg_num('cha_gold_bonus_pct')
               + case when coalesce(p_state, v_b.state) ->> 'skill' = 'basari'
                      then game._cfg_num('contract_skill_bonus_pct') else 0 end;
        v_reward := game._enemy_reward(v_con.reward, v_b.enemy_id)
                    || jsonb_build_object('gold_pct', v_pct, 'xp_pct', v_xp_pct);
        v_rew := game._grant(v_me.id, v_reward, 'kontrat', v_b.id, v_lvl);
      end if;

    when 'zindan' then
      if p_result = 'zafer' then
        select * into v_floor from game.dungeon_floors where floor = v_b.ref_id::smallint;
        if v_floor.floor = v_me.dungeon_floor + 1 then
          update game.characters set dungeon_floor = v_floor.floor where id = v_me.id;
        end if;
        v_reward := game._enemy_reward(v_floor.reward, v_b.enemy_id) || jsonb_build_object('xp_pct', v_xp_pct);
        v_rew := game._grant(v_me.id, v_reward, 'zindan', v_b.id, greatest(v_lvl, v_floor.min_level));
      end if;

    when 'arena' then
      v_rew := game._arena_apply(v_b.attacker_id, v_b.defender_id, p_result, v_b.id);

    when 'boss' then
      v_dmg := game._boss_damage(game._uuid(v_b.ref_id), v_me.id, greatest(coalesce(p_damage, 0), 0));
      v_applied := (v_dmg ->> 'applied')::bigint;
      v_rew := v_dmg;

    when 'baskin' then
      v_dmg := game._raid_damage(game._uuid(v_b.ref_id), v_me.id, greatest(coalesce(p_damage, 0), 0));
      v_applied := (v_dmg ->> 'applied')::bigint;
      v_rew := v_dmg;

    when 'cemiyet_savasi' then
      perform game._war_record(v_b.id, p_result,
                               nullif(coalesce(p_state, v_b.state) #>> '{view,A,can}', '')::integer,
                               nullif(coalesce(p_state, v_b.state) #>> '{view,D,can}', '')::integer);

    when 'kelle' then
      if p_result = 'zafer' then
        select * into v_bounty from game.bounties where id = game._uuid(v_b.ref_id);
        insert into game.bounty_claims (bounty_id, char_id, battle_id)
        values (v_bounty.id, v_me.id, v_b.id)
        on conflict do nothing;
        if found then
          v_rew := game._grant(v_me.id, game._enemy_reward(v_bounty.reward, v_b.enemy_id)
                                        || jsonb_build_object('xp_pct', v_xp_pct),
                               'kelle', v_b.id, v_lvl);
        end if;
      end if;

    else
      null;
  end case;

  if v_used > 0 then
    v_rew := coalesce(v_rew, '{}'::jsonb) || jsonb_build_object('potions_used', v_used);
  end if;

  update game.battles
     set status = 'bitti', result = p_result, finished_at = now(),
         rewards = coalesce(v_rew, '{}'::jsonb), damage_dealt = v_applied,
         seed = (select s.seed from game.battle_seeds s where s.battle_id = v_b.id)
   where id = v_b.id;

  return jsonb_build_object('battle_id', v_b.id, 'status', 'bitti', 'result', p_result,
                            'rewards', coalesce(v_rew, '{}'::jsonb), 'version', v_b.version + 1);
end $$;

-- ---------------------------------------------------------------------------
-- Yetkiler
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema game from public;
grant execute on function
  game.guild_browse(text, integer),
  game.guild_overview(),
  game.guild_topic_candidates(),
  game.guild_raid_overview(),
  game.guild_war_declare(uuid),
  game.guild_war_join(),
  game.guild_war_leave(),
  game.guild_war_overview(),
  game.guild_war_match_log(bigint)
to authenticated;
grant execute on function
  game.svc_war_next(uuid, uuid, text),
  game.svc_battle_start(uuid, game.battle_kind, text, text, uuid, text),
  game.svc_battle_commit(uuid, integer, jsonb, jsonb, integer, game.battle_result, bigint, jsonb)
to service_role;
