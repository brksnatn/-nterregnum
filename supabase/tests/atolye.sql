-- YALNIZCA YEREL TEST İÇİN (ig_seed). Canlıya ASLA uygulanmaz.
-- Migrasyon 19: Simyacı & Zırhçı Atölyesi (parçalama, kırılmayan yükseltme, tek affix yenileme, soket, rün üretimi).
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
set client_min_messages = notice;
\set u1 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
\set u2 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbc'

create function pg_temp.ok(p boolean, p_msg text) returns void language plpgsql as $$
begin
  if p is not true then raise exception 'BEKLENTI TUTMADI: %', p_msg; end if;
  raise notice 'ok  %', p_msg;
end $$;
create function pg_temp.expect(p_sql text, p_prefix text) returns void language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if sqlerrm like p_prefix || '%' then raise notice 'ok  beklenen hata %', left(sqlerrm, 60); return; end if;
    raise exception 'YANLIS HATA (% bekleniyordu): %', p_prefix, sqlerrm;
  end;
  raise exception 'HATA BEKLENIYORDU (%): %', p_prefix, p_sql;
end $$;
create function pg_temp.login(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, false);
$$;

insert into auth.users (id) values (:'u1'), (:'u2');
insert into public.profiles (id, handle, role, is_confirmed, is_suspended, earned_badges) values
  (:'u1', 'atl_a', 'member', true, false, '{}'), (:'u2', 'atl_b', 'member', true, false, '{}');
