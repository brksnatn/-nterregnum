-- Interregnum 08 · Cemiyetler (lonca): konaklar, 4 kademeli hiyerarşi, 4 ortak bina,
-- başvurular, ortak kasa; Cemiyet Baskını ve Cemiyet Savaşı kayıt tabloları.
--
-- Hiyerarşi: Üstat (kurucu) > Kâhya (üye alımı, savaş ilanı, bina) > Kıdemli (baskın,
-- kasa defteri) > Çırak. Kapasite 10 + 2 × Ana Konak seviyesi, en fazla 30.
-- Diğer binalar Ana Konak seviyesini geçemez. Kasadan çekme yoktur: kasa yalnızca
-- bina yükseltmede harcanır (altın yakma; oyuncular arası altın aktarımı kanalı açılmaz).
--
-- guilds.forum_topic_id → public.topics(id): Cemiyet Diplomasi konusu. Forum konusu
-- silinirse bağlantı NULL olur; forum tablosuna yazılan bir şey yoktur.
-- Baskın ve savaşların çözümü savaş motoruna (Adım 2) bağlı olduğundan burada yalnızca
-- tabloları kurulur.

create table game.guilds (
  id             uuid primary key default gen_random_uuid(),
  name           text not null,
  tag            text not null,
  description    text not null default '',
  emblem_path    text,
  treasury       bigint not null default 0,
  lv_konak       smallint not null default 0,
  lv_kutuphane   smallint not null default 0,
  lv_mahzen      smallint not null default 0,
  lv_savas_odasi smallint not null default 0,
  forum_topic_id uuid references public.topics(id) on delete set null,
  created_by     uuid references game.characters(id) on delete set null,
  created_at     timestamptz not null default now(),
  constraint guilds_name_chk check (char_length(name) between 3 and 40 and name = btrim(name) and name !~ '\s\s'),
  constraint guilds_tag_chk check (tag ~ '^[A-ZÇĞİÖŞÜ]{2,5}$'),
  constraint guilds_desc_chk check (char_length(description) <= 400),
  constraint guilds_emblem_chk check (emblem_path is null or emblem_path ~ '^emblems/[A-Za-z0-9_/-]{1,80}\.(webp|png|svg)$'),
  constraint guilds_treasury_chk check (treasury >= 0),
  constraint guilds_levels_chk check (
    lv_konak between 0 and 10 and lv_kutuphane between 0 and 10 and
    lv_mahzen between 0 and 10 and lv_savas_odasi between 0 and 10)
);
create unique index guilds_name_key on game.guilds (lower(name));
create unique index guilds_tag_key on game.guilds (tag);

create table game.guild_members (
  char_id   uuid primary key references game.characters(id) on delete cascade,  -- karakter başına tek cemiyet
  guild_id  uuid not null references game.guilds(id) on delete cascade,
  rank      game.guild_rank not null default 'cirak',
  joined_at timestamptz not null default now()
);
create index guild_members_guild_idx on game.guild_members (guild_id);
create unique index guild_members_one_ustat_key on game.guild_members (guild_id) where rank = 'ustat';

create table game.guild_applications (
  guild_id   uuid not null references game.guilds(id) on delete cascade,
  char_id    uuid not null references game.characters(id) on delete cascade,
  message    text not null default '',
  created_at timestamptz not null default now(),
  primary key (guild_id, char_id),
  constraint guild_applications_msg_chk check (char_length(message) <= 200)
);
create index guild_applications_char_idx on game.guild_applications (char_id);

-- Haftalık ortak PvE baskını (5–10 kat).
create table game.guild_raids (
  id            uuid primary key default gen_random_uuid(),
  guild_id      uuid not null references game.guilds(id) on delete cascade,
  week_start    date not null,
  max_floor     smallint not null default 5,
  floor_reached smallint not null default 0,
  state         jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now(),
  unique (guild_id, week_start),
  constraint guild_raids_floor_chk check (max_floor between 5 and 10 and floor_reached between 0 and max_floor)
);

