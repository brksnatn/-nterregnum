-- Interregnum 09 · Dünya Boss'u (hasar kayıtları ve dilim ödülleri), Kelle Ödülü
-- Panosu (PvE) ve Darağacı Meydanı Şeref Ligleri (Elo, 5 lig, haftalık sezon).
--
-- Dünya Boss'u: hasar svc_battle_commit içinde boss satırı kilitlenerek düşülür.
-- Boss düşünce ya da süresi dolunca svc_boss_finalize ödülleri dağıtır:
--   ilk %5, ilk %25, katılım ve "Son Vuruş" (game.world_bosses.rewards).
-- Sezon kapanışı (svc_arena_season_close) Arena Lordu'nu belirler. Her ikisi de
-- Şehir Tellalı'na (10) duyuru düşer. Zamanlayıcı (pg_cron) ayrı migrasyonla gelecek.

create table game.world_bosses (
  id            uuid primary key default gen_random_uuid(),
  enemy_id      text not null references game.enemies(id),
  name          text not null,
  max_hp        bigint not null,
  hp            bigint not null,
  status        text not null default 'aktif',
  starts_at     timestamptz not null default now(),
  ends_at       timestamptz not null,
  rewards       jsonb not null default '{}'::jsonb,  -- {"ilk5":{…},"ilk25":{…},"katilim":{…},"son_vurus":{…}}
  last_hit_char uuid references game.characters(id) on delete set null,
  defeated_at   timestamptz,
  finalized_at  timestamptz,
  created_at    timestamptz not null default now(),
  constraint world_bosses_status_chk check (status in ('aktif', 'dusuruldu', 'kacti')),
  constraint world_bosses_hp_chk check (max_hp > 0 and hp between 0 and max_hp),
  constraint world_bosses_time_chk check (ends_at > starts_at),
  constraint world_bosses_rewards_chk check (jsonb_typeof(rewards) = 'object')
);
create index world_bosses_status_idx on game.world_bosses (status, ends_at);

create table game.world_boss_damage (
  boss_id     uuid not null references game.world_bosses(id) on delete cascade,
  char_id     uuid not null references game.characters(id) on delete cascade,
  damage      bigint not null default 0,
  hits        integer not null default 0,
  last_hit_at timestamptz not null default now(),
  primary key (boss_id, char_id),
  constraint world_boss_damage_chk check (damage >= 0 and hits >= 0)
);
create index world_boss_damage_rank_idx on game.world_boss_damage (boss_id, damage desc);

-- Kelle Ödülü Panosu: günlük / haftalık aranan elit NPC'ler (zayıflık ipucuyla).
create table game.bounties (
  id          uuid primary key default gen_random_uuid(),
  enemy_id    text not null references game.enemies(id),
  kind        text not null default 'gunluk',
  title       text not null,
  hint        text not null default '',
  starts_at   timestamptz not null default now(),
  ends_at     timestamptz not null,
  energy_cost smallint,
  reward      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  constraint bounties_kind_chk check (kind in ('gunluk', 'haftalik')),
  constraint bounties_time_chk check (ends_at > starts_at),
  constraint bounties_energy_chk check (energy_cost is null or energy_cost between 1 and 100),
  constraint bounties_reward_chk check (jsonb_typeof(reward) = 'object'),
  constraint bounties_text_chk check (char_length(title) between 3 and 80 and char_length(hint) <= 300)
);
create index bounties_active_idx on game.bounties (ends_at);

create table game.bounty_claims (
  bounty_id  uuid not null references game.bounties(id) on delete cascade,
  char_id    uuid not null references game.characters(id) on delete cascade,
  battle_id  uuid references game.battles(id) on delete set null,
  claimed_at timestamptz not null default now(),
  primary key (bounty_id, char_id)
);

