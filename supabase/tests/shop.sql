-- YALNIZCA YEREL TEST İÇİN (ig_seed: tüm migrasyonlar + MVP içeriği). Canlıya ASLA uygulanmaz.
-- NPC dükkânı (migrasyon 17) ve kuşanma kuralları (migrasyon 05) uçtan uca.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
set client_min_messages = notice;
\set u1 '55555555-5555-4555-8555-555555555555'
\set u2 '66666666-6666-4666-8666-666666666666'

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
  (:'u1', 'dukkan_a', 'member', true, false, '{}'), (:'u2', 'dukkan_b', 'member', true, false, '{}');

select pg_temp.login(:'u1');
set role authenticated;
select game.character_create('Demirci', 'sovalye', '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}') \g /dev/null
reset role;
select id as c1 from game.characters where user_id = :'u1' \gset
update game.characters set gold = 1000 where id = :'c1';

-- 1 · Teklifler ----------------------------------------------------------------
set role authenticated;
select game.shop_offers() as o1 \gset
select pg_temp.ok(jsonb_array_length(:'o1'::jsonb -> 'offers') >= 8, '17: günlük teklifler üretildi');
select pg_temp.ok(not exists (select 1 from game.shop_offers where owner_id = :'c1' and rarity not in ('siradan','islenmis','nadir')), '17: en fazla Nadir');
select pg_temp.ok((select count(*) from game.shop_offers where owner_id = :'c1' and kind = 'potion') = 5, '17: 5 savaş iksiri teklifte');
select pg_temp.ok(game.shop_offers() -> 'offers' = :'o1'::jsonb -> 'offers', '17: teklifler gün içinde sabit (yeniden üretilmedi)');
select pg_temp.ok(not exists (
  select 1 from game.shop_offers o join game.item_bases b on b.id = o.base_id
   where o.owner_id = :'c1' and ((b.armor_weight > 'agir') or (b.damage_stat is not null and b.damage_stat not in ('str','con')))), '17: teklifler sınıfa uygun');
reset role;
select pg_temp.ok(not exists (select 1 from game.shop_offers o join game.item_bases b on b.id = o.base_id
                               where o.owner_id = :'c1' and o.price <> greatest(1, round(b.price * (game._cfg('shop_price_mult') ->> o.rarity::text)::numeric))), '17: fiyatlar çarpanla tutarlı');
select pg_temp.ok(not has_table_privilege('authenticated', 'game.shop_offers', 'insert') and not has_table_privilege('authenticated', 'game.shop_offers', 'update'), '17: istemci teklif tablosunu yazamaz');

-- 2 · Satın alma ----------------------------------------------------------------
select id as of_item, price as of_price from game.shop_offers where owner_id = :'c1' and kind = 'item' order by price limit 1 \gset
select id as of_exp from game.shop_offers where owner_id = :'c1' and kind = 'item' order by price desc limit 1 \gset
select count(*) as bag0 from game.items where owner_id = :'c1' and not equipped \gset
set role authenticated;
select game.shop_buy(:'of_item') as b1 \gset
select pg_temp.ok((:'b1'::jsonb ->> 'gold')::bigint = 1000 - :of_price, '17: altın düştü');
select pg_temp.ok((select count(*) from game.items where not equipped) = :bag0 + 1, '17: eşya çantaya düştü');
select pg_temp.ok((select bound_at is null and not equipped and source = 'dukkan' from game.items where id = (:'b1'::jsonb ->> 'item_id')::uuid), '17: yeni eşya bağlanmamış (Bind on Equip)');
select pg_temp.ok((select i.slot = b.slot from game.items i join game.item_bases b on b.id = i.base_id where i.id = (:'b1'::jsonb ->> 'item_id')::uuid), '17: slot tabandan geldi');
select pg_temp.expect(format($$select game.shop_buy(%L)$$, :'of_item'), 'IG_SHOP');
reset role;
-- yetersiz altın
update game.characters set gold = 0 where id = :'c1';
set role authenticated;
select pg_temp.expect(format($$select game.shop_buy(%L)$$, :'of_exp'), 'IG_GOLD');
reset role;
select pg_temp.ok((select gold from game.characters where id = :'c1') = 0, '17: yetersiz altında bakiye değişmedi');
select pg_temp.ok(not (select sold from game.shop_offers where id = :'of_exp'), '17: başarısız alımda teklif satılmış işaretlenmedi');
update game.characters set gold = 1000 where id = :'c1';

-- 3 · İksir ----------------------------------------------------------------------
select id as of_pot from game.shop_offers where owner_id = :'c1' and def_id = 'iksir_can_kucuk' \gset
set role authenticated;
select coalesce(sum(qty), 0)::int as q0 from game.stacks where def_id = 'iksir_can_kucuk' \gset
select game.shop_buy(:'of_pot', 3) as b2 \gset
select pg_temp.ok((:'b2'::jsonb ->> 'price')::bigint = 36 and (select qty from game.stacks where def_id = 'iksir_can_kucuk') = :q0 + 3, '17: iksir 3 adet 36 altın');
select game.shop_buy(:'of_pot', 2) \g /dev/null
select pg_temp.ok((select qty from game.stacks where def_id = 'iksir_can_kucuk') = :q0 + 5, '17: iksir aynı teklifi tekrar alınabilir, yığın birikir');
select pg_temp.expect(format($$select game.shop_buy(%L, 0)$$, :'of_pot'), 'IG_SHOP');
select pg_temp.expect(format($$select game.shop_buy(%L, 21)$$, :'of_pot'), 'IG_SHOP');
reset role;