-- Cemiyet Savaşı: ilan + 12 saat hazırlık, sonra düşükten yükseğe Gambit eleme zinciri.
create table game.guild_wars (
  id             uuid primary key default gen_random_uuid(),
  attacker_guild uuid not null references game.guilds(id) on delete cascade,
  defender_guild uuid not null references game.guilds(id) on delete cascade,
  declared_by    uuid references game.characters(id) on delete set null,
  status         text not null default 'hazirlik',
  declared_at    timestamptz not null default now(),
  starts_at      timestamptz not null,
  finished_at    timestamptz,
  winner_guild   uuid references game.guilds(id) on delete set null,
  summary        jsonb not null default '{}'::jsonb,
  constraint guild_wars_status_chk check (status in ('hazirlik', 'suruyor', 'bitti', 'iptal')),
  constraint guild_wars_sides_chk check (attacker_guild <> defender_guild),
  constraint guild_wars_time_chk check (starts_at >= declared_at)
);
create unique index guild_wars_active_pair_key on game.guild_wars
  (least(attacker_guild, defender_guild), greatest(attacker_guild, defender_guild))
  where status in ('hazirlik', 'suruyor');

create table game.guild_war_matches (
  id            bigint generated always as identity primary key,
  war_id        uuid not null references game.guild_wars(id) on delete cascade,
  round         smallint not null,
  attacker_char uuid references game.characters(id) on delete set null,
  defender_char uuid references game.characters(id) on delete set null,
  battle_id     uuid references game.battles(id) on delete set null,
  winner_char   uuid references game.characters(id) on delete set null,
  created_at    timestamptz not null default now(),
  constraint guild_war_matches_round_chk check (round between 1 and 100)
);
create index guild_war_matches_war_idx on game.guild_war_matches (war_id, round);

-- Kasa hareketleri de altın defterine düşer.
alter table game.ledger
  add constraint ledger_guild_fk foreign key (guild_id) references game.guilds(id) on delete cascade;

-- ---------------------------------------------------------------------------
-- Yardımcılar
-- ---------------------------------------------------------------------------
create function game.my_guild_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.guild_id from game.guild_members m
    join game.characters c on c.id = m.char_id
   where c.user_id = auth.uid()
$$;

create function game.my_guild_rank() returns game.guild_rank
language sql stable security definer set search_path = '' as $$
  select m.rank from game.guild_members m
    join game.characters c on c.id = m.char_id
   where c.user_id = auth.uid()
$$;

create function game._guild_capacity(p_konak integer) returns integer
language sql stable set search_path = '' as $$
  select least(game._cfg_int('guild_capacity_max'),
               game._cfg_int('guild_capacity_base') + game._cfg_int('guild_capacity_per_konak') * p_konak)
$$;

create function game._guild_gold(p_guild uuid, p_delta bigint, p_reason text, p_actor uuid) returns bigint
language plpgsql set search_path = '' as $$
declare v_balance bigint;
begin
  update game.guilds set treasury = treasury + p_delta
   where id = p_guild and treasury + p_delta >= 0
  returning treasury into v_balance;
  if not found then
    raise exception 'IG_TREASURY: Cemiyet kasasında yeterli altın yok.' using errcode = 'P0001';
  end if;
  insert into game.ledger (guild_id, actor_id, delta, balance, reason)
  values (p_guild, p_actor, p_delta, v_balance, p_reason);
  return v_balance;
end $$;

-- Oturumdaki üyenin cemiyet satırını kilitler; en az p_min rütbe ister.
create function game._my_membership(p_me uuid, p_min game.guild_rank) returns game.guild_members
language plpgsql set search_path = '' as $$
declare v_m game.guild_members;
begin
  select * into v_m from game.guild_members where char_id = p_me;
  if not found then
    raise exception 'IG_NO_GUILD: Bir cemiyete üye değilsin.' using errcode = 'P0001';
  end if;
  if v_m.rank < p_min then
    raise exception 'IG_RANK: Bu işlem için rütben yetmiyor.' using errcode = 'P0001';
  end if;
  perform 1 from game.guilds where id = v_m.guild_id for update;
  return v_m;
end $$;

