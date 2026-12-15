-- Interregnum 06 · d20 savaş kayıtları ve sunucu otoriteli savaş akışı.
--
-- Akış (Adım 2'deki TypeScript Edge Function "battle" bu fonksiyonları service_role
-- ile çağırır; istemci hiçbir zar atmaz):
--   1. svc_battle_start  : karakteri kilitler, enerji/bilet düşer, iki tarafın anlık
--                          görüntüsünü ve SQL'de üretilen tohumu (seed) kaydeder.
--   2. Motor (TS)        : tohumdan deterministik olarak turları çözer.
--   3. svc_battle_commit : sürüm kontrolüyle günlüğü ekler; savaş bittiyse ödülleri
--                          (XP, altın, ganimet zarları) aynı transaction'da verir.
--      Canlı modda her tur bir commit'tir; "Gambit ile Hızlı Çöz" tek commit'tir.
-- Tohum savaş sürerken ayrı tabloda saklanır (istemci okuyamaz), bittiğinde
-- battles.seed'e açılır: her savaş sonradan aynı motor sürümüyle yeniden oynatılabilir.
-- Kontratın 3 sahnesi (yetenek zarı → savaş → ganimet) tek savaş kaydında tutulur.

create table game.battles (
  id             uuid primary key default gen_random_uuid(),
  kind           game.battle_kind not null,
  mode           text not null default 'gambit',
  status         game.battle_status not null default 'devam',
  attacker_id    uuid not null references game.characters(id) on delete cascade,
  defender_id    uuid references game.characters(id) on delete set null,
  enemy_id       text references game.enemies(id),
  ref_id         text,                               -- kontrat / kat / boss / kelle kimliği
  engine_version text not null,
  snapshot       jsonb not null,                     -- savaş başı: kurallar, iki taraf, bağlam
  state          jsonb not null default '{}'::jsonb, -- canlı mod ara durumu
  log            jsonb not null default '[]'::jsonb, -- okunabilir d20 günlüğü (tur tur)
  turns          smallint not null default 0,
  result         game.battle_result,
  rewards        jsonb not null default '{}'::jsonb,
  damage_dealt   bigint not null default 0,
  seed           bigint,                             -- savaş bitince açıklanır
  version        integer not null default 0,
  created_at     timestamptz not null default now(),
  finished_at    timestamptz,
  constraint battles_mode_chk check (mode in ('canli', 'gambit')),
  constraint battles_pvp_mode_chk check (kind not in ('arena', 'cemiyet_savasi') or mode = 'gambit'),
  constraint battles_defender_chk check (defender_id is null or kind in ('arena', 'cemiyet_savasi')),
  constraint battles_result_chk check ((status = 'bitti') = (result is not null)),
  constraint battles_seed_chk check (status = 'bitti' or seed is null),
  constraint battles_log_chk check (jsonb_typeof(log) = 'array'),
  constraint battles_turns_chk check (turns between 0 and 200),
  constraint battles_ref_chk check (ref_id is null or char_length(ref_id) <= 64)
);
create index battles_attacker_idx on game.battles (attacker_id, created_at desc);
create index battles_defender_idx on game.battles (defender_id, created_at desc) where defender_id is not null;
-- Karakter başına en fazla bir açık savaş.
create unique index battles_one_open_key on game.battles (attacker_id) where status = 'devam';

create table game.battle_seeds (
  battle_id uuid primary key references game.battles(id) on delete cascade,
  seed      bigint not null
);

-- ---------------------------------------------------------------------------
-- Anlık görüntü yardımcıları
-- ---------------------------------------------------------------------------
create function game._battle_rules() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'bloody_mist_turn',   game._cfg_int('bloody_mist_turn'),
    'bloody_mist_pct',    game._cfg_int('bloody_mist_pct'),
    'turn_cap',           game._cfg_int('turn_cap'),
    'potions_per_battle', game._cfg_int('potions_per_battle'))
$$;

create function game._enemy_snapshot(p_enemy text) returns jsonb
language sql stable set search_path = '' as $$
  select (to_jsonb(e) - 'loot_table_id' - 'xp' - 'gold_min' - 'gold_max')
         || jsonb_build_object('type', 'dusman')
    from game.enemies e where e.id = p_enemy
$$;

-- Karakterin savaş anındaki tam görüntüsü (statlar, kuşanılı eşyalar, yetenekler,
-- Taktik Planı, kemer, cemiyet binaları). p_context: 'pve' | 'pvp'.
create function game._combatant(p_char uuid, p_context text) returns jsonb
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
                 'affixes', i.affixes, 'legendary', lp.rule_key, 'socket', sd.effect,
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
      'guild', (select jsonb_build_object('kutuphane', gu.lv_kutuphane, 'mahzen', gu.lv_mahzen,
                                          'savas_odasi', gu.lv_savas_odasi)
                  from game.guild_members m join game.guilds gu on gu.id = m.guild_id
                 where m.char_id = ch.id))
      from game.characters ch
      join game.classes cl on cl.id = ch.class_id
     where ch.id = p_char);