create table game.arena_seasons (
  id         integer generated always as identity primary key,
  starts_at  timestamptz not null default now(),
  ends_at    timestamptz not null,
  status     text not null default 'acik',
  lord_char  uuid references game.characters(id) on delete set null,
  closed_at  timestamptz,
  constraint arena_seasons_status_chk check (status in ('acik', 'kapandi')),
  constraint arena_seasons_time_chk check (ends_at > starts_at)
);
create unique index arena_seasons_one_open_key on game.arena_seasons ((true)) where status = 'acik';

create table game.arena_ratings (
  season_id  integer not null references game.arena_seasons(id) on delete cascade,
  char_id    uuid not null references game.characters(id) on delete cascade,
  honor      integer not null,
  wins       integer not null default 0,
  losses     integer not null default 0,
  draws      integer not null default 0,
  league     game.league not null default 'serseri',
  updated_at timestamptz not null default now(),
  primary key (season_id, char_id),
  constraint arena_ratings_chk check (honor >= 0 and wins >= 0 and losses >= 0 and draws >= 0)
);
create index arena_ratings_rank_idx on game.arena_ratings (season_id, honor desc);

-- ---------------------------------------------------------------------------
-- Arena yardımcıları
-- ---------------------------------------------------------------------------
create function game._league_for(p_honor integer) returns game.league
language sql stable set search_path = '' as $$
  select case
    when p_honor >= (t.v ->> 'lord')::integer    then 'lord'
    when p_honor >= (t.v ->> 'yargic')::integer  then 'yargic'
    when p_honor >= (t.v ->> 'muhafiz')::integer then 'muhafiz'
    when p_honor >= (t.v ->> 'avci')::integer    then 'avci'
    else 'serseri' end::game.league
  from (select game._cfg('arena_league_min') as v) t
$$;

create function game._league_name(p_league game.league) returns text
language sql immutable set search_path = '' as $$
  select case p_league
    when 'serseri' then 'Sokak Serserisi' when 'avci' then 'Avcı' when 'muhafiz' then 'Muhafız'
    when 'yargic' then 'Yargıç' else 'Lord' end
$$;

-- Açık sezonu döndürür; yoksa açar.
create function game._arena_season() returns integer
language plpgsql set search_path = '' as $$
declare v_id integer;
begin
  select id into v_id from game.arena_seasons where status = 'acik';
  if v_id is null then
    insert into game.arena_seasons (starts_at, ends_at)
    values (now(), now() + make_interval(days => game._cfg_int('arena_season_days')))
    on conflict do nothing
    returning id into v_id;
    if v_id is null then
      select id into v_id from game.arena_seasons where status = 'acik';
    end if;
  end if;
  return v_id;
end $$;

