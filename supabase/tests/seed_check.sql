-- YALNIZCA YEREL TEST İÇİN (run_local.sh). Canlı veritabanına ASLA uygulanmaz.
-- 14_seed_mvp_content içeriğini doğrular: JSON biçimleri (docs/engine-contract.md), kimlik
-- bütünlüğü, sınıfa göre başlangıç kuşanımı, ganimet çekilişleri ve her kontrat / zindan katının
-- baştan sona (başlat → bitir → ödül) çalışması. Beklenti tutmazsa durur.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
set client_min_messages = warning;

create function pg_temp.ok(p boolean, p_msg text) returns void language plpgsql as $$
begin
  if p is not true then raise exception 'BEKLENTI TUTMADI: %', p_msg; end if;
  raise notice 'ok  %', p_msg;
end $$;
create function pg_temp.login(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, false);
$$;
-- Verilen sorgunun döndürdüğü her satırı hata olarak raporlar (boş = geçti).
create function pg_temp.none(p_sql text, p_msg text) returns void language plpgsql as $$
declare v text;
begin
  execute format('select string_agg(x::text, '', '') from (%s) t(x)', p_sql) into v;
  if v is not null then raise exception 'BEKLENTI TUTMADI: % -> %', p_msg, v; end if;
  raise notice 'ok  %', p_msg;
end $$;
set client_min_messages = notice;

-- 1 · Sayılar ve yapı ----------------------------------------------------------------
select pg_temp.ok((select count(*) from game.abilities) = 18, '14: 18 yetenek');
select pg_temp.none($$select c.id from game.classes c
  where (select array_agg(a.unlock_level order by a.unlock_level) from game.abilities a where a.class_id = c.id) is distinct from '{1,3,5}'::smallint[]$$,
  '14: her sınıfın yetenekleri seviye 1, 3, 5');
select pg_temp.ok((select count(*) from game.item_bases) = 56, '14: 56 eşya tabanı');
select pg_temp.none($$select slot from unnest(enum_range(null::game.equip_slot)) slot
  where not exists (select 1 from game.item_bases b where b.slot = slot)$$, '14: her ekipman slotunda en az bir taban');
select pg_temp.ok((select count(*) from game.enemies) = 18 and (select count(*) from game.contract_defs) = 9
                  and (select count(*) from game.dungeon_floors) = 10, '14+18: 18 düşman, 9 kontrat, 10 zindan katı');

-- 2 · JSON sözleşmesi (docs/engine-contract.md) -----------------------------------------
create function pg_temp.dice_ok(p text) returns boolean language sql immutable as $$
  select p ~ '^[1-9]d(4|6|8|10|12)$'