end $$;

-- Ödül paketindeki eksik xp / gold / loot_table anahtarlarını düşmandan tamamlar.
create function game._enemy_reward(p_base jsonb, p_enemy text) returns jsonb
language plpgsql stable set search_path = '' as $$
declare v_e game.enemies; v_out jsonb := coalesce(p_base, '{}'::jsonb);
begin
  select * into v_e from game.enemies where id = p_enemy;
  if not found then
    return v_out;
  end if;
  if not v_out ? 'xp' then
    v_out := v_out || jsonb_build_object('xp', v_e.xp);
  end if;
  if not v_out ? 'gold' then
    v_out := v_out || jsonb_build_object('gold', jsonb_build_array(v_e.gold_min, v_e.gold_max));
  end if;
  if not v_out ? 'loot_table' and v_e.loot_table_id is not null then
    v_out := v_out || jsonb_build_object('loot_table', v_e.loot_table_id);
  end if;
  return v_out;
end $$;

-- ---------------------------------------------------------------------------
-- Sunucu RPC'leri (yalnızca service_role: Edge Function)
-- ---------------------------------------------------------------------------
-- p_user: Edge Function'ın doğruladığı oturum sahibinin auth.users kimliği.
-- p_ref : kontrat kimliği | kat numarası | boss uuid | kelle uuid. Arena için p_opponent.
create function game.svc_battle_start(p_user uuid, p_kind game.battle_kind, p_ref text,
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
                 select jsonb_agg(game._enemy_snapshot(w.eid) order by w.ord)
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

-- Kullanıcının açık savaşını (ya da verilen savaşı) tohumuyla birlikte döndürür.
create function game.svc_battle_load(p_user uuid, p_battle uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_out jsonb;
begin
  select to_jsonb(b) || jsonb_build_object('secret_seed', s.seed) into v_out
    from game.battles b
    join game.battle_seeds s on s.battle_id = b.id
    join game.characters ch on ch.id = b.attacker_id
   where ch.user_id = p_user and b.status = 'devam'
     and (p_battle is null or b.id = p_battle);
  return v_out;
end $$;

-- Tur(lar)ı işler; p_result doluysa savaşı bitirir ve ödülleri verir.
-- Aynı bitiş isteği tekrar gelirse (ağ yeniden denemesi) mevcut sonucu döndürür.
-- p_potions: [{"id":"iksir_kimligi","qty":1}] — savaşta içilen iksirler (kemerden düşülür).
create function game.svc_battle_commit(p_battle uuid, p_version integer, p_state jsonb, p_log jsonb,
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

  -- Savaş bitti. Kilit sırası: savaş → (boss) → karakter.
  if v_b.kind = 'boss' then
    perform 1 from game.world_bosses where id = game._uuid(v_b.ref_id) for update;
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
-- İstemci RPC'si: açık PvE savaşından çekilmek (ödülsüz; harcanan enerji/bilet dönmez).
-- ---------------------------------------------------------------------------
create function game.battle_forfeit() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_id uuid;
begin
  v_me := game._me();
  update game.battles b
     set status = 'bitti', result = 'kacis', finished_at = now(), version = version + 1,
         seed = (select s.seed from game.battle_seeds s where s.battle_id = b.id)
   where b.attacker_id = v_me.id and b.status = 'devam' and b.kind not in ('arena', 'cemiyet_savasi')
  returning b.id into v_id;
  if v_id is null then
    raise exception 'IG_NO_BATTLE: Çekilebileceğin açık bir savaş yok.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('battle_id', v_id, 'result', 'kacis');
end $$;

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler
-- ---------------------------------------------------------------------------
alter table game.battles      enable row level security;
alter table game.battle_seeds enable row level security;   -- politika yok: istemci asla okuyamaz

-- Kendi savaşları ve kendisine yapılan arena saldırıları.
create policy battles_participant on game.battles for select to authenticated
  using (attacker_id = (select game.my_char_id()) or defender_id = (select game.my_char_id()));

grant select on game.battles to authenticated;

revoke execute on all functions in schema game from public;
grant execute on function game.battle_forfeit() to authenticated;
grant execute on function
  game.svc_battle_start(uuid, game.battle_kind, text, text, uuid, text),
  game.svc_battle_load(uuid, uuid),
  game.svc_battle_commit(uuid, integer, jsonb, jsonb, integer, game.battle_result, bigint, jsonb)
to service_role;
