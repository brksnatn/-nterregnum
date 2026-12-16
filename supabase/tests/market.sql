-- YALNIZCA YEREL TEST İÇİN (ig_seed). Canlıya ASLA uygulanmaz.
-- Migrasyon 21: Kara Borsa (eşya + materyal ilanı, teklif/iade, Hemen Al, vergi, süre sonu, browse, mine).
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
set client_min_messages = notice;
\set u1 'bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
\set u2 'bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbb2'
\set u3 'bbbbbbb3-bbbb-4bbb-8bbb-bbbbbbbbbbb3'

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

insert into auth.users (id) values (:'u1'), (:'u2'), (:'u3');
insert into public.profiles (id, handle, role, is_confirmed, is_suspended, earned_badges) values
  (:'u1', 'kb_a', 'member', true, false, '{}'), (:'u2', 'kb_b', 'member', true, false, '{}'),
  (:'u3', 'kb_c', 'member', true, false, '{}');
select pg_temp.login(:'u1');
set role authenticated;
select game.character_create('Tüccar', 'sovalye', '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}') \g /dev/null
select pg_temp.login(:'u2');
select game.character_create('Alıcı', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
select pg_temp.login(:'u3');
select game.character_create('Rakip Alıcı', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
reset role;
select id as c1 from game.characters where user_id = :'u1' \gset
select id as c2 from game.characters where user_id = :'u2' \gset
select id as c3 from game.characters where user_id = :'u3' \gset
update game.characters set gold = 100000 where id in (:'c1', :'c2', :'c3');
select game._roll_item(:'c1', 'demir_kilic', 'nadir', 5, 'test') as i1 \gset
select game._roll_item(:'c1', 'demir_kilic', 'siradan', 1, 'test') as i2 \gset
select game._roll_item(:'c1', 'demir_kilic', 'islenmis', 3, 'test') as i3 \gset
select game._roll_item(:'c1', 'demir_kilic', 'siradan', 2, 'test') as i_bound \gset
select id as i_eq from game.items where owner_id = :'c1' and equipped limit 1 \gset
update game.items set bound_at = now() where id = :'i_bound';
select game._stack_add(:'c1', 'demir_parcasi', 50) \g /dev/null
select game._stack_add(:'c1', 'iksir_can_kucuk', 3) \g /dev/null

-- 1 · Eşya ilanı kuralları ------------------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.expect(format($$select game.market_list(%L, 100, 500, 12)$$, :'i_bound'), 'IG_BOUND');
select pg_temp.expect(format($$select game.market_list(%L, 100, 500, 12)$$, :'i_eq'), 'IG_ITEM');
select pg_temp.expect(format($$select game.market_list(%L, 100, 500, 7)$$, :'i1'), 'IG_MARKET');
select pg_temp.expect(format($$select game.market_list(%L, 100, 50, 12)$$, :'i1'), 'IG_MARKET');
select (game.market_list(:'i1', 100, 500, 24) ->> 'auction_id')::uuid as a1 \gset
select (game.market_list(:'i2', 40, null, 12) ->> 'auction_id')::uuid as a2 \gset
select pg_temp.expect(format($$select game.market_list(%L, 100, 500, 12)$$, :'i1'), 'IG_ITEM');
reset role;
select pg_temp.ok((select listed from game.items where id = :'i1'), '21: ilandaki eşya kilitli');

-- 2 · Materyal ilanı ---------------------------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.expect($$select game.market_list_stack('iksir_can_kucuk', 1, 10, null, 12)$$, 'IG_ITEM');
select pg_temp.expect($$select game.market_list_stack('demir_parcasi', 0, 10, null, 12)$$, 'IG_MARKET');
select pg_temp.expect($$select game.market_list_stack('demir_parcasi', 999, 10, null, 12)$$, 'IG_STACK');
select (game.market_list_stack('demir_parcasi', 20, 100, 300, 12) ->> 'auction_id')::uuid as s1 \gset
select (game.market_list_stack('demir_parcasi', 10, 50, null, 12) ->> 'auction_id')::uuid as s2 \gset
reset role;
select pg_temp.ok((select qty from game.stacks where owner_id = :'c1' and def_id = 'demir_parcasi') = 20, '21: materyal ilan süresince envanterden düştü (50-30=20)');

-- 3 · Teklif / iade / kendi ilanı ------------------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.expect(format($$select game.market_bid(%L, 500)$$, :'a2'), 'IG_AUCTION');
select pg_temp.expect(format($$select game.market_buyout(%L)$$, :'s1'), 'IG_AUCTION');
reset role;
select pg_temp.login(:'u2');
set role authenticated;
select pg_temp.expect(format($$select game.market_bid(%L, 39)$$, :'a2'), 'IG_BID');
select game.market_bid(:'a2', 100) \g /dev/null
select pg_temp.ok((select gold from game.characters) = 99900, '21: teklif altını emanete aldı');
reset role;
select pg_temp.login(:'u3');
set role authenticated;
select pg_temp.expect(format($$select game.market_bid(%L, 101)$$, :'a2'), 'IG_BID');   -- asgari artış %5
select game.market_bid(:'a2', 105) \g /dev/null
reset role;
select pg_temp.ok((select gold from game.characters where id = :'c2') = 100000, '21: üst teklifle önceki teklif sahibine altın iade edildi');
select pg_temp.ok((select gold from game.characters where id = :'c3') = 99895 and (select bidder_id from game.auctions where id = :'a2') = :'c3', '21: yeni lider emanette');

-- 4 · Hemen Al: eşya (çanta kontrolü) ve materyal (vergi) -----------------------------------
update game.config set value = '0' where key = 'bag_size';
select pg_temp.login(:'u2');
set role authenticated;
select pg_temp.expect(format($$select game.market_buyout(%L)$$, :'a1'), 'IG_BAG');
select pg_temp.expect(format($$select game.market_bid(%L, 150)$$, :'a1'), 'IG_BAG');
reset role;
update game.config set value = '40' where key = 'bag_size';
select pg_temp.ok((select gold from game.characters where id = :'c2') = 100000, '21: çantası dolu alıcıdan altın kesilmedi');
select gold as g1_before from game.characters where id = :'c1' \gset
select pg_temp.login(:'u2');
set role authenticated;
select game.market_buyout(:'s1') \g /dev/null
select game.market_buyout(:'a1') \g /dev/null
reset role;
select pg_temp.ok((select qty from game.stacks where owner_id = :'c2' and def_id = 'demir_parcasi') = 20, '21: alıcı 20 demir parçası aldı');
select pg_temp.ok((select owner_id from game.items where id = :'i1') = :'c2' and not (select listed from game.items where id = :'i1'), '21: eşya alıcıya geçti, kilit açıldı');
select pg_temp.ok((select gold from game.characters where id = :'c1') = :'g1_before'::bigint + (300 - floor(300 * 0.09)) + (500 - floor(500 * 0.09)), '21: satıcıya %9 vergi kesilmiş tutar yattı');
select pg_temp.ok((select status from game.auctions where id = :'s1') = 'satildi' and (select sold_price from game.auctions where id = :'s1') = 300, '21: ilan satıldı olarak kapandı');

-- 5 · İptal -------------------------------------------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.expect(format($$select game.market_cancel(%L)$$, :'a2'), 'IG_AUCTION');     -- teklif almış
select game.market_cancel(:'s2') \g /dev/null
reset role;
select pg_temp.ok((select qty from game.stacks where owner_id = :'c1' and def_id = 'demir_parcasi') = 30, '21: iptalde materyal satıcıya döndü');

-- 6 · Browse + filtreler + mine ------------------------------------------------------------
select game._roll_item(:'c1', 'demir_kilic', 'kadim', 9, 'test') as i4 \gset
select pg_temp.login(:'u1');
set role authenticated;
select game.market_list(:'i4', 900, null, 48) \g /dev/null
select game.market_list_stack('demir_parcasi', 5, 20, null, 12) \g /dev/null
reset role;
select pg_temp.login(:'u3');
set role authenticated;
select game.market_browse() as br0 \gset
select game.market_browse(p_kind => 'stack') as br_s \gset
select game.market_browse(p_rarity => 'kadim') as br_r \gset
select game.market_browse(p_query => 'demir par') as br_q \gset
select game.market_browse(p_query => '%', p_sort => 'fiyat') as br_p \gset
select game.market_browse(p_max_level => 5) as br_l \gset
reset role;
select pg_temp.ok((:'br0'::jsonb ->> 'total')::int = 3, '21: browse: 3 aktif ilan (a2, kadim eşya, materyal)');
select pg_temp.ok((:'br0'::jsonb #>> '{rules,tax_rate}')::numeric = 0.09 and (:'br0'::jsonb #> '{rules,durations}') = '[12,24,48]'::jsonb, '21: browse kuralları (vergi, süreler)');
select pg_temp.ok((:'br_s'::jsonb ->> 'total')::int = 1 and (:'br_s'::jsonb #>> '{rows,0,kind}') = 'stack', '21: tür filtresi (materyal)');
select pg_temp.ok((:'br_r'::jsonb ->> 'total')::int = 1 and (:'br_r'::jsonb #>> '{rows,0,rarity}') = 'kadim', '21: nadirlik filtresi');
select pg_temp.ok((:'br_q'::jsonb ->> 'total')::int = 1, '21: ad arama');
select pg_temp.ok((:'br_p'::jsonb ->> 'total')::int = 0, '21: joker karakter kaçışlı: "%" her şeyi eşleştirmez');
select pg_temp.ok((:'br_l'::jsonb ->> 'total')::int = 1, '21: seviye filtresi (≤5: yalnızca a2)');
select pg_temp.ok((:'br0'::jsonb #>> '{rows,0,min_bid}')::bigint > 0 and (select count(*) from jsonb_array_elements(:'br0'::jsonb -> 'rows') e where (e ->> 'leading')::boolean) = 1, '21: min_bid ve "önde" bayrağı');
select pg_temp.login(:'u3');
set role authenticated;
select game.market_mine() as mi3 \gset
reset role;
select pg_temp.ok((:'mi3'::jsonb #>> '{bids,0,outcome}') = 'onde', '21: market_mine: tekliflerde "önde"');
select pg_temp.login(:'u2');
set role authenticated;
select game.market_mine() as mi2 \gset
reset role;
select pg_temp.ok((select count(*) from jsonb_array_elements(:'mi2'::jsonb -> 'bids') e where e ->> 'outcome' = 'kazandin') = 2
                  and (select count(*) from jsonb_array_elements(:'mi2'::jsonb -> 'bids') e where e ->> 'outcome' = 'geride') = 1, '21: market_mine: 2 kazanıldı, 1 geride');
select pg_temp.login(:'u1');
set role authenticated;
select game.market_mine() as mi1 \gset
reset role;
select pg_temp.ok((select count(*) from jsonb_array_elements(:'mi1'::jsonb -> 'listings') e where (e ->> 'can_cancel')::boolean) = 2
                  and (select count(*) from jsonb_array_elements(:'mi1'::jsonb -> 'listings') e where e ->> 'status' = 'satildi' and e ->> 'net' is not null) = 2, '21: market_mine: iptal edilebilir 2 ilan, 2 satış net tutarla');

-- 7 · Süre sonu çözümleme (browse kendiliğinden çözer) ------------------------------------------
update game.auctions set ends_at = now() - interval '1 minute' where id = :'a2';
update game.auctions set ends_at = now() - interval '1 minute' where seller_id = :'c1' and status = 'acik' and id <> :'a2';
select pg_temp.login(:'u3');
set role authenticated;
select game.market_browse() as br_end \gset
reset role;
select pg_temp.ok((:'br_end'::jsonb ->> 'total')::int = 0, '21: süresi dolan ilanlar listeden kalktı');
select pg_temp.ok((select owner_id from game.items where id = :'i2') = :'c3' and (select status from game.auctions where id = :'a2') = 'satildi', '21: teklifli ilan en yüksek teklif sahibine satıldı');
select pg_temp.ok((select owner_id from game.items where id = :'i4') = :'c1' and not (select listed from game.items where id = :'i4'), '21: teklifsiz ilanın eşyası satıcıya döndü');
select pg_temp.ok((select qty from game.stacks where owner_id = :'c1' and def_id = 'demir_parcasi') = 30, '21: teklifsiz materyal satıcıya döndü');
select pg_temp.ok((select count(*) from game.auctions where status = 'acik') = 0, '21: açık ilan kalmadı');

-- 8 · Yetkiler ------------------------------------------------------------------------------------
select pg_temp.ok(has_function_privilege('authenticated', 'game.market_browse(text, text, game.equip_slot, game.rarity, integer, integer, bigint, text, integer, integer)', 'execute')
                  and has_function_privilege('authenticated', 'game.market_mine()', 'execute')
                  and has_function_privilege('authenticated', 'game.market_list_stack(text, integer, bigint, bigint, integer)', 'execute')
                  and not has_function_privilege('anon', 'game.market_mine()', 'execute')
                  and not has_function_privilege('authenticated', 'game._auction_close(uuid, uuid, bigint)', 'execute')
                  and not has_function_privilege('authenticated', 'game._market_bag_guard(uuid, game.auctions)', 'execute'), '21: yetkiler');
\echo KARABORSA TESTI TAMAM
