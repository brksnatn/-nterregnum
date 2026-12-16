-- Interregnum 17 · Demirci & Saatçi Çarşısı: NPC dükkânı (günlük yenilenen teklifler, satın alma, geri satma).
--
-- DURUM: 2026-12-16 kullanıcı onayıyla canlıya uygulandı (Frankfurt, sürüm 20261216143605); işlevler, yetkiler ve RLS doğrulandı.
-- Yalnızca game şemasına dokunur (public/forum tabloları ve malikane-media kovası değil).
--
-- Kurallar (hepsi sunucuda; istemci yalnızca teklif kimliği ve adet gönderir):
--   * Her oyuncunun her gün (Europe/Istanbul) kendine özel teklif listesi vardır; ilk çağrıda üretilir
--     ve sabitlenir: fiyatı, nadirliği ve affix'leri istemci değil sunucu belirler. En fazla Nadir kademe.
--   * Satın alma: teklif satırı kilitlenir, altın düşer (game._gold), eşya çantaya düşer, teklif satılır.
--     Eşya bağlanmamış gelir; kuşanınca bağlanır (game.equip, migrasyon 05). Çanta doluysa alınamaz.
--   * Geri satma: yalnızca kuşanılmamış, ilanda olmayan eşya. Fiyat < alış fiyatı (shop_sell_pct), böylece
--     al-sat ile altın üretilemez.
--   * Kuşanma / çıkarma / çift elli kuralı game.equip ve game.unequip'te zaten vardır (migrasyon 05).

insert into game.config (key, value, note) values
  ('shop_offer_slots',    '{"ana_silah":2,"yan_el":1,"baslik":1,"govde":1,"eldiven":1,"cizme":1,"pelerin":1,"yuzuk":1,"tilsim":1,"iksir_kemeri":1}',
                          'NPC dükkânı: günlük teklif sayısı (slot başına)'),
  ('shop_rarity_weights', '{"siradan":70,"islenmis":25,"nadir":5}', 'NPC dükkânı nadirlik ağırlıkları (en fazla Nadir)'),
  ('shop_price_mult',     '{"siradan":1,"islenmis":2,"nadir":4}',   'NPC dükkânı: nadirliğe göre taban fiyat çarpanı'),
  ('shop_sell_mult',      '{"siradan":1,"islenmis":2,"nadir":4,"kadim":8,"yadigar":16}', 'NPC geri satım: nadirlik çarpanı'),
  ('shop_sell_pct',       '0.30', 'NPC geri satım oranı (alış fiyatına göre; 1''den küçük olmalı)'),
  ('shop_potions',        '{"iksir_can_kucuk":12,"iksir_can_buyuk":45,"iksir_keskin_goz":40,"iksir_demir_deri":40,"iksir_panzehir":30}',
                          'NPC dükkânı: savaş iksirleri ve birim fiyatları'),
  ('shop_potion_max_buy', '20', 'Tek seferde alınabilecek en çok iksir adedi')
on conflict (key) do nothing;

create table game.shop_offers (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references game.characters(id) on delete cascade,
  day        date not null,
  pos        smallint not null,
  kind       text not null,
  base_id    text references game.item_bases(id),
  def_id     text references game.stack_defs(id),
  rarity     game.rarity not null,
  item_level smallint,
  affixes    jsonb not null default '[]'::jsonb,
  price      bigint not null,
  sold       boolean not null default false,
  created_at timestamptz not null default now(),
  constraint shop_offers_kind_chk  check (kind in ('item', 'potion')),
  constraint shop_offers_shape_chk check ((kind = 'item') = (base_id is not null) and (kind = 'potion') = (def_id is not null)),
  constraint shop_offers_price_chk check (price between 1 and 1000000000),
  constraint shop_offers_rarity_chk check (rarity in ('siradan', 'islenmis', 'nadir')),
  unique (owner_id, day, pos)
);
alter table game.shop_offers enable row level security;
create policy shop_offers_own on game.shop_offers for select to authenticated
  using (owner_id = (select game.my_char_id()));
grant select on game.shop_offers to authenticated;
-- FK ve temizlik sorguları owner_id + day üzerinden gider (unique indeksi kapsar); def_id/base_id için indeks gerekmez (katalog).