-- Asenkron düello sonucu: iki tarafın Şeref puanı (Elo) ve ligi güncellenir.
create function game._arena_apply(p_attacker uuid, p_defender uuid, p_result game.battle_result,
                                  p_battle uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_season integer := game._arena_season();
  v_start  integer := game._cfg_int('arena_honor_start');
  v_k      numeric := game._cfg_num('arena_elo_k');
  v_ra     integer;
  v_rd     integer;
  v_s      numeric;
  v_delta  integer;
  v_gold   bigint := 0;
begin
  if p_defender is null then
    return '{}'::jsonb;
  end if;
  insert into game.arena_ratings (season_id, char_id, honor)
  values (v_season, p_attacker, v_start), (v_season, p_defender, v_start)
  on conflict do nothing;
  perform 1 from game.arena_ratings
   where season_id = v_season and char_id in (p_attacker, p_defender)
   order by char_id for update;
  select honor into v_ra from game.arena_ratings where season_id = v_season and char_id = p_attacker;
  select honor into v_rd from game.arena_ratings where season_id = v_season and char_id = p_defender;

  v_s := case p_result when 'zafer' then 1 when 'beraberlik' then 0.5 else 0 end;
  v_delta := round(v_k * (v_s - 1 / (1 + power(10::numeric, (v_rd - v_ra) / 400.0))));

  update game.arena_ratings
     set honor = greatest(0, honor + v_delta),
         wins = wins + (v_s = 1)::integer, losses = losses + (v_s = 0)::integer, draws = draws + (v_s = 0.5)::integer,
         league = game._league_for(greatest(0, honor + v_delta)), updated_at = now()
   where season_id = v_season and char_id = p_attacker;
  update game.arena_ratings
     set honor = greatest(0, honor - v_delta),
         wins = wins + (v_s = 0)::integer, losses = losses + (v_s = 1)::integer, draws = draws + (v_s = 0.5)::integer,
         league = game._league_for(greatest(0, honor - v_delta)), updated_at = now()
   where season_id = v_season and char_id = p_defender;

  if v_s = 1 then
    v_gold := game._cfg_int('arena_win_gold');
    perform game._gold(p_attacker, v_gold, 'arena_zafer', p_battle);
  end if;
  return jsonb_build_object('season', v_season, 'honor_delta', v_delta,
                            'honor', greatest(0, v_ra + v_delta), 'gold', v_gold);
end $$;

-- Arena unvanı: son kapanan sezonun Lordu ise "Arena Lordu", değilse güncel lig adı.
create function game._arena_title(p_char uuid) returns text
language sql stable set search_path = '' as $$
  select case
    when exists (select 1 from game.arena_seasons s
                  where s.status = 'kapandi' and s.lord_char = p_char
                    and s.id = (select max(s2.id) from game.arena_seasons s2 where s2.status = 'kapandi'))
      then 'Arena Lordu'
    else game._league_name(coalesce((
      select r.league from game.arena_ratings r
        join game.arena_seasons s on s.id = r.season_id and s.status = 'acik'
       where r.char_id = p_char), 'serseri'))
  end
$$;

-- ---------------------------------------------------------------------------
-- Dünya Boss'u yardımcıları
-- ---------------------------------------------------------------------------
-- Hasarı uygular (boss satırı çağıran tarafından kilitlenmiş olmalı).
create function game._boss_damage(p_boss uuid, p_char uuid, p_damage bigint) returns jsonb
language plpgsql set search_path = '' as $$
declare v_b game.world_bosses; v_applied bigint;
begin
  select * into v_b from game.world_bosses where id = p_boss for update;
  if not found or v_b.status <> 'aktif' or now() > v_b.ends_at or v_b.hp <= 0 then
    return jsonb_build_object('applied', 0);
  end if;
  v_applied := least(greatest(p_damage, 0), v_b.hp);
  update game.world_bosses
     set hp = hp - v_applied,
         status = case when hp - v_applied = 0 then 'dusuruldu' else status end,
         defeated_at = case when hp - v_applied = 0 then now() else defeated_at end,
         last_hit_char = case when hp - v_applied = 0 then p_char else last_hit_char end
   where id = p_boss;
  insert into game.world_boss_damage (boss_id, char_id, damage, hits)
  values (p_boss, p_char, v_applied, 1)
  on conflict (boss_id, char_id) do update
    set damage = game.world_boss_damage.damage + excluded.damage,
        hits = game.world_boss_damage.hits + 1,
        last_hit_at = now();
  return jsonb_build_object('applied', v_applied, 'boss_hp', v_b.hp - v_applied,
                            'defeated', v_b.hp - v_applied = 0);
end $$;

-- ---------------------------------------------------------------------------
-- İstemci RPC'leri
-- ---------------------------------------------------------------------------
-- Yakın Şeref puanlı 3 rakip önerisi.
create function game.arena_opponents() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_season integer; v_start integer := game._cfg_int('arena_honor_start'); v_mine integer;
begin
  v_me := game._me(false);
  v_season := game._arena_season();
  select r.honor into v_mine from game.arena_ratings r where r.season_id = v_season and r.char_id = v_me.id;
  v_mine := coalesce(v_mine, v_start);
  return coalesce((
    select jsonb_agg(x.j)
      from (select jsonb_build_object('char_id', cand.id, 'name', cand.name, 'class', cand.class_id,
                                      'level', cand.level, 'honor', cand.honor,
                                      'league', game._league_name(cand.league)) as j
              from (select ch.id, ch.name, ch.class_id, ch.level,
                           coalesce(r.honor, v_start) as honor, coalesce(r.league, 'serseri') as league
                      from game.characters ch
                      left join game.arena_ratings r on r.season_id = v_season and r.char_id = ch.id
                     where ch.id <> v_me.id and game._user_can_play(ch.user_id)
                     order by abs(coalesce(r.honor, v_start) - v_mine), ch.id
                     limit game._cfg_int('arena_opponent_pool')) cand
             order by game._rand()
             limit 3) x), '[]'::jsonb);
end $$;

create function game.arena_leaderboard(p_limit integer default 50) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by x.rn), '[]'::jsonb)
    from (select row_number() over (order by r.honor desc, r.wins desc, r.updated_at) as rn,
                 jsonb_build_object('rank', row_number() over (order by r.honor desc, r.wins desc, r.updated_at),
                                    'char_id', ch.id, 'name', ch.name, 'class', ch.class_id, 'level', ch.level,
                                    'honor', r.honor, 'wins', r.wins, 'losses', r.losses,
                                    'league', game._league_name(r.league)) as j
            from game.arena_ratings r
            join game.arena_seasons s on s.id = r.season_id and s.status = 'acik'
            join game.characters ch on ch.id = r.char_id
           order by r.honor desc, r.wins desc, r.updated_at
           limit greatest(1, least(coalesce(p_limit, 50), 200))) x
