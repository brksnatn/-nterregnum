-- Interregnum 21 · Kara Borsa (Oyuncu Müzayede Evi): zanaat materyali/rün ilanları, okuma/filtre RPC'si,
-- "İlanlarım & Tekliflerim" RPC'si ve çanta kontrolü.
--
-- DURUM: 2026-12-16 kullanıcı onayıyla canlıya uygulandı (Frankfurt, sürüm 20261216185404); işlevler, yetkiler ve kısıt doğrulandı.
-- Yalnızca game şemasına dokunur (public/forum tabloları ve malikane-media kovası değil). Hiçbir tablo silinmez.
--
-- Zaten var olanlar (migrasyon 07): game.auctions / auction_bids, eşya ilanı (market_list: yalnızca çantadaki,
-- hiç kuşanılmamış eşya; ilanda items.listed kilidi), teklif emaneti ve anında iade (market_bid), Hemen Al
-- (market_buyout), iptal (teklifsiz), %9 satış vergisi (market_tax, yakılır), son dakika uzatması ve süre sonu
-- çözümleme (market_settle_due, kilit sırası: ilan → karakterler id sırasıyla).
-- Bu migrasyon şunları ekler:
--   * Materyal/rün ilanı: game.auctions'a stack_def/stack_qty; market_list_stack (miktar emanete alınır; satışta
--     alıcıya, süresi dolunca/iptalde satıcıya geri verilir). _auction_close ve market_cancel yığınları da kapsar.
--   * market_browse(): arama + tür/slot/nadirlik/seviye/fiyat filtreleri + sıralama + sayfalama; süresi dolanları
--     kapatır; ekranın ihtiyacı olan kuralları (vergi, süreler, sınır) döndürür.
--   * market_mine(): kendi ilanlarım (aktif + son 7 gün) ve tekliflerim (önde/geride/kazandı/kaybetti).
--   * market_bid / market_buyout: eşya alırken çanta doluluk kontrolü (IG_BAG).

-- ---------------------------------------------------------------------------
-- Şema: ilan artık eşya YA DA yığın olabilir
-- ---------------------------------------------------------------------------
alter table game.auctions alter column base_id drop not null;
alter table game.auctions alter column slot drop not null;
alter table game.auctions alter column item_level drop not null;
alter table game.auctions add column stack_def text references game.stack_defs(id);
alter table game.auctions add column stack_qty integer;
alter table game.auctions add constraint auctions_kind_chk
  check ((stack_def is null and stack_qty is null)
         or (stack_def is not null and stack_qty between 1 and 100000 and item_id is null));
create index auctions_stack_def_idx on game.auctions (stack_def) where stack_def is not null;

-- ---------------------------------------------------------------------------
-- İlanı kapatır (ilan satırı çağıran tarafından kilitlenmiş olmalı): eşya ve yığın
-- ---------------------------------------------------------------------------
create or replace function game._auction_close(p_auction uuid, p_buyer uuid, p_price bigint) returns void
language plpgsql set search_path = '' as $$
declare v_a game.auctions; v_tax bigint;
begin
  select * into v_a from game.auctions where id = p_auction;
  if p_buyer is null then
    if v_a.stack_def is not null then
      if v_a.seller_id is not null then
        perform game._stack_add(v_a.seller_id, v_a.stack_def, v_a.stack_qty);
      end if;
    else
      update game.items set listed = false where id = v_a.item_id;
    end if;
    update game.auctions set status = 'suresi_doldu', settled_at = now(),
                             current_bid = null, bidder_id = null
     where id = p_auction;
    return;
  end if;
  v_tax := floor(p_price * v_a.tax_rate);
  if v_a.seller_id is not null then
    perform game._gold(v_a.seller_id, p_price, 'market_satis', v_a.id);
    if v_tax > 0 then
      perform game._gold(v_a.seller_id, -v_tax, 'market_vergi', v_a.id);
    end if;
  end if;
  if v_a.stack_def is not null then
    perform game._stack_add(p_buyer, v_a.stack_def, v_a.stack_qty);
  else
    update game.items set owner_id = p_buyer, listed = false, equipped = false where id = v_a.item_id;
  end if;
  update game.auctions
     set status = 'satildi', settled_at = now(), sold_price = p_price,
         bidder_id = p_buyer, current_bid = p_price
   where id = p_auction;
end $$;

-- Satın alan eşya alacaksa çantada yer olmalı (yığınlar çanta sınırına girmez).
create function game._market_bag_guard(p_char uuid, p_auction game.auctions) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_auction.stack_def is null and game._bag_used(p_char) >= game._cfg_int('bag_size') then
    raise exception 'IG_BAG: Çantan dolu; eşya almak için yer aç.' using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- İstemci RPC'leri