-- Üye ayrılınca: kimse kalmadıysa cemiyet dağılır (kasa yanar); Üstat ayrıldıysa en
-- kıdemli üye Üstat olur.
create function game._guild_members_after_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from game.guild_members where guild_id = old.guild_id) then
    delete from game.guilds where id = old.guild_id;
  elsif old.rank = 'ustat' then
    update game.guild_members set rank = 'ustat'
     where char_id = (select m.char_id from game.guild_members m
                       where m.guild_id = old.guild_id
                       order by m.rank desc, m.joined_at, m.char_id limit 1);
  end if;
  return null;
end $$;
create trigger guild_members_after_delete after delete on game.guild_members
  for each row execute function game._guild_members_after_delete();

-- ---------------------------------------------------------------------------
-- İstemci RPC'leri
-- ---------------------------------------------------------------------------
create function game.guild_create(p_name text, p_tag text, p_description text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   game.characters;
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_tag  text := upper(btrim(coalesce(p_tag, '')));
  v_id   uuid;
begin
  v_me := game._me();
  if v_me.level < game._cfg_int('guild_found_level') then
    raise exception 'IG_LEVEL: Cemiyet kurmak için seviye % gerekir.', game._cfg_int('guild_found_level') using errcode = 'P0001';
  end if;
  if exists (select 1 from game.guild_members where char_id = v_me.id) then
    raise exception 'IG_IN_GUILD: Zaten bir cemiyettesin.' using errcode = 'P0001';
  end if;
  perform game._gold(v_me.id, -game._cfg_int('guild_found_gold'), 'cemiyet_kurulus', null);
  begin
    insert into game.guilds (name, tag, description, created_by)
    values (v_name, v_tag, left(coalesce(p_description, ''), 400), v_me.id)
    returning id into v_id;
  exception
    when unique_violation then
      raise exception 'IG_GUILD_NAME: Bu isim ya da etiket alınmış.' using errcode = 'P0001';
    when check_violation then
      raise exception 'IG_GUILD_NAME: İsim 3–40 karakter, etiket 2–5 büyük harf olmalı.' using errcode = 'P0001';
  end;
  insert into game.guild_members (char_id, guild_id, rank) values (v_me.id, v_id, 'ustat');
  delete from game.guild_applications where char_id = v_me.id;
  return jsonb_build_object('guild_id', v_id);
end $$;

create function game.guild_apply(p_guild uuid, p_message text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me();
  if exists (select 1 from game.guild_members where char_id = v_me.id) then
    raise exception 'IG_IN_GUILD: Zaten bir cemiyettesin.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from game.guilds where id = p_guild) then
    raise exception 'IG_GUILD: Cemiyet bulunamadı.' using errcode = 'P0001';
  end if;
  if (select count(*) from game.guild_applications where char_id = v_me.id) >= game._cfg_int('guild_max_applications') then
    raise exception 'IG_APPLICATIONS: Bekleyen başvuru sınırına ulaştın.' using errcode = 'P0001';
  end if;
  insert into game.guild_applications (guild_id, char_id, message)
  values (p_guild, v_me.id, left(coalesce(p_message, ''), 200))
  on conflict (guild_id, char_id) do update set message = excluded.message;
  return jsonb_build_object('applied', p_guild);
end $$;

create function game.guild_application_cancel(p_guild uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me();
  delete from game.guild_applications where guild_id = p_guild and char_id = v_me.id;
  return jsonb_build_object('cancelled', p_guild);
end $$;

-- Kâhya ve üstü başvuruyu kabul / ret eder.
create function game.guild_decide(p_char uuid, p_accept boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members; v_g game.guilds;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'kahya');
  select * into v_g from game.guilds where id = v_m.guild_id;
  if not exists (select 1 from game.guild_applications where guild_id = v_g.id and char_id = p_char) then
    raise exception 'IG_APPLICATION: Başvuru bulunamadı.' using errcode = 'P0001';
  end if;
  if not coalesce(p_accept, false) then
    delete from game.guild_applications where guild_id = v_g.id and char_id = p_char;
    return jsonb_build_object('accepted', false);
  end if;
  if (select count(*) from game.guild_members where guild_id = v_g.id) >= game._guild_capacity(v_g.lv_konak) then
    raise exception 'IG_GUILD_FULL: Konak dolu; Ana Konak''ı yükseltin.' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.guild_members where char_id = p_char) then
    delete from game.guild_applications where char_id = p_char;
    return jsonb_build_object('accepted', false, 'reason', 'baska_cemiyette');
  end if;
  insert into game.guild_members (char_id, guild_id, rank) values (p_char, v_g.id, 'cirak');
  delete from game.guild_applications where char_id = p_char;
  return jsonb_build_object('accepted', true);
end $$;

create function game.guild_leave() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'cirak');
  delete from game.guild_members where char_id = v_me.id;
  return jsonb_build_object('left', v_m.guild_id);
end $$;

-- Kâhya ve üstü, kendinden düşük rütbedeki üyeyi çıkarır.
create function game.guild_kick(p_char uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members; v_t game.guild_members;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'kahya');
  select * into v_t from game.guild_members where char_id = p_char and guild_id = v_m.guild_id;
  if not found or v_t.rank >= v_m.rank then
    raise exception 'IG_RANK: Bu üyeyi çıkaramazsın.' using errcode = 'P0001';
  end if;
  delete from game.guild_members where char_id = p_char;
  return jsonb_build_object('kicked', p_char);
end $$;

-- Rütbe atamak yalnızca Üstat'ındır; 'ustat' atamak Üstatlığı devreder.
create function game.guild_set_rank(p_char uuid, p_rank game.guild_rank) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'ustat');
  if p_char = v_me.id or not exists (select 1 from game.guild_members where char_id = p_char and guild_id = v_m.guild_id) then
    raise exception 'IG_RANK: Üye bulunamadı.' using errcode = 'P0001';
  end if;
  if p_rank = 'ustat' then
    update game.guild_members set rank = 'kahya' where char_id = v_me.id;
  end if;
  update game.guild_members set rank = p_rank where char_id = p_char;
  return jsonb_build_object('char_id', p_char, 'rank', p_rank);