create function game._shop_day() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Europe/Istanbul')::date
$$;

-- Bugünün tekliflerini (yoksa) üretir. Çağıran karakter satırını kilitlemiş olmalıdır.
create function game._shop_generate(p_char game.characters, p_day date) returns void
language plpgsql volatile set search_path = '' as $$
declare
  v_cl game.classes; v_slot text; v_n integer; v_b record; v_rar game.rarity; v_ra game.rarities;
  v_pos smallint := 0; v_mult numeric; v_def record;
begin
  delete from game.shop_offers where owner_id = p_char.id and day < p_day;
  select * into v_cl from game.classes where id = p_char.class_id;

  for v_slot, v_n in select s.key, s.value::integer from jsonb_each_text(game._cfg('shop_offer_slots')) s order by s.key loop
    for v_b in
      select b.* from game.item_bases b
       where b.slot = v_slot::game.equip_slot and b.price > 0 and b.min_level <= p_char.level + 2
         and (b.damage_stat is null or b.damage_stat in (v_cl.primary_stat, v_cl.secondary_stat))
         and (b.armor_weight is null or b.armor_weight <= v_cl.armor_max)
         and (not b.is_shield or v_cl.armor_max <> 'hafif')
       order by game._rand()
       limit v_n
    loop
      v_rar := game._pick_rarity(game._cfg('shop_rarity_weights'));
      select * into v_ra from game.rarities where id = v_rar;
      if not v_ra.shop_allowed then v_rar := 'siradan'; select * into v_ra from game.rarities where id = v_rar; end if;
      v_mult := coalesce((game._cfg('shop_price_mult') ->> v_rar::text)::numeric, 1);
      v_pos := v_pos + 1;
      insert into game.shop_offers (owner_id, day, pos, kind, base_id, rarity, item_level, affixes, price)
      values (p_char.id, p_day, v_pos, 'item', v_b.id, v_rar, v_b.min_level,
              game._roll_affixes(v_b.slot, v_rar, game._rand_int(v_ra.affix_min, v_ra.affix_max)),
              greatest(1, round(v_b.price * v_mult)));
    end loop;
  end loop;

  v_pos := 100;
  for v_def in
    select d.id, d.rarity, (p.value)::bigint as price
      from jsonb_each_text(game._cfg('shop_potions')) p
      join game.stack_defs d on d.id = p.key and d.kind = 'iksir'
      join game.rarities r on r.id = d.rarity and r.shop_allowed
     order by d.id
  loop
    v_pos := v_pos + 1;
    insert into game.shop_offers (owner_id, day, pos, kind, def_id, rarity, price)
    values (p_char.id, p_day, v_pos, 'potion', v_def.id, v_def.rarity, greatest(1, v_def.price));
  end loop;
end $$;

-- Bugünün teklifleri (ilk çağrıda üretilir).
create function game.shop_offers() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_day date := game._shop_day();
begin
  v_me := game._me();
  if not exists (select 1 from game.shop_offers o where o.owner_id = v_me.id and o.day = v_day) then
    perform game._shop_generate(v_me, v_day);
  end if;
  return jsonb_build_object(
    'day', v_day,
    'refresh_at', (v_day + 1)::timestamp at time zone 'Europe/Istanbul',
    'gold', v_me.gold,
    'bag_used', game._bag_used(v_me.id),
    'bag_size', game._cfg_int('bag_size'),
    'sell_pct', game._cfg_num('shop_sell_pct'),
    'sell_mult', game._cfg('shop_sell_mult'),
    'potion_max_buy', game._cfg_int('shop_potion_max_buy'),
    'offers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'kind', o.kind, 'base_id', o.base_id, 'def_id', o.def_id, 'rarity', o.rarity,
               'item_level', o.item_level, 'affixes', o.affixes, 'price', o.price, 'sold', o.sold) order by o.pos)
        from game.shop_offers o where o.owner_id = v_me.id and o.day = v_day), '[]'::jsonb));
end $$;

