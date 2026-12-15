-- YALNIZCA YEREL TEST İÇİN. Canlı veritabanına ASLA uygulanmaz.
-- Supabase'in sağladığı rolleri, auth/storage/extensions şemalarını ve forumun
-- (malikaneforum.tr) oyun migrasyonlarının dokunduğu public/private nesnelerini
-- canlı şemayla aynı sütun ve fonksiyon tanımlarıyla, en sade hâlde taklit eder.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin noinherit; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin noinherit bypassrls; end if;
end $$;

create schema extensions;
create extension pgcrypto with schema extensions;
create schema auth;
create schema storage;
create schema private;
grant usage on schema extensions, auth, storage, public to anon, authenticated, service_role;

create table auth.users (id uuid primary key default gen_random_uuid(), email text);

create function auth.uid() returns uuid language sql stable as $$
  select nullif(coalesce(current_setting('request.jwt.claim.sub', true),
                         (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')), '')::uuid
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;

create table storage.buckets (
  id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
  name text not null, owner uuid, created_at timestamptz default now());
alter table storage.objects enable row level security;
grant select on storage.objects to anon, authenticated;

-- Forum (canlı tanımlardan, yalnızca gereken sütunlar)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  handle text not null,
  role text not null default 'member',
  member_no integer,
  earned_badges text[] not null default '{}',
  is_suspended boolean not null default false,
  banned_until timestamptz,
  is_confirmed boolean not null default false,
  joined_at timestamptz not null default now());
create table public.site_settings (id integer primary key default 1, maintenance_mode boolean not null default false);
insert into public.site_settings values (1, false);
create table public.categories (
  id text primary key check (id ~ '^[a-z0-9-]{1,40}$'), name text not null check (char_length(name) between 2 and 60),
  subtitle text not null default '' check (char_length(subtitle) <= 60), is_green boolean not null default false,
  sort_order integer not null default 0);
create table public.rooms (
  id text primary key, category_id text not null references public.categories(id),
  name text not null check (char_length(name) between 2 and 60),
  subtitle text not null default '' check (char_length(subtitle) <= 60),
  description text not null default '' check (char_length(description) <= 400),
  kind text not null default '' check (kind in ('', 'salon', 'plak', 'yazi', 'arsiv', 'mutfak', 'defter')),
  sort_order integer not null default 0);
create table public.topics (
  id uuid primary key default gen_random_uuid(),
  room_id text not null references public.rooms(id),
  author_id uuid references public.profiles(id) on delete set null,
  title text not null check (char_length(title) between 4 and 90),
  kind text not null default 'standard',
  created_at timestamptz not null default now());
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  topic_id uuid not null references public.topics(id) on delete cascade,
  author_id uuid default auth.uid() references public.profiles(id) on delete set null,
  body text not null check (char_length(body) between 1 and 60000),
  created_at timestamptz not null default now());
alter table public.profiles enable row level security;
alter table public.topics enable row level security;
alter table public.posts enable row level security;

create function public.role_weight(r text) returns integer
language sql immutable parallel safe set search_path = '' as $$
  select case r when 'owner' then 5 when 'head_admin' then 4 when 'admin' then 3
                when 'mod' then 2 when 'member' then 1 else 0 end
$$;
create function private.ban_active(p_suspended boolean, p_until timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(p_suspended, false) and (p_until is null or p_until > now())
$$;
create function private.my_weight() returns integer
language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when not p.is_confirmed or private.ban_active(p.is_suspended, p.banned_until) then 0
      when public.role_weight(p.role) <= 1
           and coalesce((select s.maintenance_mode from public.site_settings s where s.id = 1), false) then 0
      else public.role_weight(p.role) end
    from public.profiles p where p.id = auth.uid()), 0)
$$;
grant usage on schema private to authenticated;