-- 4 · Başka oyuncunun teklifi ------------------------------------------------------
select pg_temp.login(:'u2');
set role authenticated;
select game.character_create('Saatci', 'buyucu', '{"str":8,"dex":14,"con":13,"int":15,"wis":10,"cha":12}') \g /dev/null
select pg_temp.expect(format($$select game.shop_buy(%L)$$, :'of_exp'), 'IG_SHOP');
select game.shop_offers() \g /dev/null
select pg_temp.ok((select count(*) from game.shop_offers where owner_id <> (select game.my_char_id())) = 0, '17: RLS: yalnızca kendi teklifleri');
select pg_temp.ok(not exists (select 1 from game.shop_offers o join game.item_bases b on b.id = o.base_id where b.armor_weight > 'hafif' or b.is_shield), '17: Büyücü ağır zırh/kalkan görmez');
reset role;

-- 5 · Kuşanma: çift elli, bağlanma, çıkarma -----------------------------------------------
select pg_temp.login(:'u1');
select game._roll_item(:'c1', 'savas_baltasi', 'siradan', 1, 'test') as it_axe \gset
select game._roll_item(:'c1', 'tahta_kalkan', 'siradan', 1, 'test') as it_sh \gset
update game.characters set level = 10, str = 16 where id = :'c1';
set role authenticated;
select game.equip(:'it_sh') \g /dev/null
select pg_temp.ok((select equipped and bound_at is not null from game.items where id = :'it_sh'), '5: kuşanınca bağlandı');
select game.equip(:'it_axe') \g /dev/null
select pg_temp.ok((select not equipped from game.items where id = :'it_sh'), '5: çift elli silah Yan El''i boşalttı');
select pg_temp.expect(format($$select game.equip(%L)$$, :'it_sh'), 'IG_TWO_HANDED');
select game.unequip('ana_silah') \g /dev/null
select game.equip(:'it_sh') \g /dev/null
select pg_temp.ok((select equipped from game.items where id = :'it_sh'), '5: çift elli çıkınca Yan El kuşanılabilir');

-- 6 · Geri satma ----------------------------------------------------------------------
select pg_temp.expect(format($$select game.shop_sell(%L)$$, :'it_sh'), 'IG_ITEM');
select game.unequip('yan_el') \g /dev/null
select gold as g_before from game.characters where id = :'c1' \gset
select game.shop_sell(:'it_sh') as s1 \gset
select pg_temp.ok((:'s1'::jsonb ->> 'price')::bigint = floor(25 * 0.30), '6: geri satış fiyatı taban × %30');
select pg_temp.ok(not exists (select 1 from game.items where id = :'it_sh'), '6: satılan eşya silindi');
select pg_temp.ok((select gold from game.characters where id = :'c1') = :g_before + (:'s1'::jsonb ->> 'price')::bigint, '6: altın eklendi');
select pg_temp.expect(format($$select game.shop_sell(%L)$$, :'it_sh'), 'IG_ITEM');
reset role;
select pg_temp.ok(not exists (
  select 1 from game.shop_offers o join game.item_bases b on b.id = o.base_id
   where o.kind = 'item' and floor(b.price * (game._cfg('shop_sell_mult') ->> o.rarity::text)::numeric * game._cfg_num('shop_sell_pct')) >= o.price),
  '6: satış fiyatı alış fiyatından düşük (para basma yok)');
select game._roll_item(:'c1', 'demir_kilic', 'siradan', 1, 'test') as it_l \gset
update game.items set listed = true where id = :'it_l';
set role authenticated;
select pg_temp.expect(format($$select game.shop_sell(%L)$$, :'it_l'), 'IG_LISTED');
reset role;
update game.items set listed = false where id = :'it_l';

-- 7 · Çanta dolu --------------------------------------------------------------------------
select id as of_bag from game.shop_offers where owner_id = :'c1' and kind = 'item' and not sold limit 1 \gset
update game.config set value = to_jsonb((select count(*)::int from game.items where owner_id = :'c1' and not equipped)) where key = 'bag_size';
set role authenticated;
select pg_temp.expect(format($$select game.shop_buy(%L)$$, :'of_bag'), 'IG_BAG');
reset role;
update game.config set value = '40' where key = 'bag_size';

-- 8 · Gün değişince eski teklif geçersiz, yenileri üretilir ----------------------------------
update game.shop_offers set day = day - 1 where owner_id = :'c1';
set role authenticated;
select pg_temp.expect(format($$select game.shop_buy(%L)$$, :'of_bag'), 'IG_SHOP');
select game.shop_offers() \g /dev/null
reset role;
select pg_temp.ok((select count(*) from game.shop_offers where owner_id = :'c1' and day = game._shop_day()) >= 8
              and not exists (select 1 from game.shop_offers where owner_id = :'c1' and day < game._shop_day()), '8: gün dönünce yeni teklifler, eskiler silindi');
set role authenticated;
select pg_temp.expect($$select game._shop_generate(null, now()::date)$$, 'permission denied');
reset role;

select 'DUKKAN TESTI TAMAM' as sonuc;