$$;

create function game.boss_leaderboard(p_boss uuid, p_limit integer default 50) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.j order by x.rn), '[]'::jsonb)
    from (select row_number() over (order by d.damage desc, d.last_hit_at) as rn,
                 jsonb_build_object('rank', row_number() over (order by d.damage desc, d.last_hit_at),
                                    'char_id', ch.id, 'name', ch.name, 'class', ch.class_id,
                                    'damage', d.damage, 'hits', d.hits) as j
            from game.world_boss_damage d
            join game.characters ch on ch.id = d.char_id
           where d.boss_id = p_boss
           order by d.damage desc, d.last_hit_at
           limit greatest(1, least(coalesce(p_limit, 50), 200))) x
$$;

-- ---------------------------------------------------------------------------
-- Sunucu RPC'leri (service_role: Edge Function / ileride pg_cron)
-- ---------------------------------------------------------------------------
create function game.svc_boss_spawn(p_enemy text, p_hp bigint, p_hours integer, p_rewards jsonb,
                                    p_name text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_name text;
begin
  select coalesce(p_name, e.name) into v_name from game.enemies e where e.id = p_enemy;
  if v_name is null then
    raise exception 'IG_ENEMY: Bilinmeyen düşman.' using errcode = 'P0001';
  end if;
  insert into game.world_bosses (enemy_id, name, max_hp, hp, ends_at, rewards)
  values (p_enemy, v_name, p_hp, p_hp, now() + make_interval(hours => p_hours), coalesce(p_rewards, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end $$;

-- Düşen ya da süresi dolan boss'un ödüllerini dağıtır (bir kez). Kilit sırası: boss → karakterler.
create function game.svc_boss_finalize(p_boss uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_b     game.world_bosses;
  v_n     integer;
  v_r     record;
  v_tier  text;
  v_lvl   integer;
  v_names text;
  v_last  text;
begin
  select * into v_b from game.world_bosses where id = p_boss for update;
  if not found then
    raise exception 'IG_BOSS: Boss bulunamadı.' using errcode = 'P0001';
  end if;
  if v_b.finalized_at is not null then
    return jsonb_build_object('boss_id', v_b.id, 'already', true);
  end if;
  if v_b.status = 'aktif' then
    if v_b.hp > 0 and now() < v_b.ends_at then
      raise exception 'IG_BOSS: Boss hâlâ ayakta.' using errcode = 'P0001';
    end if;
    v_b.status := case when v_b.hp = 0 then 'dusuruldu' else 'kacti' end;
    update game.world_bosses set status = v_b.status where id = v_b.id;
  end if;

  select e.level into v_lvl from game.enemies e where e.id = v_b.enemy_id;
  select count(*) into v_n from game.world_boss_damage where boss_id = v_b.id and damage > 0;

  for v_r in
    select d.char_id, row_number() over (order by d.damage desc, d.last_hit_at) as rn
      from game.world_boss_damage d
     where d.boss_id = v_b.id and d.damage > 0
     order by d.char_id   -- karakter kilitleri id sırasıyla
  loop
    v_tier := case
      when v_b.status = 'kacti' then 'katilim'
      when v_r.rn <= ceil(v_n * 0.05) then 'ilk5'
      when v_r.rn <= ceil(v_n * 0.25) then 'ilk25'
      else 'katilim' end;
    perform game._grant(v_r.char_id, coalesce(v_b.rewards -> v_tier, v_b.rewards -> 'katilim'),
                        'dunya_bossu_' || v_tier, v_b.id, v_lvl);
  end loop;

  if v_b.status = 'dusuruldu' and v_b.last_hit_char is not null then
    perform game._grant(v_b.last_hit_char, v_b.rewards -> 'son_vurus', 'dunya_bossu_son_vurus', v_b.id, v_lvl);
  end if;

  update game.world_bosses set finalized_at = now() where id = v_b.id;

  if v_b.status = 'dusuruldu' then
    select string_agg(x.name, ', ' order by x.damage desc) into v_names
      from (select ch.name, d.damage from game.world_boss_damage d
              join game.characters ch on ch.id = d.char_id
             where d.boss_id = v_b.id order by d.damage desc limit 3) x;
    select ch.name into v_last from game.characters ch where ch.id = v_b.last_hit_char;
    perform game._tellal_announce('dunya_bossu', v_b.id::text,
      left('Şehir Tellalı · ' || v_b.name || ' düştü', 90),
      format(E'[b]%s fermanıdır.[/b]\n\nSınır kapısını kuşatan %s, %s yiğidin ortak hücumuyla düştü.\n\nSon vuruş: [b]%s[/b]\nEn çok kan dökenler: %s\n\n[i]Interregnum''dan Şehir Tellalı bildirir.[/i]',
             coalesce(game._cfg_text('era_label'), 'Interregnum'), v_b.name, v_n,
             coalesce(v_last, 'bilinmiyor'), coalesce(v_names, '—')));
  end if;

  return jsonb_build_object('boss_id', v_b.id, 'status', v_b.status, 'participants', v_n);
end $$;

-- Süresi dolmuş aktif boss'ları kapatır.
create function game.svc_boss_expire_due() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_n integer := 0;
begin
  for v_id in
    select id from game.world_bosses
     where finalized_at is null and (status <> 'aktif' or ends_at <= now() or hp = 0)
  loop
    perform game.svc_boss_finalize(v_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create function game.svc_bounty_spawn(p_enemy text, p_kind text, p_title text, p_hint text,
                                      p_hours integer, p_reward jsonb, p_energy integer default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  insert into game.bounties (enemy_id, kind, title, hint, ends_at, reward, energy_cost)
  values (p_enemy, p_kind, p_title, coalesce(p_hint, ''), now() + make_interval(hours => p_hours),
          coalesce(p_reward, '{}'::jsonb), p_energy)
  returning id into v_id;
  return v_id;
end $$;

-- Şeref Ligi sezonunu kapatır: Arena Lordu, lig ödülleri, yarı yarıya sıfırlanan yeni sezon.
create function game.svc_arena_season_close(p_force boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_s       game.arena_seasons;
  v_new     integer;
  v_lord    uuid;
  v_name    text;
  v_start   integer := game._cfg_int('arena_honor_start');
  v_rewards jsonb := coalesce(game._cfg('arena_season_rewards'), '{}'::jsonb);
  v_r       record;
begin
  select * into v_s from game.arena_seasons where status = 'acik' for update;
  if not found then
    return jsonb_build_object('closed', false);
  end if;
  if now() < v_s.ends_at and not coalesce(p_force, false) then
    raise exception 'IG_SEASON: Sezon henüz bitmedi.' using errcode = 'P0001';
  end if;

  select r.char_id into v_lord from game.arena_ratings r
   where r.season_id = v_s.id and r.wins + r.losses + r.draws >= game._cfg_int('arena_lord_min_matches')
   order by r.honor desc, r.wins desc, r.updated_at
   limit 1;

  for v_r in select r.char_id, r.league from game.arena_ratings r where r.season_id = v_s.id order by r.char_id loop
    if v_rewards ? v_r.league::text then
      perform game._grant(v_r.char_id, v_rewards -> v_r.league::text, 'arena_sezon', null, null);
    end if;
  end loop;

  update game.arena_seasons set status = 'kapandi', closed_at = now(), lord_char = v_lord where id = v_s.id;
  insert into game.arena_seasons (starts_at, ends_at)
  values (now(), now() + make_interval(days => game._cfg_int('arena_season_days')))
  returning id into v_new;
  insert into game.arena_ratings (season_id, char_id, honor, league)
  select v_new, r.char_id, round(v_start + (r.honor - v_start) / 2.0)::integer,
         game._league_for(round(v_start + (r.honor - v_start) / 2.0)::integer)
    from game.arena_ratings r where r.season_id = v_s.id;

  if v_lord is not null then
    select ch.name into v_name from game.characters ch where ch.id = v_lord;
    perform game._tellal_announce('arena_lordu', 'sezon-' || v_s.id,
      left('Şehir Tellalı · Darağacı Meydanı''nın yeni Lordu: ' || v_name, 90),
      format(E'[b]%s fermanıdır.[/b]\n\nBir haftalık kan ve barut sona erdi. Darağacı Meydanı''nın Şeref Ligi''nde zirveye çıkan [b]%s[/b], bu hafta Arena Lordu unvanını taşıyacak.\n\n[i]Interregnum''dan Şehir Tellalı bildirir.[/i]',
             coalesce(game._cfg_text('era_label'), 'Interregnum'), v_name));
  end if;

  return jsonb_build_object('closed', v_s.id, 'lord', v_lord, 'new_season', v_new);
end $$;

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler
-- ---------------------------------------------------------------------------
alter table game.world_bosses      enable row level security;
alter table game.world_boss_damage enable row level security;
alter table game.bounties          enable row level security;
alter table game.bounty_claims     enable row level security;
alter table game.arena_seasons     enable row level security;
alter table game.arena_ratings     enable row level security;

create policy world_bosses_read      on game.world_bosses      for select to authenticated using (true);
create policy world_boss_damage_read on game.world_boss_damage for select to authenticated using (true);
create policy bounties_read          on game.bounties          for select to authenticated using (true);
create policy bounty_claims_own      on game.bounty_claims     for select to authenticated
  using (char_id = (select game.my_char_id()));
create policy arena_seasons_read     on game.arena_seasons     for select to authenticated using (true);
create policy arena_ratings_read     on game.arena_ratings     for select to authenticated using (true);

grant select on game.world_bosses, game.world_boss_damage, game.bounties, game.bounty_claims,
                game.arena_seasons, game.arena_ratings
  to authenticated;

revoke execute on all functions in schema game from public;
grant execute on function
  game.arena_opponents(),
  game.arena_leaderboard(integer),
  game.boss_leaderboard(uuid, integer)
to authenticated;
grant execute on function
  game.svc_boss_spawn(text, bigint, integer, jsonb, text),
  game.svc_boss_finalize(uuid),
  game.svc_boss_expire_due(),
  game.svc_bounty_spawn(text, text, text, text, integer, jsonb, integer),
  game.svc_arena_season_close(boolean)
to service_role;