end $$;

create function game.guild_deposit(p_amount bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members; v_bal bigint;
begin
  v_me := game._me();
  if p_amount is null or p_amount < 1 then
    raise exception 'IG_AMOUNT: Geçersiz miktar.' using errcode = 'P0001';
  end if;
  v_m := game._my_membership(v_me.id, 'cirak');
  perform game._gold(v_me.id, -p_amount, 'cemiyet_bagis', v_m.guild_id);
  v_bal := game._guild_gold(v_m.guild_id, p_amount, 'bagis', v_me.id);
  return jsonb_build_object('treasury', v_bal);
end $$;

-- p_building: 'konak' | 'kutuphane' | 'mahzen' | 'savas_odasi'. Bedel kasadan yakılır.
create function game.guild_upgrade(p_building text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members; v_g game.guilds; v_lv integer; v_cost bigint;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'kahya');
  select * into v_g from game.guilds where id = v_m.guild_id;
  v_lv := case p_building
            when 'konak' then v_g.lv_konak when 'kutuphane' then v_g.lv_kutuphane
            when 'mahzen' then v_g.lv_mahzen when 'savas_odasi' then v_g.lv_savas_odasi end;
  if v_lv is null then
    raise exception 'IG_BUILDING: Bilinmeyen bina.' using errcode = 'P0001';
  end if;
  if v_lv >= game._cfg_int('guild_building_max') then
    raise exception 'IG_BUILDING: Bina en üst seviyede.' using errcode = 'P0001';
  end if;
  if p_building <> 'konak' and v_lv + 1 > v_g.lv_konak then
    raise exception 'IG_KONAK: Önce Ana Konak''ı yükseltin.' using errcode = 'P0001';
  end if;
  v_cost := (game._cfg('guild_building_costs') ->> v_lv)::bigint;
  perform game._guild_gold(v_g.id, -v_cost, 'bina_' || p_building, v_me.id);
  update game.guilds set
    lv_konak       = lv_konak       + (p_building = 'konak')::integer,
    lv_kutuphane   = lv_kutuphane   + (p_building = 'kutuphane')::integer,
    lv_mahzen      = lv_mahzen      + (p_building = 'mahzen')::integer,
    lv_savas_odasi = lv_savas_odasi + (p_building = 'savas_odasi')::integer
  where id = v_g.id;
  return jsonb_build_object('building', p_building, 'level', v_lv + 1, 'cost', v_cost);
end $$;

create function game.guild_update(p_description text, p_emblem_path text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'kahya');
  if p_emblem_path is not null
     and not exists (select 1 from storage.objects o where o.bucket_id = 'game-assets' and o.name = p_emblem_path) then
    raise exception 'IG_EMBLEM: Arma game-assets içinde bulunamadı.' using errcode = 'P0001';
  end if;
  update game.guilds
     set description = left(coalesce(p_description, description), 400),
         emblem_path = coalesce(p_emblem_path, emblem_path)
   where id = v_m.guild_id;
  return jsonb_build_object('guild_id', v_m.guild_id);
end $$;

-- Cemiyet Diplomasi konusu: bir cemiyet üyesinin açtığı forum konusuna bağlanır (NULL: bağı kaldırır).
create function game.guild_link_topic(p_topic uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_m game.guild_members;
begin
  v_me := game._me();
  v_m := game._my_membership(v_me.id, 'kahya');
  if p_topic is not null and not exists (
       select 1 from public.topics t
         join game.characters ch on ch.user_id = t.author_id
         join game.guild_members gm on gm.char_id = ch.id
        where t.id = p_topic and gm.guild_id = v_m.guild_id) then
    raise exception 'IG_TOPIC: Konu bulunamadı ya da cemiyet üyelerinden biri açmamış.' using errcode = 'P0001';
  end if;
  update game.guilds set forum_topic_id = p_topic where id = v_m.guild_id;
  return jsonb_build_object('guild_id', v_m.guild_id, 'forum_topic_id', p_topic);
end $$;

-- Cemiyet sayfası: üyeler (ad, sınıf, seviye, rütbe).
create function game.guild_roster(p_guild uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'char_id', c.id, 'name', c.name, 'class', c.class_id, 'level', c.level,
           'rank', m.rank, 'joined_at', m.joined_at)
           order by m.rank desc, c.level desc, c.name), '[]'::jsonb)
    from game.guild_members m join game.characters c on c.id = m.char_id
   where m.guild_id = p_guild