-- Satın alma. Eşya: tek adet, çantaya düşer (bağlanmamış). İksir: p_qty adet, yığına eklenir.
create function game.shop_buy(p_offer uuid, p_qty integer default 1) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_o game.shop_offers; v_item uuid; v_total bigint; v_qty integer; v_gold bigint;
begin
  v_me := game._me();
  select * into v_o from game.shop_offers where id = p_offer and owner_id = v_me.id for update;
  if not found then
    raise exception 'IG_SHOP: Teklif bulunamadı.' using errcode = 'P0001';
  end if;
  if v_o.day <> game._shop_day() then
    raise exception 'IG_SHOP: Bu teklifin süresi doldu; dükkânı yenile.' using errcode = 'P0001';
  end if;

  if v_o.kind = 'item' then
    if v_o.sold then
      raise exception 'IG_SHOP: Bu eşya zaten satın alındı.' using errcode = 'P0001';
    end if;
    if game._bag_used(v_me.id) >= game._cfg_int('bag_size') then
      raise exception 'IG_BAG: Çantan dolu.' using errcode = 'P0001';
    end if;
    v_gold := game._gold(v_me.id, -v_o.price, 'dukkan_alim', v_o.id);
    insert into game.items (owner_id, base_id, slot, rarity, item_level, affixes, source)
    select v_me.id, b.id, b.slot, v_o.rarity, v_o.item_level, v_o.affixes, 'dukkan'
      from game.item_bases b where b.id = v_o.base_id
    returning id into v_item;
    update game.shop_offers set sold = true where id = v_o.id;
    return jsonb_build_object('item_id', v_item, 'gold', v_gold, 'price', v_o.price);
  end if;

  v_qty := coalesce(p_qty, 1);
  if v_qty < 1 or v_qty > game._cfg_int('shop_potion_max_buy') then
    raise exception 'IG_SHOP: Geçersiz adet.' using errcode = 'P0001';
  end if;
  if coalesce((select s.qty from game.stacks s where s.owner_id = v_me.id and s.def_id = v_o.def_id), 0) + v_qty
       > (select d.max_stack from game.stack_defs d where d.id = v_o.def_id) then
    raise exception 'IG_STACK: Bu iksirden bu kadar taşıyamazsın.' using errcode = 'P0001';
  end if;
  v_total := v_o.price * v_qty;
  v_gold := game._gold(v_me.id, -v_total, 'dukkan_alim', v_o.id);
  perform game._stack_add(v_me.id, v_o.def_id, v_qty);
  return jsonb_build_object('def_id', v_o.def_id, 'qty', v_qty, 'gold', v_gold, 'price', v_total);
end $$;

-- Geri satma: kuşanılmamış, ilanda olmayan eşya NPC'ye satılır ve silinir.
create function game.shop_sell(p_item uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_it record; v_price bigint; v_gold bigint;
begin
  v_me := game._me();
  select i.id, i.equipped, i.listed, i.rarity, b.price into v_it
    from game.items i join game.item_bases b on b.id = i.base_id
   where i.id = p_item and i.owner_id = v_me.id
     for update of i;
  if not found then
    raise exception 'IG_ITEM: Eşya bulunamadı.' using errcode = 'P0001';
  end if;
  if v_it.equipped then
    raise exception 'IG_ITEM: Kuşanılı eşya satılamaz; önce çıkar.' using errcode = 'P0001';
  end if;
  if v_it.listed then
    raise exception 'IG_LISTED: Kara Borsa''daki eşya satılamaz.' using errcode = 'P0001';
  end if;
  v_price := floor(v_it.price * coalesce((game._cfg('shop_sell_mult') ->> v_it.rarity::text)::numeric, 1)
                   * game._cfg_num('shop_sell_pct'));
  if v_price < 1 then
    raise exception 'IG_SHOP: Çarşı bu eşyaya para vermiyor.' using errcode = 'P0001';
  end if;
  delete from game.items where id = v_it.id;
  v_gold := game._gold(v_me.id, v_price, 'dukkan_satis', v_it.id);
  return jsonb_build_object('sold', p_item, 'price', v_price, 'gold', v_gold);
end $$;

revoke execute on all functions in schema game from public;
grant execute on function
  game.shop_offers(),
  game.shop_buy(uuid, integer),
  game.shop_sell(uuid)
to authenticated;
