-- Interregnum 05 · Karakterler, eşyalar (10 slot + affix), yığınlar, iksir kemeri,
-- Gambit (5 satır), Gece Nöbeti ve altın defteri.
--
-- İstemci bu tablolarda yalnızca KENDİ satırlarını okur; hiçbir tabloya doğrudan
-- yazamaz. Bütün değişiklikler aşağıdaki SECURITY DEFINER RPC'lerle, satır
-- kilitleriyle (FOR UPDATE) ve sunucuda atılan zarlarla yapılır.
--
-- Forumdan okunanlar: public.profiles (onay/yasak), public.site_settings (bakım).
-- Forum tablolarına yazılan hiçbir şey yoktur. characters.user_id → public.profiles(id)
-- yabancı anahtarı, forum hesabı silinince karakterin de silinmesini sağlar.

-- ---------------------------------------------------------------------------
-- Tablolar
-- ---------------------------------------------------------------------------
create table game.characters (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null unique references public.profiles(id) on delete cascade,
  name            text not null,
  class_id        game.class_id not null references game.classes(id),
  level           smallint not null default 1,
  xp              bigint not null default 0,
  str             smallint not null,
  dex             smallint not null,
  con             smallint not null,
  int             smallint not null,
  wis             smallint not null,
  cha             smallint not null,
  stat_points     smallint not null default 0,
  gold            bigint not null default 0,
  energy          smallint not null,
  energy_at       timestamptz not null default now(),
  arena_tickets   smallint not null,
  arena_at        timestamptz not null default now(),
  dungeon_tickets smallint not null,
  dungeon_at      timestamptz not null default now(),
  dungeon_floor   smallint not null default 0,      -- geçilen en derin kat
  portrait_path   text,                             -- game-assets içinde, örn. portraits/sovalye_1.webp
  title_id        text,                             -- seçili unvan (kozmetik; FK 10'da)
  frame_id        text,                             -- seçili portre çerçevesi (kozmetik; FK 10'da)
  public_card     boolean not null default true,    -- forum imza kartı / 88x31 rozet herkese açık mı
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint characters_name_chk check (
    char_length(name) between 3 and 20 and name = btrim(name) and name !~ '\s\s'
    and name ~ '^[[:alpha:]][[:alpha:] ''.-]*$'),
  constraint characters_level_chk check (level between 1 and 50),
  constraint characters_xp_chk check (xp >= 0),
  constraint characters_stats_chk check (
    str between 1 and 30 and dex between 1 and 30 and con between 1 and 30 and
    int between 1 and 30 and wis between 1 and 30 and cha between 1 and 30),
  constraint characters_points_chk check (stat_points >= 0),
  constraint characters_gold_chk check (gold >= 0),
  constraint characters_resources_chk check (energy >= 0 and arena_tickets >= 0 and dungeon_tickets >= 0),
  constraint characters_floor_chk check (dungeon_floor >= 0),
  constraint characters_portrait_chk check (
    portrait_path is null or portrait_path ~ '^portraits/[A-Za-z0-9_/-]{1,80}\.(webp|png|jpg|jpeg|avif)$')
);
create unique index characters_name_key on game.characters (lower(name));
create trigger characters_touch before update on game.characters
  for each row execute function game._touch();

create table game.items (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references game.characters(id) on delete cascade,
  base_id      text not null references game.item_bases(id),
  slot         game.equip_slot not null,          -- tabandan kopyalanır (tetikleyici)
  rarity       game.rarity not null,
  item_level   smallint not null,
  affixes      jsonb not null default '[]'::jsonb, -- [{"id":"guc","v":2}, …]
  legendary_id text references game.legendary_passives(id),
  upgrade      smallint not null default 0,        -- +0..+5 (kırılmaz yükseltme)
  socket_id    text references game.stack_defs(id),-- takılı rün / mühür
  bound_at     timestamptz,                        -- kuşanınca bağlanır (Bind on Equip)
  equipped     boolean not null default false,
  listed       boolean not null default false,     -- Kara Borsa'da
  source       text not null default '',
  created_at   timestamptz not null default now(),
  constraint items_level_chk check (item_level between 1 and 60),
  constraint items_affixes_chk check (jsonb_typeof(affixes) = 'array' and jsonb_array_length(affixes) <= 5),
  constraint items_upgrade_chk check (upgrade between 0 and 5),
  constraint items_legendary_chk check (legendary_id is null or rarity = 'yadigar'),
  constraint items_socket_chk check (socket_id is null or rarity in ('kadim', 'yadigar')),
  constraint items_state_chk check (not (equipped and listed)),
  constraint items_bound_chk check (not equipped or bound_at is not null),
  constraint items_source_chk check (char_length(source) <= 40)
);
-- 10 ekipman slotu: her slotta en fazla bir kuşanılmış eşya.
create unique index items_equipped_slot_key on game.items (owner_id, slot) where equipped;
create index items_owner_idx on game.items (owner_id);

create function game._items_set_slot() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select b.slot into new.slot from game.item_bases b where b.id = new.base_id;
  return new;
end $$;
create trigger items_set_slot before insert or update of base_id on game.items
  for each row execute function game._items_set_slot();

-- Materyal, iksir ve rün yığınları.
create table game.stacks (
  owner_id uuid not null references game.characters(id) on delete cascade,
  def_id   text not null references game.stack_defs(id),
  qty      integer not null,
  primary key (owner_id, def_id),
  constraint stacks_qty_chk check (qty > 0)
);

-- İksir Kemeri: savaşta kullanılabilecek 2 iksir yuvası (kemer eşyası kuşanılıysa).
create table game.belt (
  owner_id uuid not null references game.characters(id) on delete cascade,
  pos      smallint not null,
  def_id   text not null references game.stack_defs(id),
  primary key (owner_id, pos),
  constraint belt_pos_chk check (pos in (1, 2))
);

-- Taktik Planı: en fazla 5 satır "EĞER <koşul> İSE <aksiyon>"; en altta motor
-- her zaman temel saldırıyı varsayar. pve: kontrat/zindan hızlı çözüm; pvp: arena
-- ve cemiyet savaşları (saldırırken de savunurken de).
create table game.gambits (
  owner_id   uuid not null references game.characters(id) on delete cascade,
  context    text not null,
  rules      jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (owner_id, context),
  constraint gambits_context_chk check (context in ('pve', 'pvp')),
  constraint gambits_rules_chk check (jsonb_typeof(rules) = 'array' and jsonb_array_length(rules) <= 5)
);

-- Çevrimdışı Gece Nöbeti (1–8 saat). Nöbetteyken savaşa çıkılamaz.
create table game.night_watch (
  owner_id   uuid primary key references game.characters(id) on delete cascade,
  started_at timestamptz not null default now(),
  ends_at    timestamptz not null,
  hours      smallint not null,
  constraint night_watch_hours_chk check (hours between 1 and 8),
  constraint night_watch_time_chk check (ends_at > started_at)
);

-- Altın defteri: her altın hareketi buraya düşer (denetim + ekonomi metrikleri).
-- Kişisel satırlarda char_id, cemiyet kasası satırlarında guild_id doludur (FK: 08).
create table game.ledger (
  id         bigint generated always as identity primary key,
  char_id    uuid references game.characters(id) on delete cascade,
  guild_id   uuid,
  actor_id   uuid references game.characters(id) on delete set null,
  delta      bigint not null,
  balance    bigint not null,
  reason     text not null,
  ref_id     uuid,
  created_at timestamptz not null default now(),
  constraint ledger_owner_chk check ((char_id is null) <> (guild_id is null)),
  constraint ledger_reason_chk check (reason ~ '^[a-z0-9_]{2,40}$')
);
create index ledger_char_idx on game.ledger (char_id, id desc) where char_id is not null;
create index ledger_guild_idx on game.ledger (guild_id, id desc) where guild_id is not null;

-- ---------------------------------------------------------------------------
-- Kimlik ve kilit yardımcıları
-- ---------------------------------------------------------------------------
-- Oturumdaki kullanıcının karakter kimliği (RLS politikalarında kullanılır).
create function game.my_char_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select c.id from game.characters c where c.user_id = auth.uid()
$$;

-- Bir kullanıcının karakterini (isteğe bağlı kilitleyerek) döndürür; oynayamıyorsa hata.
create function game._char_for_user(p_uid uuid, p_lock boolean default true) returns game.characters
language plpgsql set search_path = '' as $$
declare v_row game.characters;
begin
  if p_uid is null then
    raise exception 'IG_AUTH: Önce giriş yapmalısın.' using errcode = 'P0001';
  end if;
  if not game._user_can_play(p_uid) then
    raise exception 'IG_LOCKED: Hesabın şu an oyuna giremiyor (onay, yasak ya da bakım).' using errcode = 'P0001';
  end if;
  if p_lock then
    select * into v_row from game.characters where user_id = p_uid for update;
  else
    select * into v_row from game.characters where user_id = p_uid;
  end if;
  if not found then
    raise exception 'IG_NO_CHAR: Önce bir karakter oluştur.' using errcode = 'P0001';
  end if;
  return v_row;
end $$;

-- Oturumdaki kullanıcının karakteri.
create function game._me(p_lock boolean default true) returns game.characters
language plpgsql set search_path = '' as $$
begin
  return game._char_for_user(auth.uid(), p_lock);
end $$;

create function game._stat(p_c game.characters, p_stat game.stat) returns integer
language sql immutable set search_path = '' as $$
  select case p_stat
    when 'str' then p_c.str when 'dex' then p_c.dex when 'con' then p_c.con
    when 'int' then p_c.int when 'wis' then p_c.wis else p_c.cha end
$$;

-- ---------------------------------------------------------------------------
-- Kaynak yardımcıları: altın, yığın, XP, enerji, bilet, çanta
-- ---------------------------------------------------------------------------
create function game._gold(p_char uuid, p_delta bigint, p_reason text, p_ref uuid default null) returns bigint
language plpgsql set search_path = '' as $$
declare v_balance bigint;
begin
  if p_delta = 0 then
    select g.gold into v_balance from game.characters g where g.id = p_char;
    return v_balance;
  end if;
  update game.characters set gold = gold + p_delta
   where id = p_char and gold + p_delta >= 0
  returning gold into v_balance;
  if not found then
    raise exception 'IG_GOLD: Yeterli altının yok.' using errcode = 'P0001';
  end if;
  insert into game.ledger (char_id, delta, balance, reason, ref_id)
  values (p_char, p_delta, v_balance, p_reason, p_ref);
  return v_balance;
end $$;

create function game._stack_add(p_char uuid, p_def text, p_qty integer) returns integer
language plpgsql set search_path = '' as $$
declare v_qty integer;
begin
  if p_qty <= 0 then return 0; end if;
  insert into game.stacks (owner_id, def_id, qty) values (p_char, p_def, p_qty)
  on conflict (owner_id, def_id) do update set qty = game.stacks.qty + excluded.qty
  returning qty into v_qty;
  return v_qty;
end $$;

create function game._stack_take(p_char uuid, p_def text, p_qty integer) returns integer
language plpgsql set search_path = '' as $$
declare v_qty integer;
begin
  if p_qty <= 0 then return 0; end if;
  update game.stacks set qty = qty - p_qty
   where owner_id = p_char and def_id = p_def and qty >= p_qty
  returning qty into v_qty;
  if not found then
    raise exception 'IG_STACK: Yeterli malzemen yok.' using errcode = 'P0001';
  end if;
  if v_qty = 0 then
    delete from game.stacks where owner_id = p_char and def_id = p_def;
  end if;
  return v_qty;
end $$;

-- XP ekler, seviye atlatır, seviye başına stat puanı verir.
create function game._xp(p_char uuid, p_xp bigint) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_row   game.characters;
  v_tab   jsonb := game._cfg('xp_table');
  v_max   integer := game._cfg_int('level_max');
  v_pp    integer := coalesce(game._cfg_int('stat_points_per_level'), 1);
  v_lv    integer;
  v_total bigint;
begin
  select * into v_row from game.characters where id = p_char for update;
  v_total := v_row.xp + greatest(p_xp, 0);
  v_lv := v_row.level;
  while v_lv < v_max and v_total >= coalesce((v_tab ->> v_lv)::bigint, 9223372036854775807) loop
    v_lv := v_lv + 1;
  end loop;
  update game.characters
     set xp = v_total, level = v_lv, stat_points = stat_points + (v_lv - v_row.level) * v_pp
   where id = p_char;
  return jsonb_build_object('level', v_lv, 'level_up', v_lv - v_row.level);
end $$;

-- Enerji ve biletlerin anlık (yenilenmiş) değerleri.
create function game._resources(p_c game.characters) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_emax integer := game._cfg_int('energy_max');
  v_esec integer := game._cfg_int('energy_regen_seconds');
  v_amax integer := game._cfg_int('arena_ticket_max');
  v_asec integer := game._cfg_int('arena_ticket_seconds');
  v_dmax integer := game._cfg_int('dungeon_ticket_max');
  v_dsec integer := game._cfg_int('dungeon_ticket_seconds');
  v_e record; v_a record; v_d record;
begin
  select * into v_e from game._regen(p_c.energy, p_c.energy_at, v_emax, v_esec);
  select * into v_a from game._regen(p_c.arena_tickets, p_c.arena_at, v_amax, v_asec);
  select * into v_d from game._regen(p_c.dungeon_tickets, p_c.dungeon_at, v_dmax, v_dsec);
  return jsonb_build_object(
    'energy', v_e.val, 'energy_max', v_emax,
    'energy_next_at', case when v_e.val < v_emax then v_e.at + make_interval(secs => v_esec) end,
    'arena_tickets', v_a.val, 'arena_ticket_max', v_amax,
    'arena_next_at', case when v_a.val < v_amax then v_a.at + make_interval(secs => v_asec) end,
    'dungeon_tickets', v_d.val, 'dungeon_ticket_max', v_dmax,
    'dungeon_next_at', case when v_d.val < v_dmax then v_d.at + make_interval(secs => v_dsec) end);
end $$;

create function game._spend_energy(p_char uuid, p_cost integer) returns integer
language plpgsql set search_path = '' as $$
declare v_row game.characters; v_r record;
begin
  select * into v_row from game.characters where id = p_char for update;
  select * into v_r from game._regen(v_row.energy, v_row.energy_at,
                                     game._cfg_int('energy_max'), game._cfg_int('energy_regen_seconds'));
  if v_r.val < p_cost then
    raise exception 'IG_ENERGY: Yeterli enerjin yok (% / %).', v_r.val, p_cost using errcode = 'P0001';
  end if;
  update game.characters set energy = v_r.val - p_cost, energy_at = v_r.at where id = p_char;
  return v_r.val - p_cost;
end $$;

-- p_kind: 'arena' | 'zindan'
create function game._spend_ticket(p_char uuid, p_kind text) returns integer
language plpgsql set search_path = '' as $$
declare v_row game.characters; v_r record;
begin
  select * into v_row from game.characters where id = p_char for update;
  if p_kind = 'arena' then
    select * into v_r from game._regen(v_row.arena_tickets, v_row.arena_at,
                                       game._cfg_int('arena_ticket_max'), game._cfg_int('arena_ticket_seconds'));
  elsif p_kind = 'zindan' then
    select * into v_r from game._regen(v_row.dungeon_tickets, v_row.dungeon_at,
                                       game._cfg_int('dungeon_ticket_max'), game._cfg_int('dungeon_ticket_seconds'));
  else
    raise exception 'IG_TICKET: Bilinmeyen bilet türü.' using errcode = 'P0001';
  end if;
  if v_r.val < 1 then
    raise exception 'IG_TICKET: Biletin kalmadı.' using errcode = 'P0001';
  end if;
  if p_kind = 'arena' then
    update game.characters set arena_tickets = v_r.val - 1, arena_at = v_r.at where id = p_char;
  else
    update game.characters set dungeon_tickets = v_r.val - 1, dungeon_at = v_r.at where id = p_char;
  end if;
  return v_r.val - 1;
end $$;

-- Çantadaki (kuşanılmamış) eşya sayısı; Kara Borsa'daki eşyalar dahil.
create function game._bag_used(p_char uuid) returns integer
language sql stable set search_path = '' as $$
  select count(*)::integer from game.items i where i.owner_id = p_char and not i.equipped
$$;

-- ---------------------------------------------------------------------------
-- Eşya üretimi ve ganimet (zarlar sunucuda, ödülü veren işlemle aynı transaction'da)
-- ---------------------------------------------------------------------------
-- Slot ve nadirliğe uygun, birbirinden farklı p_n affix (ağırlıklı, yerine koymadan).
create function game._roll_affixes(p_slot game.equip_slot, p_rarity game.rarity, p_n integer,
                                   p_exclude text[] default '{}') returns jsonb
language plpgsql volatile set search_path = '' as $$
declare v_out jsonb := '[]'::jsonb; v_a record;
begin
  if p_n is null or p_n <= 0 then return v_out; end if;
  for v_a in
    select d.id, d.ranges -> p_rarity::text as rg
      from game.affix_defs d
     where (cardinality(d.slots) = 0 or p_slot = any (d.slots))
       and d.ranges ? p_rarity::text
       and not (d.id = any (coalesce(p_exclude, '{}')))
     order by -ln(game._rand()) / d.weight
     limit p_n
  loop
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'id', v_a.id, 'v', game._rand_int((v_a.rg ->> 0)::integer, (v_a.rg ->> 1)::integer)));
  end loop;
  return v_out;
end $$;

create function game._pick_rarity(p_weights jsonb) returns game.rarity
language sql volatile set search_path = '' as $$
  select coalesce((
    select w.key::game.rarity
      from jsonb_each_text(coalesce(p_weights, '{}'::jsonb)) as w(key, val)
     where w.val::numeric > 0
     order by -ln(game._rand()) / w.val::numeric
     limit 1), 'siradan'::game.rarity)
$$;

create function game._roll_item(p_owner uuid, p_base text, p_rarity game.rarity,
                                p_ilvl integer, p_source text) returns uuid
language plpgsql volatile set search_path = '' as $$
declare v_base game.item_bases; v_rar game.rarities; v_leg text; v_id uuid;
begin
  select * into v_base from game.item_bases where id = p_base;
  if not found then
    raise exception 'IG_BASE: Bilinmeyen eşya tabanı: %', p_base using errcode = 'P0001';
  end if;
  select * into v_rar from game.rarities where id = p_rarity;
  if v_rar.has_legendary then
    select l.id into v_leg from game.legendary_passives l
     where cardinality(l.slots) = 0 or v_base.slot = any (l.slots)
     order by game._rand() limit 1;
  end if;
  insert into game.items (owner_id, base_id, slot, rarity, item_level, affixes, legendary_id, source)
  values (p_owner, v_base.id, v_base.slot, p_rarity,
          greatest(1, least(60, coalesce(p_ilvl, v_base.min_level))),
          game._roll_affixes(v_base.slot, p_rarity, game._rand_int(v_rar.affix_min, v_rar.affix_max)),
          v_leg, left(coalesce(p_source, ''), 40))
  returning id into v_id;
  return v_id;
end $$;

-- Ganimet tablosundan çekiliş. Çanta doluysa eşya düşmez ("lost" sayacı).
create function game._roll_loot(p_char uuid, p_table text, p_ilvl integer, p_source text) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  v_tab    game.loot_tables;
  v_entry  jsonb;
  v_items  jsonb := '[]'::jsonb;
  v_stacks jsonb := '[]'::jsonb;
  v_lost   integer := 0;
  v_bag    integer := game._cfg_int('bag_size');
  v_used   integer;
  v_qty    integer;
  v_id     uuid;
  i        integer;
begin
  if p_table is null then
    return jsonb_build_object('items', v_items, 'stacks', v_stacks, 'lost', 0);
  end if;
  select * into v_tab from game.loot_tables where id = p_table;
  if not found then
    return jsonb_build_object('items', v_items, 'stacks', v_stacks, 'lost', 0);
  end if;
  v_used := game._bag_used(p_char);
  for i in 1 .. v_tab.rolls loop
    select x into v_entry
      from jsonb_array_elements(v_tab.entries || jsonb_build_array(jsonb_build_object('w', v_tab.nothing_w, 'none', true))) as x
     where coalesce((x ->> 'w')::numeric, 0) > 0
     order by -ln(game._rand()) / (x ->> 'w')::numeric
     limit 1;
    if v_entry is null or v_entry ? 'none' then
      continue;
    end if;
    if v_entry ? 'base' then
      if v_used >= v_bag then
        v_lost := v_lost + 1;
        continue;
      end if;
      v_id := game._roll_item(p_char, v_entry ->> 'base',
                              game._pick_rarity(coalesce(v_entry -> 'rarity', game._cfg('rarity_weights'))),
                              p_ilvl, p_source);
      v_used := v_used + 1;
      v_items := v_items || to_jsonb(v_id);
    elsif v_entry ? 'stack' then
      v_qty := game._rand_int(coalesce((v_entry ->> 'min')::integer, 1),
                              coalesce((v_entry ->> 'max')::integer, (v_entry ->> 'min')::integer, 1));
      perform game._stack_add(p_char, v_entry ->> 'stack', v_qty);
      v_stacks := v_stacks || jsonb_build_array(jsonb_build_object('id', v_entry ->> 'stack', 'qty', v_qty));
    end if;
  end loop;
  return jsonb_build_object('items', v_items, 'stacks', v_stacks, 'lost', v_lost);
end $$;

-- Ödül paketi verir. p_reward anahtarları (hepsi isteğe bağlı):
--   gold: sayı | [min,max]   gold_pct: altına +%   xp: sayı   xp_pct: XP'ye +%
--   loot_table: kimlik       stacks: [{"id":…,"qty":…}]   cosmetic: kozmetik kimliği
create function game._grant(p_char uuid, p_reward jsonb, p_reason text, p_ref uuid, p_ilvl integer) returns jsonb
language plpgsql volatile set search_path = '' as $$
declare
  v_gold  bigint := 0;
  v_xp    bigint := 0;
  v_level jsonb;
  v_loot  jsonb;
  v_s     jsonb;
begin
  if p_reward is null or jsonb_typeof(p_reward) <> 'object' or p_reward = '{}'::jsonb then
    return '{}'::jsonb;
  end if;

  if jsonb_typeof(p_reward -> 'gold') = 'number' then
    v_gold := (p_reward ->> 'gold')::bigint;
  elsif jsonb_typeof(p_reward -> 'gold') = 'array' then
    v_gold := game._rand_int((p_reward -> 'gold' ->> 0)::integer, (p_reward -> 'gold' ->> 1)::integer);
  end if;
  if v_gold > 0 and jsonb_typeof(p_reward -> 'gold_pct') = 'number' then
    v_gold := round(v_gold * (1 + (p_reward ->> 'gold_pct')::numeric / 100));
  end if;
  if v_gold > 0 then
    perform game._gold(p_char, v_gold, p_reason, p_ref);
  end if;

  v_xp := coalesce((p_reward ->> 'xp')::bigint, 0);
  if v_xp > 0 and jsonb_typeof(p_reward -> 'xp_pct') = 'number' then
    v_xp := round(v_xp * (1 + (p_reward ->> 'xp_pct')::numeric / 100));
  end if;
  if v_xp > 0 then
    v_level := game._xp(p_char, v_xp);
  end if;

  if p_reward ? 'loot_table' then
    v_loot := game._roll_loot(p_char, p_reward ->> 'loot_table', p_ilvl, p_reason);
  end if;

  if jsonb_typeof(p_reward -> 'stacks') = 'array' then
    for v_s in select value from jsonb_array_elements(p_reward -> 'stacks') loop
      perform game._stack_add(p_char, v_s ->> 'id', (v_s ->> 'qty')::integer);
    end loop;
  end if;

  if p_reward ? 'cosmetic' then
    insert into game.character_cosmetics (char_id, cosmetic_id)
    select p_char, k.id from game.cosmetics k where k.id = p_reward ->> 'cosmetic'
    on conflict do nothing;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'gold', nullif(v_gold, 0), 'xp', nullif(v_xp, 0), 'level', v_level, 'loot', v_loot,
    'stacks', p_reward -> 'stacks', 'cosmetic', p_reward ->> 'cosmetic'));