select pg_temp.login(:'u1');
set role authenticated;
select game.character_create('Demirci Usta', 'sovalye', '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}') \g /dev/null
select pg_temp.login(:'u2');
select game.character_create('Baska Usta', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
reset role;
select id as c1 from game.characters where user_id = :'u1' \gset
select id as c2 from game.characters where user_id = :'u2' \gset
update game.characters set gold = 100000 where id in (:'c1', :'c2');
select pg_temp.login(:'u1');

-- 0 · Yardımcılar ---------------------------------------------------------------------------
select pg_temp.ok(game._upgrade_affixes('ana_silah', false, 5) = '[{"id":"hit_p","v":3}]'::jsonb
              and game._upgrade_affixes('govde', false, 5) = '[{"id":"ac_p","v":2}]'::jsonb
              and game._upgrade_affixes('yan_el', true, 1) = '[{"id":"ac_p","v":1}]'::jsonb
              and game._upgrade_affixes('iksir_kemeri', false, 4) = '[{"id":"potion_pct","v":20}]'::jsonb
              and game._upgrade_affixes('ana_silah', false, 0) = '[]'::jsonb, '19: yükseltme bonus tablosu');

-- Test eşyaları (sunucu zarlarıyla): her nadirlikte bir kılıç / zırh
select game._roll_item(:'c1', 'demir_kilic', 'nadir', 5, 'test') as w_nadir \gset
select game._roll_item(:'c1', 'demir_kilic', 'kadim', 8, 'test') as w_kadim \gset
select game._roll_item(:'c1', 'demir_kilic', 'siradan', 1, 'test') as w_sir \gset
select game._roll_item(:'c1', 'demir_kilic', 'islenmis', 3, 'test') as w_isl \gset
select game._roll_item(:'c1', 'demir_kusak_zirh', 'siradan', 1, 'test') as z_sir \gset
select game._roll_item(:'c2', 'demir_kilic', 'nadir', 5, 'test') as o_item \gset
select jsonb_array_length(affixes) as n_aff from game.items where id = :'w_nadir' \gset

-- 1 · Özet --------------------------------------------------------------------------------------
set role authenticated;
select game.workshop_overview() as ov \gset
reset role;
select pg_temp.ok((:'ov'::jsonb ->> 'gold')::bigint = 100000 and jsonb_typeof(:'ov'::jsonb -> 'upgrade_table') = 'object'
                  and jsonb_array_length(:'ov'::jsonb -> 'materials') >= 0, '19: workshop_overview altın + tarifler');

-- 2 · Yükseltme: başarısızlıkta eşya KIRILMAZ -----------------------------------------------------------
select game._stack_add(:'c1', 'demir_parcasi', 100) \g /dev/null
select game._stack_add(:'c1', 'okult_tozu', 50) \g /dev/null
select game._stack_add(:'c1', 'pirinc_disli', 50) \g /dev/null
select gold as g0 from game.characters where id = :'c1' \gset
select qty as m0 from game.stacks where owner_id = :'c1' and def_id = 'demir_parcasi' \gset
set role authenticated;
select game.item_upgrade(:'w_nadir') as up1 \gset
reset role;
select pg_temp.ok((:'up1'::jsonb ->> 'success')::boolean = true and (select upgrade from game.items where id = :'w_nadir') = 1, '19: +1 (%100) başarılı');
-- seviye 2'yi şansı 0 yap → kesin başarısız
update game.config set value = jsonb_set(value, '{2,chance}', '0') where key = 'upgrade_table';
select gold as g1 from game.characters where id = :'c1' \gset
select qty as m1 from game.stacks where owner_id = :'c1' and def_id = 'demir_parcasi' \gset
set role authenticated;
select game.item_upgrade(:'w_nadir') as up2 \gset
reset role;
select pg_temp.ok((:'up2'::jsonb ->> 'success')::boolean = false, '19: şans %0 → başarısız');
select pg_temp.ok(exists (select 1 from game.items where id = :'w_nadir') and (select upgrade from game.items where id = :'w_nadir') = 1
                  and jsonb_array_length((select affixes from game.items where id = :'w_nadir')) = :n_aff, '19: başarısız yükseltmede eşya kırılmadı, seviyesi ve affix''leri aynı');
select pg_temp.ok((select gold from game.characters where id = :'c1') < :g1
                  and (select qty from game.stacks where owner_id = :'c1' and def_id = 'demir_parcasi') < :m1, '19: başarısızlıkta altın ve materyal yine de harcandı');
-- 100 başarısız deneme: eşya hep yerinde
update game.characters set gold = 10000000 where id = :'c1';
do $$
declare i int; v_n int; v_item uuid := (select id from game.items where base_id = 'demir_kilic' and rarity = 'nadir' and owner_id = (select id from game.characters where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text, false);
  perform game._stack_add((select id from game.characters where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'demir_parcasi', 2000);
  perform game._stack_add((select id from game.characters where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'okult_tozu', 500);
  perform game._stack_add((select id from game.characters where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'pirinc_disli', 500);
  set local role authenticated;
  for i in 1 .. 100 loop perform game.item_upgrade(v_item); exit when (select upgrade from game.items where id = v_item) >= 2; end loop;
  reset role;
  select count(*) into v_n from game.items where id = v_item;
  if v_n <> 1 then raise exception 'BEKLENTI TUTMADI: eşya kayboldu'; end if;
end $$;
select pg_temp.ok((select upgrade from game.items where id = :'w_nadir') = 1, '19: şans 0 iken 100 deneme sonrası eşya hâlâ var, seviye değişmedi');
update game.config set value = jsonb_set(value, '{2,chance}', '100') where key = 'upgrade_table';
update game.config set value = jsonb_set(value, '{3,chance}', '100') where key = 'upgrade_table';
update game.config set value = jsonb_set(value, '{4,chance}', '100') where key = 'upgrade_table';
update game.config set value = jsonb_set(value, '{5,chance}', '100') where key = 'upgrade_table';
set role authenticated;
select game.item_upgrade(:'w_nadir') \g /dev/null
select game.item_upgrade(:'w_nadir') \g /dev/null
select game.item_upgrade(:'w_nadir') \g /dev/null
select game.item_upgrade(:'w_nadir') \g /dev/null
select pg_temp.expect(format($$select game.item_upgrade(%L)$$, :'w_nadir'), 'IG_UPGRADE');
reset role;
select pg_temp.ok((select upgrade from game.items where id = :'w_nadir') = 5, '19: +5''e kadar çıktı, üstü reddedildi');
-- başkasının eşyası / yetersiz altın
set role authenticated;
select pg_temp.expect(format($$select game.item_upgrade(%L)$$, :'o_item'), 'IG_ITEM');
reset role;
update game.characters set gold = 0 where id = :'c1';
select upgrade as upz from game.items where id = :'w_isl' \gset
set role authenticated;
select pg_temp.expect(format($$select game.item_upgrade(%L)$$, :'w_isl'), 'IG_GOLD');
reset role;
select pg_temp.ok((select upgrade from game.items where id = :'w_isl') = :upz, '19: yetersiz altında hiçbir şey değişmedi');
update game.characters set gold = 100000 where id = :'c1';
delete from game.stacks where owner_id = :'c1' and def_id = 'pirinc_disli';
select upgrade as up_s from game.items where id = :'w_sir' \gset
update game.config set value = jsonb_set(value, '{3,chance}', '100') where key = 'upgrade_table';
update game.items set upgrade = 2 where id = :'w_sir';
select gold as gm from game.characters where id = :'c1' \gset
set role authenticated;
select pg_temp.expect(format($$select game.item_upgrade(%L)$$, :'w_sir'), 'IG_STACK');
reset role;
select pg_temp.ok((select gold from game.characters where id = :'c1') = :gm and (select upgrade from game.items where id = :'w_sir') = 2, '19: yetersiz materyalde altın da geri alındı (atomik)');
update game.items set upgrade = 0 where id = :'w_sir';
select game._stack_add(:'c1', 'pirinc_disli', 50) \g /dev/null

-- 3 · Savaşta yükseltme bonusu ------------------------------------------------------------------------
select id as eq_w from game.items where owner_id = :'c1' and equipped and slot = 'ana_silah' \gset
update game.items set upgrade = 3 where id = :'eq_w';
set role service_role;
select game.svc_battle_start(:'u1', 'kontrat', 'han_mahzeni_kopekler') as sb \gset
reset role;
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'sb'::jsonb #> '{snapshot,attacker,items}') i
                           where i ->> 'id' = :'eq_w' and i -> 'affixes' @> '[{"id":"hit_p","v":2}]'::jsonb), '19: +3 silah anlık görüntüde hit_p +2 taşır');
update game.battles set status = 'bitti', result = 'yenilgi', finished_at = now() where attacker_id = :'c1';
update game.items set upgrade = 0 where id = :'eq_w';

-- 4 · Tek affix yenileme -----------------------------------------------------------------------------
select affixes as before from game.items where id = :'w_nadir' \gset
set role authenticated;
select game.item_reroll(:'w_nadir', 1) as rr \gset
reset role;
select pg_temp.ok((select (affixes -> 0) = (:'before'::jsonb -> 0) and (affixes -> 2) = (:'before'::jsonb -> 2)
                          and jsonb_array_length(affixes) = jsonb_array_length(:'before'::jsonb) from game.items where id = :'w_nadir'),
                  '19: yalnızca seçilen affix değişti, diğerleri aynı');
select pg_temp.ok((select (affixes -> 1) = (:'rr'::jsonb -> 'new') from game.items where id = :'w_nadir')
                  and (select count(distinct a ->> 'id') = jsonb_array_length(affixes) from game.items i, jsonb_array_elements(i.affixes) a where i.id = :'w_nadir' group by i.id), '19: yeni affix kayıtlı ve tekrar yok');
set role authenticated;
select pg_temp.expect(format($$select game.item_reroll(%L, 9)$$, :'w_nadir'), 'IG_AFFIX');
select pg_temp.expect(format($$select game.item_reroll(%L, 0)$$, :'w_sir'), 'IG_AFFIX');
select pg_temp.expect(format($$select game.item_reroll(%L, 0)$$, :'o_item'), 'IG_ITEM');
reset role;
-- 50 yenileme: geçersiz affix çıkmaz, eşya sağlam
do $$
declare i int; v_item uuid := (select id from game.items where base_id = 'demir_kilic' and rarity = 'nadir' and owner_id = (select id from game.characters where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'));
begin
  perform set_config('request.jwt.claims', json_build_object('sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'role', 'authenticated')::text, false);
  update game.characters set gold = 1000000 where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  perform game._stack_add((select id from game.characters where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'okult_tozu', 500);
  perform game._stack_add((select id from game.characters where user_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'), 'pirinc_disli', 500);
  set local role authenticated;
  for i in 1 .. 50 loop perform game.item_reroll(v_item, i % 3); end loop;
  reset role;
  if exists (select 1 from game.items it, jsonb_array_elements(it.affixes) a where it.id = v_item and not exists (select 1 from game.affix_defs d where d.id = a ->> 'id'))
     or (select count(distinct a ->> 'id') from game.items it, jsonb_array_elements(it.affixes) a where it.id = v_item) <> (select jsonb_array_length(affixes) from game.items where id = v_item) then
    raise exception 'BEKLENTI TUTMADI: yenileme geçersiz / yinelenen affix üretti';
  end if;
end $$;
select pg_temp.ok(true, '19: 50 yenileme sonrası affix''ler geçerli ve benzersiz');

-- 5 · Soket ve rün üretimi ----------------------------------------------------------------------------
select game._stack_add(:'c1', 'run_isabet', 2) \g /dev/null
set role authenticated;
select pg_temp.expect(format($$select game.item_socket(%L, 'run_isabet')$$, :'w_nadir'), 'IG_SOCKET');
select pg_temp.expect(format($$select game.item_socket(%L, 'demir_parcasi')$$, :'w_kadim'), 'IG_SOCKET');
select game.item_socket(:'w_kadim', 'run_isabet') \g /dev/null
reset role;
select pg_temp.ok((select socket_id from game.items where id = :'w_kadim') = 'run_isabet'
                  and (select qty from game.stacks where owner_id = :'c1' and def_id = 'run_isabet') = 1, '19: rün soketlendi, 1 rün düştü');
set role authenticated;
select game.rune_craft('run_ates') \g /dev/null
select game.item_socket(:'w_kadim', 'run_ates') as sk \gset
reset role;
select pg_temp.ok((:'sk'::jsonb ->> 'replaced') = 'run_isabet' and (select socket_id from game.items where id = :'w_kadim') = 'run_ates', '19: üretilen rün eskisinin yerine geçti');
set role authenticated;
select pg_temp.expect($$select game.rune_craft('yok_boyle_run')$$, 'IG_RUNE');
reset role;
set role service_role;
select game.svc_battle_start(:'u1', 'kontrat', 'han_mahzeni_kopekler') as sb2 \gset
reset role;
update game.battles set status = 'bitti', result = 'yenilgi', finished_at = now() where attacker_id = :'c1';
update game.items set equipped = false where owner_id = :'c1' and slot = 'ana_silah';
update game.items set equipped = true, bound_at = now() where id = :'w_kadim';
set role service_role;
select game.svc_battle_start(:'u1', 'kontrat', 'han_mahzeni_kopekler') as sb3 \gset
reset role;
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'sb3'::jsonb #> '{snapshot,attacker,items}') i
                           where i ->> 'id' = :'w_kadim' and i -> 'socket' = '{"dmg_dice":"1d4","type":"ates"}'::jsonb), '19: soketli rün savaş anlık görüntüsünde');
update game.battles set status = 'bitti', result = 'yenilgi', finished_at = now() where attacker_id = :'c1';
update game.items set equipped = false where id = :'w_kadim';

-- 6 · Parçalama -----------------------------------------------------------------------------------------
set role authenticated;
select pg_temp.expect(format($$select game.item_salvage(array[%L]::uuid[])$$, :'o_item'), 'IG_ITEM');
select pg_temp.expect($$select game.item_salvage('{}'::uuid[])$$, 'IG_SALVAGE');
reset role;
select id as eq_any from game.items where owner_id = :'c1' and equipped limit 1 \gset
set role authenticated;
select pg_temp.expect(format($$select game.item_salvage(array[%L]::uuid[])$$, :'eq_any'), 'IG_SALVAGE');
reset role;
update game.items set listed = true where id = :'w_isl';
set role authenticated;
select pg_temp.expect(format($$select game.item_salvage(array[%L]::uuid[])$$, :'w_isl'), 'IG_LISTED');
reset role;
update game.items set listed = false where id = :'w_isl';
select coalesce(qty, 0) as dm0 from (select 1) x left join game.stacks s on s.owner_id = :'c1' and s.def_id = 'demir_parcasi' \gset
select coalesce(qty, 0) as rn0 from (select 1) x left join game.stacks s on s.owner_id = :'c1' and s.def_id = 'run_ates' \gset
set role authenticated;
select game.item_salvage(array[:'w_sir', :'z_sir', :'w_isl', :'w_kadim']::uuid[]) as sv \gset
reset role;
select pg_temp.ok((:'sv'::jsonb ->> 'salvaged')::int = 4 and not exists (select 1 from game.items where id in (:'w_sir', :'z_sir', :'w_isl', :'w_kadim')), '19: 4 eşya parçalandı ve silindi');
select pg_temp.ok((select qty from game.stacks where owner_id = :'c1' and def_id = 'demir_parcasi') >= :dm0 + 4
                  and (select qty from game.stacks where owner_id = :'c1' and def_id = 'run_ates') = :rn0 + 1, '19: materyal eklendi ve soketli rün iade edildi');
select pg_temp.ok(exists (select 1 from jsonb_array_elements(:'sv'::jsonb -> 'gained') g where g ->> 'id' = 'okult_tozu' and (g ->> 'qty')::int >= 3), '19: Kadim/İşlenmiş parçalama Okült Toz verdi');
-- 21 eşya çağrısı reddedilir
select string_agg(quote_literal(gen_random_uuid()::text), ',') as many from generate_series(1, 21) \gset
set role authenticated;
select pg_temp.expect(format($$select game.item_salvage(array[%s]::uuid[])$$, :'many'), 'IG_SALVAGE');
reset role;

-- 7 · Yetkiler ---------------------------------------------------------------------------------------------
select pg_temp.ok(has_function_privilege('authenticated', 'game.item_upgrade(uuid)', 'execute')
                  and not has_function_privilege('anon', 'game.item_upgrade(uuid)', 'execute')
                  and not has_function_privilege('authenticated', 'game._take_mats(uuid,jsonb)', 'execute')
                  and not has_function_privilege('authenticated', 'game._workshop_item(uuid,uuid)', 'execute'), '19: istemci yalnızca atölye RPC''lerini çağırır');

select 'ATOLYE TESTI TAMAM' as sonuc;