$$;
create function pg_temp.statuses_ok(p jsonb) returns boolean language sql stable as $$
  select not exists (
    select 1 from jsonb_path_query(p, 'strict $.**.status') s
     where not (game._cfg('gambit_statuses') ? (s #>> '{}')))
$$;

select pg_temp.none($$select a.id from game.abilities a
  where a.effect ->> 'kind' not in ('attack','save','heal','buff','debuff')
     or (a.effect ? 'dice' and not pg_temp.dice_ok(a.effect ->> 'dice'))
     or (a.effect ? 'stat' and a.effect ->> 'stat' not in ('str','dex','con','int','wis','cha'))
     or (a.effect ? 'save' and a.effect ->> 'save' not in ('str','dex','con','int','wis','cha'))
     or (a.effect ? 'type' and a.effect ->> 'type' not in ('fiziksel','zehir','kanama','ates','lanet','kutsal'))
     or not pg_temp.statuses_ok(a.effect)
     or (a.effect ->> 'kind' in ('attack','save') and not (a.effect ? 'dice'))
     or (a.effect ->> 'kind' = 'save' and not (a.effect ? 'save' and a.effect ? 'stat'))
     or (a.effect ->> 'kind' = 'heal' and not (a.effect ? 'dice'))$$, '14: yetenek effect sözleşmeye uyuyor');
select pg_temp.none($$select a.id from game.abilities a, jsonb_array_elements(coalesce(a.effect -> 'on_fail', '[]') || coalesce(a.effect -> 'on_hit', '[]')) s
  where not (s ? 'turns') or (s ? 'dice' and not pg_temp.dice_ok(s ->> 'dice'))$$, '14: yetenek durum girdileri tam');

select pg_temp.none($$select e.id from game.enemies e
  where jsonb_array_length(e.attacks) = 0
     or exists (select 1 from jsonb_array_elements(e.attacks) a
                 where jsonb_typeof(a -> 'hit') <> 'number' or not pg_temp.dice_ok(a ->> 'dice')
                    or a ->> 'type' not in ('fiziksel','zehir','kanama','ates','lanet','kutsal'))
     or not pg_temp.statuses_ok(e.attacks)
     or exists (select 1 from jsonb_array_elements(e.attacks) a, jsonb_array_elements(coalesce(a -> 'apply', '[]')) s
                 where not (s ? 'turns') or (s ? 'save' and jsonb_typeof(s -> 'dc') <> 'number')
                    or (s ? 'dice' and not pg_temp.dice_ok(s ->> 'dice')))
     or exists (select 1 from jsonb_object_keys(e.traits) k where k not in ('resist','weak','immune','save'))
     or exists (select 1 from jsonb_array_elements_text(coalesce(e.traits -> 'resist', '[]') || coalesce(e.traits -> 'weak', '[]')) t
                 where t not in ('fiziksel','zehir','kanama','ates','lanet','kutsal'))
     or exists (select 1 from jsonb_array_elements_text(coalesce(e.traits -> 'immune', '[]')) t
                 where t not in ('fiziksel','zehir','kanama','ates','lanet','kutsal')
                   and not (game._cfg('gambit_statuses') ? t))
     or exists (select 1 from jsonb_each(e.stats) k where k.key not in ('str','dex','con','int','wis','cha'))$$,
  '14: düşman attacks / traits / stats sözleşmeye uyuyor');

select pg_temp.none($$select d.id from game.stack_defs d
  where (d.kind = 'iksir' and (d.effect ->> 'kind' not in ('heal','buff','cleanse')
         or (d.effect ->> 'kind' = 'heal' and not pg_temp.dice_ok(d.effect ->> 'dice'))))
     or (d.kind = 'run' and (select count(*) from jsonb_object_keys(d.effect)) = 0)
     or (d.kind = 'run' and exists (select 1 from jsonb_object_keys(d.effect) k where k not in ('hit','ac','dmg_dice','type')))
     or not pg_temp.statuses_ok(d.effect)$$, '14: iksir ve rün effect sözleşmeye uyuyor');
select pg_temp.none($$select d.id from game.affix_defs d
  where d.id not in ('str_p','dex_p','con_p','int_p','wis_p','cha_p','ac_p','hit_p','bleed_d4','poison_d4','fire_d4',
                     'save_p','init_p','pierce_p','skill_p','potion_pct')$$, '14: yalnızca motorun bildiği affix kimlikleri');
select pg_temp.none($$select l.id from game.legendary_passives l
  where l.rule_key not in ('kritik_19','ilk_tur_avantaj','ilk_darbe_cift','olumden_don','sis_bagisik','ilk_iksir_bedava')$$,
  '14: yalnızca motorun bildiği Yadigâr kuralları');

-- Yadigâr eşya her slotta bir benzersiz pasif alabilmeli.
select pg_temp.none($$select b.slot::text from (select distinct slot from game.item_bases) b
  where not exists (select 1 from game.legendary_passives l where cardinality(l.slots) = 0 or b.slot = any (l.slots))$$,
  '14: her slotta en az bir Yadigâr pasifi uygun');

-- Her slot ve nadirlikte, nadirliğin en çok affix sayısı kadar farklı affix çıkabilmeli.
select pg_temp.none($$select s.slot || '/' || r.id
  from unnest(enum_range(null::game.equip_slot)) s(slot), game.rarities r
 where (select count(*) from game.affix_defs d
         where (cardinality(d.slots) = 0 or s.slot = any (d.slots)) and d.ranges ? r.id::text) < r.affix_max
   and exists (select 1 from game.item_bases b where b.slot = s.slot)$$,
  '14: her slot ve nadirlikte yeterli affix havuzu');

-- 3 · Kimlik bütünlüğü ------------------------------------------------------------------
select pg_temp.none($$select t.id || ' -> ' || coalesce(e ->> 'base', e ->> 'stack')
  from game.loot_tables t, jsonb_array_elements(t.entries) e
 where (e ? 'base' and not exists (select 1 from game.item_bases b where b.id = e ->> 'base'))
    or (e ? 'stack' and not exists (select 1 from game.stack_defs d where d.id = e ->> 'stack'))
    or not (e ? 'base' or e ? 'stack')$$, '14: ganimet girişleri var olan taban / yığına işaret ediyor');
select pg_temp.none($$select e.id from game.enemies e where e.loot_table_id is null$$, '14: her düşmanın ganimet tablosu var');
select pg_temp.none($$select k from jsonb_each_text(game._cfg('starter_items')) c(k, v), jsonb_array_elements_text(c.v::jsonb) b
  where not exists (select 1 from game.item_bases x where x.id = b)$$, '14: başlangıç eşyaları var');
select pg_temp.none($$select x.id from game.dungeon_floors f, unnest(f.enemy_ids) x(id)
  where not exists (select 1 from game.enemies e where e.id = x.id)$$, '14: zindan dalgaları var olan düşmanlar');
select pg_temp.ok(game._cfg_text('night_watch_loot_table') = 'loot_nobet'
                  and exists (select 1 from game.loot_tables where id = 'loot_nobet'), '14: Gece Nöbeti tablosu bağlı');

-- 4 · Sınıfa göre başlangıç kuşanımı (gerçek character_create) --------------------------
insert into auth.users (id)
select ('10000000-0000-4000-8000-00000000000' || n)::uuid from generate_series(1, 6) n;
insert into public.profiles (id, handle, role, is_confirmed, is_suspended, earned_badges)
select ('10000000-0000-4000-8000-00000000000' || n)::uuid, 'oyuncu' || n, 'member', true, false, '{}' from generate_series(1, 6) n;

do $$
declare
  v_cls text[] := array['sovalye','silahsor','simyaci','ruhban','haydut','buyucu'];
  v_uid uuid; v_id uuid; v_c text; i integer; v_stat text;
begin
  for i in 1 .. 6 loop
    v_c := v_cls[i];
    v_uid := ('10000000-0000-4000-8000-00000000000' || i)::uuid;
    perform set_config('request.jwt.claims', json_build_object('sub', v_uid, 'role', 'authenticated')::text, false);
    set local role authenticated;
    perform game.character_create('Oyuncu ' || v_c, v_c::game.class_id,
                                  '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}'::jsonb);
    reset role;
    select id into v_id from game.characters where user_id = v_uid;

    select cl.primary_stat::text into v_stat from game.classes cl where cl.id = v_c::game.class_id;
    if not exists (select 1 from game.items i join game.item_bases b on b.id = i.base_id
                    where i.owner_id = v_id and i.equipped and i.slot = 'ana_silah' and b.damage_stat::text = v_stat) then
      raise exception 'BEKLENTI TUTMADI: % başlangıç silahı ana statına (%) dayanmıyor / kuşanılı değil', v_c, v_stat;
    end if;
    if not exists (select 1 from game.items where owner_id = v_id and equipped and slot = 'govde') then
      raise exception 'BEKLENTI TUTMADI: % gövde zırhı kuşanılamadı', v_c;
    end if;
    if not exists (select 1 from game.items where owner_id = v_id and equipped and slot = 'iksir_kemeri') then
      raise exception 'BEKLENTI TUTMADI: % kemeri kuşanılı değil', v_c;
    end if;
    if (select count(*) from game.items where owner_id = v_id and not equipped) > 0 then
      raise exception 'BEKLENTI TUTMADI: % için kuşanılamayan başlangıç eşyası var', v_c;
    end if;
    if coalesce((select qty from game.stacks where owner_id = v_id and def_id = 'iksir_can_kucuk'), 0) <> 3
       or not exists (select 1 from game.belt where owner_id = v_id and pos = 1 and def_id = 'iksir_can_kucuk') then
      raise exception 'BEKLENTI TUTMADI: % başlangıç iksiri / kemeri hatalı', v_c;
    end if;
    raise notice 'ok  14: % başlangıç kuşanımı (silah, gövde, kemer, 3 iksir)', v_c;
  end loop;
end $$;

-- 5 · Ganimet çekilişleri ------------------------------------------------------------------
update game.config set value = '100000' where key = 'bag_size';
select id as roller from game.characters where name = 'Oyuncu sovalye' \gset
do $$
declare t record; n integer; r jsonb; v_items integer;
begin
  for t in select id from game.loot_tables loop
    v_items := 0;
    for n in 1 .. 300 loop
      r := game._roll_loot((select id from game.characters where name = 'Oyuncu sovalye'), t.id, 5, 'test');
      v_items := v_items + jsonb_array_length(r -> 'items');
    end loop;
    raise notice 'ok  14: % 300 çekiliş, % eşya', t.id, v_items;
  end loop;
end $$;
select pg_temp.none($$select i.id::text from game.items i join game.rarities r on r.id = i.rarity
  where jsonb_array_length(i.affixes) not between r.affix_min and r.affix_max
     or (r.has_legendary and i.legendary_id is null) or (not r.has_legendary and i.legendary_id is not null)$$,
  '14: düşen eşyalarda affix sayısı ve Yadigâr pasifi nadirliğe uygun');
select pg_temp.ok((select count(distinct rarity) from game.items where source = 'test') >= 4, '14: ganimetten en az 4 nadirlik düştü');

-- 6 · Her kontrat ve her zindan katı baştan sona --------------------------------------------
update game.characters set level = 10, energy = 100 where name = 'Oyuncu silahsor';
select user_id as pu from game.characters where name = 'Oyuncu silahsor' \gset

do $$
declare
  c record; v_uid uuid := (select user_id from game.characters where name = 'Oyuncu silahsor');
  v_b uuid; v_snap jsonb; v_r jsonb; v_gold bigint; v_xp bigint;
begin
  set local role service_role;
  for c in select id, enemy_id, energy_cost from game.contract_defs order by sort loop
    reset role;
    update game.characters set energy = 100, energy_at = now() where user_id = v_uid;
    set local role service_role;
    v_b := (game.svc_battle_start(v_uid, 'kontrat', c.id) ->> 'battle_id')::uuid;
    v_snap := game.svc_battle_load(v_uid);
    if jsonb_array_length(v_snap #> '{snapshot,attacker,abilities}') < 3 or jsonb_array_length(v_snap #> '{snapshot,attacker,items}') < 3 then
      raise exception 'BEKLENTI TUTMADI: % anlık görüntüde yetenek ya da eşya eksik: %', c.id, v_snap;
    end if;
    reset role;
    select gold, xp into v_gold, v_xp from game.characters where user_id = v_uid;
    set local role service_role;
    v_r := game.svc_battle_commit(v_b, 0, '{"skill":"basari"}', '[]', 4, 'zafer');
    reset role;
    if (select gold from game.characters where user_id = v_uid) <= v_gold
       or (select xp from game.characters where user_id = v_uid) <= v_xp then
      raise exception 'BEKLENTI TUTMADI: % zaferde altın / XP verilmedi: %', c.id, v_r;
    end if;
    raise notice 'ok  14: kontrat % (% düşmanı) başlat → yetenek+eşya anlık görüntüsü → zafer ödülü', c.id, c.enemy_id;
    set local role service_role;
  end loop;
  reset role;
end $$;

do $$
declare
  f record; v_uid uuid := (select user_id from game.characters where name = 'Oyuncu silahsor'); v_b uuid;
begin
  for f in select floor from game.dungeon_floors order by floor loop
    update game.characters set dungeon_tickets = 6, dungeon_at = now() where user_id = v_uid;
    set local role service_role;
    v_b := (game.svc_battle_start(v_uid, 'zindan', f.floor::text) ->> 'battle_id')::uuid;
    perform game.svc_battle_commit(v_b, 0, '{}', '[]', 5, 'zafer');
    reset role;
    raise notice 'ok  14: zindan kat % başlat → zafer', f.floor;
  end loop;
  if (select dungeon_floor from game.characters where user_id = v_uid) <> 10 then
    raise exception 'BEKLENTI TUTMADI: zindan 10. kata ilerlemedi';
  end if;
end $$;

\echo SEED TESTI TAMAM
