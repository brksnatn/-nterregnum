-- Interregnum 10 · malikaneforum.tr köprüsü: Şehir Tellalı duyuruları, herkese açık
-- imza kartı / 88x31 rozet verisi ve kozmetikler (Sıfır P2W).
--
-- Foruma YAZAN tek yer game._tellal_post'tur: public.topics ve public.posts'a satır
-- EKLER (UPDATE / DELETE / şema değişikliği yok). Kimse doğrudan çağıramaz; yalnızca
-- boss / sezon / cemiyet savaşı kapanış fonksiyonları kullanır. Aynı olay iki kez
-- duyurulmaz (announcements.kind + ref benzersiz). Tellal profili ya da odası henüz
-- ayarlanmadıysa (game.config tellal_profile_id / tellal_room_id) duyuru "beklemede"
-- kalır ve svc_tellal_flush ile sonra yayımlanır; forum tarafındaki bir hata oyun
-- işlemini asla geri almaz.
--
-- Forumdan OKUNANLAR: public.profiles (earned_badges → kozmetik), public.rooms.

create table game.cosmetics (
  id          text primary key,
  kind        text not null,
  name        text not null,
  description text not null default '',
  asset_path  text,          -- game-assets içinde (çerçeve görseli, rozet)
  forum_badge text,          -- bu forum nişanına sahip olanlar kazanır (NULL: yalnızca oyun içi)
  constraint cosmetics_id_chk check (id ~ '^[a-z0-9_]{2,40}$'),
  constraint cosmetics_kind_chk check (kind in ('cerceve', 'unvan', 'rozet')),
  constraint cosmetics_name_chk check (char_length(name) between 2 and 40)
);

create table game.character_cosmetics (
  char_id     uuid not null references game.characters(id) on delete cascade,
  cosmetic_id text not null references game.cosmetics(id) on delete cascade,
  acquired_at timestamptz not null default now(),
  primary key (char_id, cosmetic_id)
);

alter table game.characters
  add constraint characters_title_fk foreign key (title_id) references game.cosmetics(id) on delete set null,
  add constraint characters_frame_fk foreign key (frame_id) references game.cosmetics(id) on delete set null;

create table game.announcements (
  id         bigint generated always as identity primary key,
  kind       text not null,
  ref        text not null,
  title      text not null,
  body       text not null,
  status     text not null default 'beklemede',
  topic_id   uuid references public.topics(id) on delete set null,
  error      text,
  created_at timestamptz not null default now(),
  posted_at  timestamptz,
  unique (kind, ref),
  constraint announcements_kind_chk check (kind in ('dunya_bossu', 'arena_lordu', 'cemiyet_savasi')),
  constraint announcements_status_chk check (status in ('beklemede', 'yayinlandi')),
  constraint announcements_title_chk check (char_length(title) between 4 and 90),
  constraint announcements_body_chk check (char_length(body) between 1 and 8000)
);

-- ---------------------------------------------------------------------------
-- Şehir Tellalı
-- ---------------------------------------------------------------------------
create function game._tellal_post(p_id bigint) returns boolean
language plpgsql set search_path = '' as $$
declare
  v_a      game.announcements;
  v_author uuid := game._uuid(game._cfg_text('tellal_profile_id'));
  v_room   text := game._cfg_text('tellal_room_id');
  v_topic  uuid;
begin
  select * into v_a from game.announcements where id = p_id for update;
  if not found or v_a.status = 'yayinlandi' then
    return found;
  end if;
  if v_author is null or v_room is null
     or not exists (select 1 from public.profiles p where p.id = v_author)
     or not exists (select 1 from public.rooms r where r.id = v_room) then
    return false;
  end if;
  begin
    insert into public.topics (room_id, author_id, title)
    values (v_room, v_author, v_a.title)
    returning id into v_topic;
    insert into public.posts (topic_id, author_id, body)
    values (v_topic, v_author, v_a.body);
    update game.announcements
       set status = 'yayinlandi', topic_id = v_topic, posted_at = now(), error = null
     where id = p_id;
    return true;
  exception when others then
    update game.announcements set error = left(sqlerrm, 300) where id = p_id;
    return false;
  end;
end $$;

-- Duyuru kaydı açar ve yayımlamayı dener. Aynı (kind, ref) için ikinci çağrı yok sayılır.
create function game._tellal_announce(p_kind text, p_ref text, p_title text, p_body text) returns bigint
language plpgsql set search_path = '' as $$
declare v_id bigint;
begin
  insert into game.announcements (kind, ref, title, body)
  values (p_kind, p_ref, left(p_title, 90), left(p_body, 8000))
  on conflict (kind, ref) do nothing
  returning id into v_id;
  if v_id is not null then
    perform game._tellal_post(v_id);
  end if;
  return v_id;
end $$;

-- Bekleyen duyuruları yayımlar (Tellal profili/odası ayarlandıktan sonra).
create function game.svc_tellal_flush() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_id bigint; v_n integer := 0;
begin
  for v_id in select id from game.announcements where status = 'beklemede' order by id loop
    if game._tellal_post(v_id) then
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

-- ---------------------------------------------------------------------------
-- Herkese açık imza kartı / 88x31 rozet verisi (anon okuyabilir; yalnızca
-- public_card = true olan karakterler, yalnızca oyun tarafındaki özet alanlar).
-- ---------------------------------------------------------------------------
create function game.public_cards(p_users uuid[]) returns table (
  user_id         uuid,
  karakter_adi    text,
  sinif           text,
  sinif_id        game.class_id,
  seviye          smallint,
  cemiyet         text,
  cemiyet_etiketi text,
  arena_unvani    text,
  portre_url      text,
  unvan           text,
  cerceve_url     text)