$$;

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler
-- ---------------------------------------------------------------------------
alter table game.guilds             enable row level security;
alter table game.guild_members      enable row level security;
alter table game.guild_applications enable row level security;
alter table game.guild_raids        enable row level security;
alter table game.guild_wars         enable row level security;
alter table game.guild_war_matches  enable row level security;

create policy guilds_read        on game.guilds            for select to authenticated using (true);
create policy guild_members_read on game.guild_members     for select to authenticated using (true);
create policy guild_wars_read    on game.guild_wars        for select to authenticated using (true);
create policy guild_matches_read on game.guild_war_matches for select to authenticated using (true);
create policy guild_raids_own    on game.guild_raids       for select to authenticated
  using (guild_id = (select game.my_guild_id()));
create policy guild_applications_read on game.guild_applications for select to authenticated
  using (char_id = (select game.my_char_id())
         or (guild_id = (select game.my_guild_id()) and (select game.my_guild_rank()) >= 'kahya'));
-- Kasa defteri: Kıdemli ve üstü.
create policy ledger_guild on game.ledger for select to authenticated
  using (guild_id is not null and guild_id = (select game.my_guild_id())
         and (select game.my_guild_rank()) >= 'kidemli');

grant select on game.guilds, game.guild_members, game.guild_applications, game.guild_raids,
                game.guild_wars, game.guild_war_matches
  to authenticated;

revoke execute on all functions in schema game from public;
grant execute on function
  game.my_guild_id(),
  game.my_guild_rank(),
  game.guild_create(text, text, text),
  game.guild_apply(uuid, text),
  game.guild_application_cancel(uuid),
  game.guild_decide(uuid, boolean),
  game.guild_leave(),
  game.guild_kick(uuid),
  game.guild_set_rank(uuid, game.guild_rank),
  game.guild_deposit(bigint),
  game.guild_upgrade(text),
  game.guild_update(text, text),
  game.guild_link_topic(uuid),
  game.guild_roster(uuid)
to authenticated;