-- ---------------------------------------------------------------------------
-- Materyal / rün ilanı. Miktar ilan süresince envanterden düşer (emanet).
create function game.market_list_stack(p_def text, p_qty integer, p_start bigint, p_buyout bigint, p_hours integer)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_d game.stack_defs; v_id uuid;
begin
  v_me := game._me();
  if p_hours is null or not (game._cfg('market_durations') @> to_jsonb(p_hours)) then
    raise exception 'IG_MARKET: Geçersiz ilan süresi.' using errcode = 'P0001';
  end if;
  if p_start is null or p_start < 1 or (p_buyout is not null and p_buyout < p_start) then
    raise exception 'IG_MARKET: Geçersiz fiyat.' using errcode = 'P0001';
  end if;
  if p_start > 1000000000 or coalesce(p_buyout, 0) > 1000000000 then
    raise exception 'IG_MARKET: Geçersiz fiyat.' using errcode = 'P0001';
  end if;
  if p_qty is null or p_qty < 1 or p_qty > 10000 then
    raise exception 'IG_MARKET: Geçersiz miktar.' using errcode = 'P0001';
  end if;
  select * into v_d from game.stack_defs where id = p_def and kind in ('materyal', 'run');
  if not found then
    raise exception 'IG_ITEM: Yalnızca zanaat materyali ve rün/mühür satılabilir.' using errcode = 'P0001';
  end if;
  if (select count(*) from game.auctions where seller_id = v_me.id and status = 'acik')
     >= game._cfg_int('market_max_listings') then
    raise exception 'IG_MARKET: Açık ilan sınırına ulaştın.' using errcode = 'P0001';
  end if;
  perform game._stack_take(v_me.id, v_d.id, p_qty);
  insert into game.auctions (seller_id, item_id, item_snapshot, base_id, slot, rarity, item_level,
                             stack_def, stack_qty, start_price, buyout_price, tax_rate, ends_at)
  values (v_me.id, null,
          jsonb_build_object('kind', 'stack', 'def_id', v_d.id, 'name', v_d.name, 'qty', p_qty,
                             'rarity', v_d.rarity, 'stack_kind', v_d.kind, 'icon_path', v_d.icon_path),
          null, null, v_d.rarity, null, v_d.id, p_qty,
          p_start, p_buyout, game._cfg_num('market_tax'), now() + make_interval(hours => p_hours))
  returning id into v_id;
  return jsonb_build_object('auction_id', v_id);
end $$;