language sql stable security definer set search_path = '' as $$
  select c.user_id, c.name, cl.name, c.class_id, c.level, g.name, g.tag,
         game._arena_title(c.id),
         case when c.portrait_path is not null then game._cfg_text('assets_base_url') || c.portrait_path end,
         t.name,
         case when f.asset_path is not null then game._cfg_text('assets_base_url') || f.asset_path end
    from game.characters c
    join game.classes cl on cl.id = c.class_id
    left join game.guild_members m on m.char_id = c.id
    left join game.guilds g on g.id = m.guild_id
    left join game.cosmetics t on t.id = c.title_id
    left join game.cosmetics f on f.id = c.frame_id
   where c.user_id = any (p_users[1:100]) and c.public_card
$$;

create function game.public_card(p_user uuid) returns table (
  user_id         uuid,
  karakter_adi    text,
  sinif           text,
  sinif_id        game.class_id,
  seviye          smallint,
  cemiyet         text,
  cemiyet_etiketi text,
  arena_unvani    text,
  portre_url      text,
  unvan           text,
  cerceve_url     text)
language sql stable security definer set search_path = '' as $$
  select * from game.public_cards(array[p_user])
$$;

-- Oyuncu adları ve kısa bilgileri (rakip listesi, cemiyet, Kara Borsa satıcısı vb.).
create function game.chars_public(p_ids uuid[]) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'char_id', c.id, 'name', c.name, 'class', c.class_id, 'level', c.level,
           'portrait_url', case when c.portrait_path is not null
                                then game._cfg_text('assets_base_url') || c.portrait_path end,
           'guild_tag', g.tag, 'arena_title', game._arena_title(c.id), 'title', t.name)), '[]'::jsonb)
    from game.characters c
    left join game.guild_members m on m.char_id = c.id
    left join game.guilds g on g.id = m.guild_id
    left join game.cosmetics t on t.id = c.title_id
   where c.id = any (p_ids[1:100])
$$;

-- ---------------------------------------------------------------------------
-- Kozmetikler ve profil ayarları (savaş gücü vermez)
-- ---------------------------------------------------------------------------
-- Forum nişanlarına karşılık gelen kozmetikleri verir (forumdan yalnızca okur).
create function game.claim_forum_cosmetics() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me(false);
  insert into game.character_cosmetics (char_id, cosmetic_id)
  select v_me.id, k.id
    from game.cosmetics k
    join public.profiles p on p.id = v_me.user_id
   where k.forum_badge is not null and k.forum_badge = any (p.earned_badges)
  on conflict do nothing;
  return coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'kind', k.kind, 'name', k.name,
                                                       'asset_path', k.asset_path))
                     from game.character_cosmetics cc join game.cosmetics k on k.id = cc.cosmetic_id
                    where cc.char_id = v_me.id), '[]'::jsonb);
end $$;

-- p_kind: 'unvan' | 'cerceve'; p_id NULL seçimi kaldırır.
create function game.cosmetic_select(p_kind text, p_id text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me();
  if p_kind not in ('unvan', 'cerceve') then
    raise exception 'IG_COSMETIC: Tür unvan ya da cerceve olmalı.' using errcode = 'P0001';
  end if;
  if p_id is not null and not exists (
       select 1 from game.character_cosmetics cc join game.cosmetics k on k.id = cc.cosmetic_id
        where cc.char_id = v_me.id and k.id = p_id and k.kind = p_kind) then
    raise exception 'IG_COSMETIC: Bu kozmetiğe sahip değilsin.' using errcode = 'P0001';
  end if;
  if p_kind = 'unvan' then
    update game.characters set title_id = p_id where id = v_me.id;
  else
    update game.characters set frame_id = p_id where id = v_me.id;
  end if;
  return jsonb_build_object('kind', p_kind, 'id', p_id);
end $$;

-- Portre (game-assets içinden hazır görsel) ve kartın herkese açıklığı.
create function game.character_profile_update(p_public_card boolean default null,
                                              p_portrait_path text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me();
  if p_portrait_path is not null and not exists (
       select 1 from storage.objects o where o.bucket_id = 'game-assets' and o.name = p_portrait_path) then
    raise exception 'IG_PORTRAIT: Portre game-assets içinde bulunamadı.' using errcode = 'P0001';
  end if;
  update game.characters
     set public_card = coalesce(p_public_card, public_card),
         portrait_path = coalesce(p_portrait_path, portrait_path)
   where id = v_me.id;
  return jsonb_build_object('public_card', coalesce(p_public_card, v_me.public_card),
                            'portrait_path', coalesce(p_portrait_path, v_me.portrait_path));
end $$;

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler
-- ---------------------------------------------------------------------------
alter table game.cosmetics           enable row level security;
alter table game.character_cosmetics enable row level security;
alter table game.announcements       enable row level security;   -- politika yok: iç tablo

create policy cosmetics_read on game.cosmetics for select to anon, authenticated using (true);
create policy character_cosmetics_own on game.character_cosmetics for select to authenticated
  using (char_id = (select game.my_char_id()));

grant select on game.cosmetics to anon, authenticated;
grant select on game.character_cosmetics to authenticated;

revoke execute on all functions in schema game from public;
grant execute on function
  game.public_cards(uuid[]),
  game.public_card(uuid)
to anon, authenticated;
grant execute on function
  game.chars_public(uuid[]),
  game.claim_forum_cosmetics(),
  game.cosmetic_select(text, text),
  game.character_profile_update(boolean, text)
to authenticated;
grant execute on function game.svc_tellal_flush() to service_role;