end $$;

-- Gambit değer doğrulaması (sözlük: game.config gambit_*).
create function game._gambit_value_ok(p_type text, p_v jsonb, p_c game.characters) returns boolean
language plpgsql stable set search_path = '' as $$
begin
  if p_type is null then
    return true;  -- değer almayan koşul/aksiyon: verilen değer yok sayılır
  end if;
  if p_type in ('yuzde', 'tur', 'kemer') then
    return case
      when jsonb_typeof(p_v) <> 'number' or (p_v #>> '{}')::numeric <> floor((p_v #>> '{}')::numeric) then false
      when p_type = 'yuzde' then (p_v #>> '{}')::numeric between 1 and 99
      when p_type = 'tur'   then (p_v #>> '{}')::numeric between 1 and 50
      else (p_v #>> '{}')::numeric in (1, 2) end;
  end if;
  if p_type = 'durum' then
    return case when jsonb_typeof(p_v) = 'string'
                then coalesce(game._cfg('gambit_statuses') ? (p_v #>> '{}'), false)
                else false end;
  end if;
  if p_type = 'yetenek' then
    return case when jsonb_typeof(p_v) = 'string'
                then exists (select 1 from game.abilities a
                              where a.id = p_v #>> '{}' and a.class_id = p_c.class_id
                                and a.unlock_level <= p_c.level)
                else false end;
  end if;
  return false;
end $$;

-- ---------------------------------------------------------------------------
-- İstemci RPC'leri
-- ---------------------------------------------------------------------------
-- Karakter oluşturma: D&D puan satın alma (her stat 8–15, bütçe 27) + sınıf bonusu.
create function game.character_create(p_name text, p_class game.class_id, p_stats jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_name  text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_cls   game.classes;
  v_costs jsonb := game._cfg('point_buy_costs');
  v_bonus jsonb := game._cfg('class_bonus');
  v_spent integer := 0;
  v_st    jsonb := '{}'::jsonb;
  v_key   text;
  v_id    uuid;
  v_base  text;
  v_item  uuid;
  v_con   text;
begin
  if v_uid is null then
    raise exception 'IG_AUTH: Önce giriş yapmalısın.' using errcode = 'P0001';
  end if;
  if not game._user_can_play(v_uid) then
    raise exception 'IG_LOCKED: Hesabın şu an oyuna giremiyor (onay, yasak ya da bakım).' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.characters where user_id = v_uid) then
    raise exception 'IG_HAS_CHAR: Bu hesabın zaten bir karakteri var.' using errcode = 'P0001';
  end if;
  select * into v_cls from game.classes where id = p_class;
  if not found then
    raise exception 'IG_CLASS: Bilinmeyen sınıf.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_stats) is distinct from 'object' then
    raise exception 'IG_STATS: Statlar {"str":…,"dex":…,…} biçiminde gönderilmeli.' using errcode = 'P0001';
  end if;
  foreach v_key in array array['str', 'dex', 'con', 'int', 'wis', 'cha'] loop
    if jsonb_typeof(p_stats -> v_key) is distinct from 'number' or not (v_costs ? (p_stats ->> v_key)) then
      raise exception 'IG_STATS: % için 8–15 arası bir tamsayı gir.', upper(v_key) using errcode = 'P0001';
    end if;
    v_spent := v_spent + (v_costs ->> (p_stats ->> v_key))::integer;
    v_st := v_st || jsonb_build_object(v_key, (p_stats ->> v_key)::integer);
  end loop;
  if v_spent > game._cfg_int('point_buy_budget') then
    raise exception 'IG_STATS: Puan bütçesi aşıldı (% / %).', v_spent, game._cfg_int('point_buy_budget') using errcode = 'P0001';
  end if;
  v_st := jsonb_set(v_st, array[v_cls.primary_stat::text],
                    to_jsonb((v_st ->> v_cls.primary_stat::text)::integer + (v_bonus ->> 0)::integer));
  v_st := jsonb_set(v_st, array[v_cls.secondary_stat::text],
                    to_jsonb((v_st ->> v_cls.secondary_stat::text)::integer + (v_bonus ->> 1)::integer));

  begin
    insert into game.characters (user_id, name, class_id, str, dex, con, int, wis, cha,
                                 energy, arena_tickets, dungeon_tickets)
    values (v_uid, v_name, p_class,
            (v_st ->> 'str')::smallint, (v_st ->> 'dex')::smallint, (v_st ->> 'con')::smallint,
            (v_st ->> 'int')::smallint, (v_st ->> 'wis')::smallint, (v_st ->> 'cha')::smallint,
            game._cfg_int('energy_max'), game._cfg_int('arena_ticket_max'), game._cfg_int('dungeon_ticket_max'))
    returning id into v_id;
  exception
    when unique_violation then
      get stacked diagnostics v_con = constraint_name;
      if v_con = 'characters_name_key' then
        raise exception 'IG_NAME_TAKEN: Bu isim alınmış.' using errcode = 'P0001';
      end if;
      raise exception 'IG_HAS_CHAR: Bu hesabın zaten bir karakteri var.' using errcode = 'P0001';
    when check_violation then
      raise exception 'IG_NAME: İsim 3–20 karakter olmalı; harf, boşluk, kesme, nokta ve tire kullanılabilir.' using errcode = 'P0001';
  end;

  insert into game.gambits (owner_id, context, rules) values (v_id, 'pve', '[]'), (v_id, 'pvp', '[]');

  for v_base in select jsonb_array_elements_text(coalesce(game._cfg('starter_items'), '[]'::jsonb)) loop
    if exists (select 1 from game.item_bases where id = v_base) then
      v_item := game._roll_item(v_id, v_base, 'siradan', 1, 'baslangic');
      update game.items it set equipped = true, bound_at = now()
       where it.id = v_item
         and not exists (select 1 from game.items o where o.owner_id = v_id and o.slot = it.slot and o.equipped);
    end if;
  end loop;

  return game.character_state();
end $$;

-- Oturumdaki oyuncunun durumu. Karakter yoksa character = null (oluşturma ekranı).
create function game.character_state() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_row game.characters;
begin
  if v_uid is null then
    raise exception 'IG_AUTH: Önce giriş yapmalısın.' using errcode = 'P0001';
  end if;
  select * into v_row from game.characters where user_id = v_uid;
  if not found then
    return jsonb_build_object('character', null, 'can_play', game._user_can_play(v_uid), 'server_time', now());
  end if;
  return jsonb_build_object(
    'character',   to_jsonb(v_row),
    'resources',   game._resources(v_row),
    'can_play',    game._user_can_play(v_uid),
    'bag_used',    game._bag_used(v_row.id),
    'bag_size',    game._cfg_int('bag_size'),
    'night_watch', (select to_jsonb(n) from game.night_watch n where n.owner_id = v_row.id),
    'open_battle', (select b.id from game.battles b where b.attacker_id = v_row.id and b.status = 'devam'),
    'guild',       (select jsonb_build_object('id', m.guild_id, 'rank', m.rank)
                      from game.guild_members m where m.char_id = v_row.id),
    'server_time', now());
end $$;

-- Seviye puanlarını dağıtır: {"str":1,"con":2}.
create function game.stat_allocate(p_points jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me    game.characters;
  v_cap   integer := game._cfg_int('stat_cap');
  v_key   text;
  v_add   integer;
  v_total integer := 0;
begin
  v_me := game._me();
  if jsonb_typeof(p_points) is distinct from 'object' then
    raise exception 'IG_STATS: Puanlar {"str":1,…} biçiminde gönderilmeli.' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_points) loop
    if v_key not in ('str', 'dex', 'con', 'int', 'wis', 'cha')
       or jsonb_typeof(p_points -> v_key) <> 'number'
       or (p_points ->> v_key)::numeric <> floor((p_points ->> v_key)::numeric)
       or (p_points ->> v_key)::numeric < 0 then
      raise exception 'IG_STATS: Geçersiz stat dağılımı.' using errcode = 'P0001';
    end if;
    v_add := (p_points ->> v_key)::integer;
    if game._stat(v_me, v_key::game.stat) + v_add > v_cap then
      raise exception 'IG_STAT_CAP: % en fazla % olabilir.', upper(v_key), v_cap using errcode = 'P0001';
    end if;
    v_total := v_total + v_add;
  end loop;
  if v_total > v_me.stat_points then
    raise exception 'IG_POINTS: Yeterli stat puanın yok (% / %).', v_me.stat_points, v_total using errcode = 'P0001';
  end if;
  if v_total > 0 then
    update game.characters set
      str = str + coalesce((p_points ->> 'str')::integer, 0),
      dex = dex + coalesce((p_points ->> 'dex')::integer, 0),
      con = con + coalesce((p_points ->> 'con')::integer, 0),
      int = int + coalesce((p_points ->> 'int')::integer, 0),
      wis = wis + coalesce((p_points ->> 'wis')::integer, 0),
      cha = cha + coalesce((p_points ->> 'cha')::integer, 0),
      stat_points = stat_points - v_total
    where id = v_me.id;
  end if;
  return game.character_state();
end $$;

-- Eşya kuşanır (kuşanınca bağlanır). Çift elli silah Yan El'i kilitler.
create function game.equip(p_item uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_it record; v_armor_max game.armor_weight;
begin
  v_me := game._me();
  select i.id, i.slot, i.equipped, i.listed, b.min_level, b.req_stat, b.req_value, b.armor_weight, b.two_handed
    into v_it
    from game.items i join game.item_bases b on b.id = i.base_id
   where i.id = p_item and i.owner_id = v_me.id
     for update of i;
  if not found then
    raise exception 'IG_ITEM: Eşya bulunamadı.' using errcode = 'P0001';
  end if;
  if v_it.listed then
    raise exception 'IG_LISTED: Kara Borsa''daki eşya kuşanılamaz.' using errcode = 'P0001';
  end if;
  if v_it.equipped then
    return jsonb_build_object('equipped', p_item);
  end if;
  if v_it.min_level > v_me.level then
    raise exception 'IG_LEVEL: Bu eşya için seviye % gerekir.', v_it.min_level using errcode = 'P0001';
  end if;
  if v_it.req_stat is not null and game._stat(v_me, v_it.req_stat) < v_it.req_value then
    raise exception 'IG_REQ: Bu eşya için % en az % olmalı.', upper(v_it.req_stat::text), v_it.req_value using errcode = 'P0001';
  end if;
  if v_it.armor_weight is not null then
    select c.armor_max into v_armor_max from game.classes c where c.id = v_me.class_id;
    if v_it.armor_weight > v_armor_max then
      raise exception 'IG_ARMOR: Sınıfın bu ağırlıkta zırh giyemez.' using errcode = 'P0001';
    end if;
  end if;
  if v_it.slot = 'yan_el' and exists (
       select 1 from game.items i join game.item_bases b on b.id = i.base_id
        where i.owner_id = v_me.id and i.equipped and i.slot = 'ana_silah' and b.two_handed) then
    raise exception 'IG_TWO_HANDED: Çift elli silah kuşanılıyken Yan El kullanılamaz.' using errcode = 'P0001';
  end if;
  update game.items set equipped = false
   where owner_id = v_me.id and equipped
     and (slot = v_it.slot or (v_it.two_handed and slot = 'yan_el'));
  update game.items set equipped = true, bound_at = coalesce(bound_at, now()) where id = p_item;
  return jsonb_build_object('equipped', p_item);
end $$;

create function game.unequip(p_slot game.equip_slot) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me();
  update game.items set equipped = false where owner_id = v_me.id and slot = p_slot and equipped;
  return jsonb_build_object('unequipped', p_slot);
end $$;

-- Kuşanılmamış ve ilanda olmayan eşyayı atar (ileride Atölye'de parçalama gelir).
create function game.item_discard(p_item uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me();
  delete from game.items where id = p_item and owner_id = v_me.id and not equipped and not listed;
  if not found then
    raise exception 'IG_ITEM: Eşya bulunamadı ya da kuşanılı / ilanda.' using errcode = 'P0001';
  end if;
  return jsonb_build_object('discarded', p_item);
end $$;

-- Taktik Planı kaydı. p_rules: [{"if":{"k":"can_alti","v":30},"then":{"k":"iksir","v":1}}, …] (en fazla 5)
create function game.gambit_save(p_context text, p_rules jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me    game.characters;
  v_cond  jsonb := game._cfg('gambit_conditions');
  v_act   jsonb := game._cfg('gambit_actions');
  v_clean jsonb := '[]'::jsonb;
  v_rule  jsonb;
  v_if    jsonb;
  v_then  jsonb;
begin
  v_me := game._me();
  if p_context is null or p_context not in ('pve', 'pvp') then
    raise exception 'IG_GAMBIT: Bağlam pve ya da pvp olmalı.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_rules) is distinct from 'array' or jsonb_array_length(p_rules) > 5 then
    raise exception 'IG_GAMBIT: Taktik Planı en fazla 5 satırlık bir liste olmalı.' using errcode = 'P0001';
  end if;
  for v_rule in select value from jsonb_array_elements(p_rules) loop
    v_if := v_rule -> 'if';
    v_then := v_rule -> 'then';
    if jsonb_typeof(v_if) is distinct from 'object' or jsonb_typeof(v_then) is distinct from 'object'
       or (v_if ->> 'k') is null or not (v_cond ? (v_if ->> 'k'))
       or (v_then ->> 'k') is null or not (v_act ? (v_then ->> 'k')) then
      raise exception 'IG_GAMBIT: Bilinmeyen koşul ya da aksiyon.' using errcode = 'P0001';
    end if;
    if not game._gambit_value_ok(v_cond ->> (v_if ->> 'k'), v_if -> 'v', v_me)
       or not game._gambit_value_ok(v_act ->> (v_then ->> 'k'), v_then -> 'v', v_me) then
      raise exception 'IG_GAMBIT: "%" / "%" için değer geçersiz.', v_if ->> 'k', v_then ->> 'k' using errcode = 'P0001';
    end if;
    -- Yalnızca k ve (gerekiyorsa) v saklanır; başka anahtarlar atılır.
    v_if := case when v_cond ->> (v_if ->> 'k') is null then jsonb_build_object('k', v_if ->> 'k')
                 else jsonb_build_object('k', v_if ->> 'k', 'v', v_if -> 'v') end;
    v_then := case when v_act ->> (v_then ->> 'k') is null then jsonb_build_object('k', v_then ->> 'k')
                   else jsonb_build_object('k', v_then ->> 'k', 'v', v_then -> 'v') end;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('if', v_if, 'then', v_then));
  end loop;
  insert into game.gambits (owner_id, context, rules) values (v_me.id, p_context, v_clean)
  on conflict (owner_id, context) do update set rules = excluded.rules, updated_at = now();
  return v_clean;
end $$;

-- İksir Kemeri yuvası: p_def = NULL yuvayı boşaltır.
create function game.belt_set(p_pos integer, p_def text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me();
  if p_pos is null or p_pos not in (1, 2) then
    raise exception 'IG_BELT: Kemerde 1 ve 2 numaralı iki yuva var.' using errcode = 'P0001';
  end if;
  if p_def is null then
    delete from game.belt where owner_id = v_me.id and pos = p_pos;
  else
    if not exists (select 1 from game.stack_defs d where d.id = p_def and d.kind = 'iksir') then
      raise exception 'IG_BELT: Kemere yalnızca iksir takılır.' using errcode = 'P0001';
    end if;
    insert into game.belt (owner_id, pos, def_id) values (v_me.id, p_pos, p_def)
    on conflict (owner_id, pos) do update set def_id = excluded.def_id;
  end if;
  return coalesce((select jsonb_agg(to_jsonb(b) order by b.pos) from game.belt b where b.owner_id = v_me.id),
                  '[]'::jsonb);
end $$;

create function game.night_watch_start(p_hours integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_row game.night_watch;
begin
  v_me := game._me();
  if p_hours is null or p_hours not between 1 and 8 then
    raise exception 'IG_WATCH: Nöbet 1 ile 8 saat arasında olmalı.' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.night_watch where owner_id = v_me.id) then
    raise exception 'IG_ON_WATCH: Zaten nöbettesin.' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.battles where attacker_id = v_me.id and status = 'devam') then
    raise exception 'IG_BATTLE_OPEN: Önce açık savaşını bitir.' using errcode = 'P0001';
  end if;
  insert into game.night_watch (owner_id, started_at, ends_at, hours)
  values (v_me.id, now(), now() + make_interval(hours => p_hours), p_hours)
  returning * into v_row;
  return to_jsonb(v_row);
end $$;

-- Nöbeti bitirir; erken dönülürse yalnızca tamamlanan saatler ödüllenir.
create function game.night_watch_claim() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me     game.characters;
  v_row    game.night_watch;
  v_done   integer;
  v_gold   bigint := 0;
  v_table  text;
  v_chance numeric;
  v_mahzen integer;
  v_loot   jsonb := '[]'::jsonb;
  i        integer;
begin
  v_me := game._me();
  select * into v_row from game.night_watch where owner_id = v_me.id for update;
  if not found then
    raise exception 'IG_NO_WATCH: Nöbette değilsin.' using errcode = 'P0001';
  end if;
  v_done := least(v_row.hours, floor(extract(epoch from (now() - v_row.started_at)) / 3600)::integer);
  delete from game.night_watch where owner_id = v_me.id;

  if v_done > 0 then
    v_gold := v_done * (game._cfg_int('night_watch_gold_per_hour')
                        + v_me.level * game._cfg_int('night_watch_gold_per_level'));
    perform game._gold(v_me.id, v_gold, 'gece_nobeti', null);

    v_table := game._cfg_text('night_watch_loot_table');
    if v_table is not null then
      select g.lv_mahzen into v_mahzen
        from game.guild_members m join game.guilds g on g.id = m.guild_id
       where m.char_id = v_me.id;
      v_chance := game._cfg_num('night_watch_loot_chance')
                + greatest(game._mod(v_me.con), 0) * game._cfg_num('night_watch_con_bonus')
                + coalesce(v_mahzen, 0) * game._cfg_num('guild_mahzen_watch_pct') / 100;
      for i in 1 .. v_done loop
        if game._rand() < v_chance then
          v_loot := v_loot || jsonb_build_array(game._roll_loot(v_me.id, v_table, v_me.level, 'gece_nobeti'));
        end if;
      end loop;
    end if;
  end if;

  return jsonb_build_object('hours', v_done, 'gold', v_gold, 'loot', v_loot, 'early', now() < v_row.ends_at);
end $$;

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler: yalnızca kendi satırlarını okuma; doğrudan yazma yok.
-- ---------------------------------------------------------------------------
alter table game.characters  enable row level security;
alter table game.items       enable row level security;
alter table game.stacks      enable row level security;
alter table game.belt        enable row level security;
alter table game.gambits     enable row level security;
alter table game.night_watch enable row level security;
alter table game.ledger      enable row level security;

create policy characters_own  on game.characters  for select to authenticated using (user_id = (select auth.uid()));
create policy items_own       on game.items       for select to authenticated using (owner_id = (select game.my_char_id()));
create policy stacks_own      on game.stacks      for select to authenticated using (owner_id = (select game.my_char_id()));
create policy belt_own        on game.belt        for select to authenticated using (owner_id = (select game.my_char_id()));
create policy gambits_own     on game.gambits     for select to authenticated using (owner_id = (select game.my_char_id()));
create policy night_watch_own on game.night_watch for select to authenticated using (owner_id = (select game.my_char_id()));
create policy ledger_own      on game.ledger      for select to authenticated using (char_id = (select game.my_char_id()));

grant select on game.characters, game.items, game.stacks, game.belt, game.gambits,
                game.night_watch, game.ledger
  to authenticated;

revoke execute on all functions in schema game from public;
grant execute on function
  game.my_char_id(),
  game.character_create(text, game.class_id, jsonb),
  game.character_state(),
  game.stat_allocate(jsonb),
  game.equip(uuid),
  game.unequip(game.equip_slot),
  game.item_discard(uuid),
  game.gambit_save(text, jsonb),
  game.belt_set(integer, text),
  game.night_watch_start(integer),
  game.night_watch_claim()
to authenticated;