-- İptal (teklif almamış ilan): eşya kilidi açılır / yığın satıcıya döner.
create or replace function game.market_cancel(p_auction uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_a game.auctions;
begin
  v_me := game._me(false);
  select * into v_a from game.auctions where id = p_auction for update;
  if not found or v_a.seller_id is distinct from v_me.id or v_a.status <> 'acik' then
    raise exception 'IG_AUCTION: İptal edilebilecek ilan bulunamadı.' using errcode = 'P0001';
  end if;
  if v_a.bidder_id is not null then
    raise exception 'IG_AUCTION: Teklif almış ilan iptal edilemez.' using errcode = 'P0001';
  end if;
  if v_a.stack_def is not null then
    perform game._stack_add(v_me.id, v_a.stack_def, v_a.stack_qty);
  else
    update game.items set listed = false where id = v_a.item_id;
  end if;
  update game.auctions set status = 'iptal', settled_at = now() where id = v_a.id;
  return jsonb_build_object('auction_id', v_a.id, 'cancelled', true);
end $$;

-- Teklif: migrasyon 07 gövdesi + çanta kontrolü
create or replace function game.market_bid(p_auction uuid, p_amount bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_a game.auctions; v_min bigint;
begin
  v_me := game._me(false);
  select * into v_a from game.auctions where id = p_auction for update;
  if not found or v_a.status <> 'acik' or v_a.ends_at <= now() then
    raise exception 'IG_AUCTION: İlan açık değil.' using errcode = 'P0001';
  end if;
  if v_a.seller_id = v_me.id then
    raise exception 'IG_AUCTION: Kendi ilanına teklif veremezsin.' using errcode = 'P0001';
  end if;
  if v_a.buyout_price is not null and p_amount >= v_a.buyout_price then
    return game.market_buyout(p_auction);
  end if;
  v_min := case when v_a.current_bid is null then v_a.start_price
                else greatest(v_a.current_bid + 1,
                              ceil(v_a.current_bid * (1 + game._cfg_num('market_min_increment')))::bigint) end;
  if p_amount is null or p_amount < v_min then
    raise exception 'IG_BID: En az % altın teklif vermelisin.', v_min using errcode = 'P0001';
  end if;
  perform game._market_bag_guard(v_me.id, v_a);

  perform 1 from game.characters where id in (v_me.id, v_a.bidder_id) order by id for update;
  if v_a.bidder_id is not null then
    perform game._gold(v_a.bidder_id, v_a.current_bid, 'market_teklif_iade', v_a.id);
  end if;
  perform game._gold(v_me.id, -p_amount, 'market_teklif', v_a.id);

  insert into game.auction_bids (auction_id, bidder_id, amount) values (v_a.id, v_me.id, p_amount);
  update game.auctions
     set current_bid = p_amount, bidder_id = v_me.id,
         ends_at = greatest(ends_at, now() + make_interval(secs => game._cfg_int('market_antisnipe_seconds')))
   where id = v_a.id;
  return jsonb_build_object('auction_id', v_a.id, 'current_bid', p_amount);
end $$;

-- Hemen Al: migrasyon 07 gövdesi + çanta kontrolü
create or replace function game.market_buyout(p_auction uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_a game.auctions;
begin
  v_me := game._me(false);
  select * into v_a from game.auctions where id = p_auction for update;
  if not found or v_a.status <> 'acik' or v_a.ends_at <= now() then
    raise exception 'IG_AUCTION: İlan açık değil.' using errcode = 'P0001';
  end if;
  if v_a.buyout_price is null then
    raise exception 'IG_AUCTION: Bu ilanda Hemen Al yok.' using errcode = 'P0001';
  end if;
  if v_a.seller_id = v_me.id then
    raise exception 'IG_AUCTION: Kendi ilanını alamazsın.' using errcode = 'P0001';
  end if;
  perform game._market_bag_guard(v_me.id, v_a);

  perform 1 from game.characters where id in (v_me.id, v_a.bidder_id, v_a.seller_id) order by id for update;
  if v_a.bidder_id is not null then
    perform game._gold(v_a.bidder_id, v_a.current_bid, 'market_teklif_iade', v_a.id);
  end if;
  perform game._gold(v_me.id, -v_a.buyout_price, 'market_alim', v_a.id);
  insert into game.auction_bids (auction_id, bidder_id, amount) values (v_a.id, v_me.id, v_a.buyout_price);
  perform game._auction_close(v_a.id, v_me.id, v_a.buyout_price);
  return jsonb_build_object('auction_id', v_a.id, 'bought', true, 'price', v_a.buyout_price,
                            'item_id', v_a.item_id);
end $$;

-- Aktif ilanlar: arama + filtre + sıralama. p_kind: 'item' | 'stack'. p_sort: bitis | fiyat | fiyat_azalan | yeni | seviye.
create function game.market_browse(p_query text default null, p_kind text default null,
                                   p_slot game.equip_slot default null, p_rarity game.rarity default null,
                                   p_min_level integer default null, p_max_level integer default null,
                                   p_max_price bigint default null, p_sort text default 'bitis',
                                   p_limit integer default 24, p_offset integer default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me    game.characters;
  v_inc   numeric := game._cfg_num('market_min_increment');
  v_q     text := nullif(btrim(coalesce(p_query, '')), '');
  v_total integer;
  v_rows  jsonb;
begin
  v_me := game._me(false);
  perform game.market_settle_due(null);
  if v_q is not null then
    v_q := '%' || replace(replace(replace(left(v_q, 40), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;


  select count(*) into v_total
    from game.auctions a
   where a.status = 'acik' and a.ends_at > now()
     and (p_kind is null or (p_kind = 'stack') = (a.stack_def is not null))
     and (v_q is null or a.item_snapshot ->> 'name' ilike v_q)
     and (p_slot is null or a.slot = p_slot)
     and (p_rarity is null or a.rarity = p_rarity)
     and (p_min_level is null or a.item_level >= p_min_level)
     and (p_max_level is null or a.item_level <= p_max_level)
     and (p_max_price is null or coalesce(a.current_bid, a.start_price) <= p_max_price);

  select coalesce(jsonb_agg(x.j order by x.rn), '[]'::jsonb) into v_rows
    from (select row_number() over (order by
                   case when p_sort = 'fiyat' then coalesce(a.current_bid, a.start_price) end asc,
                   case when p_sort = 'fiyat_azalan' then coalesce(a.current_bid, a.start_price) end desc,
                   case when p_sort = 'yeni' then a.created_at end desc,
                   case when p_sort = 'seviye' then a.item_level end desc nulls last,
                   a.ends_at asc, a.id) as rn,
                 jsonb_build_object(
                   'id', a.id, 'kind', case when a.stack_def is not null then 'stack' else 'item' end,
                   'item', a.item_snapshot, 'slot', a.slot, 'rarity', a.rarity, 'item_level', a.item_level,
                   'start_price', a.start_price, 'buyout_price', a.buyout_price, 'current_bid', a.current_bid,
                   'min_bid', case when a.current_bid is null then a.start_price
                                   else greatest(a.current_bid + 1, ceil(a.current_bid * (1 + v_inc))::bigint) end,
                   'ends_at', a.ends_at, 'seller', s.name,
                   'mine', a.seller_id = v_me.id, 'leading', a.bidder_id = v_me.id,
                   'bid_count', (select count(*) from game.auction_bids b where b.auction_id = a.id)) as j
            from game.auctions a
            left join game.characters s on s.id = a.seller_id
           where a.status = 'acik' and a.ends_at > now()
             and (p_kind is null or (p_kind = 'stack') = (a.stack_def is not null))
             and (v_q is null or a.item_snapshot ->> 'name' ilike v_q)
             and (p_slot is null or a.slot = p_slot)
             and (p_rarity is null or a.rarity = p_rarity)
             and (p_min_level is null or a.item_level >= p_min_level)
             and (p_max_level is null or a.item_level <= p_max_level)
             and (p_max_price is null or coalesce(a.current_bid, a.start_price) <= p_max_price)
           order by rn
           limit greatest(1, least(coalesce(p_limit, 24), 100))
           offset greatest(coalesce(p_offset, 0), 0)) x;

  return jsonb_build_object(
    'total', v_total, 'rows', v_rows,
    'rules', jsonb_build_object(
      'tax_rate', game._cfg_num('market_tax'), 'durations', game._cfg('market_durations'),
      'max_listings', game._cfg_int('market_max_listings'), 'min_increment', v_inc,
      'antisnipe_seconds', game._cfg_int('market_antisnipe_seconds')),
    'gold', v_me.gold);
end $$;

-- İlanlarım (aktif + son 7 gün) ve tekliflerim.
create function game.market_mine() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_l jsonb; v_b jsonb;
begin
  v_me := game._me(false);
  perform game.market_settle_due(null);
  select coalesce(jsonb_agg(x.j order by x.created_at desc), '[]'::jsonb) into v_l
    from (select a.created_at,
                 jsonb_build_object(
                   'id', a.id, 'kind', case when a.stack_def is not null then 'stack' else 'item' end,
                   'item', a.item_snapshot, 'status', a.status, 'start_price', a.start_price,
                   'buyout_price', a.buyout_price, 'current_bid', a.current_bid, 'sold_price', a.sold_price,
                   'tax_rate', a.tax_rate,
                   'net', case when a.sold_price is not null then a.sold_price - floor(a.sold_price * a.tax_rate)::bigint end,
                   'ends_at', a.ends_at, 'settled_at', a.settled_at,
                   'can_cancel', a.status = 'acik' and a.bidder_id is null,
                   'bid_count', (select count(*) from game.auction_bids b where b.auction_id = a.id)) as j
            from game.auctions a
           where a.seller_id = v_me.id
             and (a.status = 'acik' or a.settled_at > now() - interval '7 days')
           order by a.created_at desc
           limit 50) x;
  select coalesce(jsonb_agg(x.j order by x.last_bid desc), '[]'::jsonb) into v_b
    from (select m.last_bid,
                 jsonb_build_object(
                   'auction_id', a.id, 'kind', case when a.stack_def is not null then 'stack' else 'item' end,
                   'item', a.item_snapshot, 'status', a.status, 'my_best', m.best, 'current_bid', a.current_bid,
                   'buyout_price', a.buyout_price, 'ends_at', a.ends_at,
                   'outcome', case when a.status = 'acik' then (case when a.bidder_id = v_me.id then 'onde' else 'geride' end)
                                   when a.status = 'satildi' then (case when a.bidder_id = v_me.id then 'kazandin' else 'kaybettin' end)
                                   else 'bitti' end) as j
            from (select b.auction_id, max(b.amount) as best, max(b.id) as last_bid
                    from game.auction_bids b where b.bidder_id = v_me.id group by b.auction_id) m
            join game.auctions a on a.id = m.auction_id
           where a.status = 'acik' or a.settled_at > now() - interval '7 days'
           order by m.last_bid desc
           limit 50) x;
  return jsonb_build_object('listings', v_l, 'bids', v_b, 'gold', v_me.gold,
                            'max_listings', game._cfg_int('market_max_listings'));
end $$;

-- ---------------------------------------------------------------------------
-- Yetkiler
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema game from public;
grant execute on function
  game.market_list_stack(text, integer, bigint, bigint, integer),
  game.market_browse(text, text, game.equip_slot, game.rarity, integer, integer, bigint, text, integer, integer),
  game.market_mine()
to authenticated;
