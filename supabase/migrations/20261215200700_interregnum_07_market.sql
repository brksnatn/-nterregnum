-- Interregnum 07 · Kara Borsa: oyuncular arası müzayede (açık artırma + Hemen Al).
--
-- Kurallar:
--   * Yalnızca bağlanmamış (hiç kuşanılmamış) eşyalar satılabilir (Bind on Equip).
--   * Teklif altını teklif anında hesaptan düşer (emanet); teklif geçilince iade edilir.
--     Böylece aynı altınla iki ilana teklif verilemez.
--   * Satışta satıcıdan %8–10 vergi (game.config market_tax) kesilir ve yakılır.
--   * Son dakikada gelen teklif süreyi uzatır (market_antisnipe_seconds).
--   * Kilit sırası: önce ilan satırı (FOR UPDATE), sonra karakterler (id sırasıyla).
--   * Süresi dolan ilanlar market_settle_due ile kapanır (pg_cron gelene kadar
--     istemci Kara Borsa'yı açarken çağırır; idempotent ve SKIP LOCKED).

create table game.auctions (
  id            uuid primary key default gen_random_uuid(),
  seller_id     uuid references game.characters(id) on delete set null,
  item_id       uuid references game.items(id) on delete set null,
  item_snapshot jsonb not null,           -- alıcıların göreceği eşya bilgisi (affix'ler dahil)
  base_id       text not null references game.item_bases(id),
  slot          game.equip_slot not null,
  rarity        game.rarity not null,
  item_level    smallint not null,
  start_price   bigint not null,
  buyout_price  bigint,
  current_bid   bigint,
  bidder_id     uuid references game.characters(id) on delete set null,
  tax_rate      numeric(4, 3) not null,
  status        game.auction_status not null default 'acik',
  ends_at       timestamptz not null,
  created_at    timestamptz not null default now(),
  settled_at    timestamptz,
  sold_price    bigint,
  constraint auctions_price_chk check (start_price between 1 and 1000000000),
  constraint auctions_buyout_chk check (buyout_price is null or buyout_price between start_price and 1000000000),
  constraint auctions_bid_chk check (status <> 'acik' or (current_bid is null) = (bidder_id is null)),
  constraint auctions_tax_chk check (tax_rate between 0 and 0.2)
);
create unique index auctions_item_open_key on game.auctions (item_id) where status = 'acik';
create index auctions_open_ends_idx on game.auctions (ends_at) where status = 'acik';
create index auctions_open_filter_idx on game.auctions (slot, rarity, item_level) where status = 'acik';
create index auctions_seller_idx on game.auctions (seller_id, created_at desc);
create index auctions_bidder_idx on game.auctions (bidder_id) where status = 'acik';

create table game.auction_bids (
  id         bigint generated always as identity primary key,
  auction_id uuid not null references game.auctions(id) on delete cascade,
  bidder_id  uuid not null references game.characters(id) on delete cascade,
  amount     bigint not null,
  created_at timestamptz not null default now(),
  constraint auction_bids_amount_chk check (amount > 0)
);
create index auction_bids_auction_idx on game.auction_bids (auction_id, id desc);
create index auction_bids_bidder_idx on game.auction_bids (bidder_id, id desc);

-- ---------------------------------------------------------------------------
-- Yardımcılar
-- ---------------------------------------------------------------------------
create function game._item_snapshot(p_item uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
           'id', i.id, 'base_id', i.base_id, 'name', b.name, 'slot', i.slot, 'rarity', i.rarity,
           'item_level', i.item_level, 'upgrade', i.upgrade, 'affixes', i.affixes,
           'legendary', case when lp.id is null then null
                             else jsonb_build_object('id', lp.id, 'name', lp.name, 'description', lp.description) end,
           'socket', i.socket_id, 'min_level', b.min_level, 'armor_weight', b.armor_weight,
           'base_ac', b.base_ac, 'damage_dice', b.damage_dice, 'two_handed', b.two_handed,
           'icon_path', b.icon_path)
    from game.items i
    join game.item_bases b on b.id = i.base_id
    left join game.legendary_passives lp on lp.id = i.legendary_id
   where i.id = p_item
$$;

-- İlanı kapatır (ilan satırı çağıran tarafından kilitlenmiş olmalı).
-- p_buyer NULL ise süresi dolmuş ve satılmamıştır.
create function game._auction_close(p_auction uuid, p_buyer uuid, p_price bigint) returns void
language plpgsql set search_path = '' as $$
declare v_a game.auctions; v_tax bigint;
begin
  select * into v_a from game.auctions where id = p_auction;
  if p_buyer is null then
    update game.items set listed = false where id = v_a.item_id;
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
  update game.items set owner_id = p_buyer, listed = false, equipped = false where id = v_a.item_id;
  update game.auctions
     set status = 'satildi', settled_at = now(), sold_price = p_price,
         bidder_id = p_buyer, current_bid = p_price
   where id = p_auction;
end $$;

-- ---------------------------------------------------------------------------
-- İstemci RPC'leri
-- ---------------------------------------------------------------------------
create function game.market_list(p_item uuid, p_start bigint, p_buyout bigint, p_hours integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters; v_it game.items; v_id uuid;
begin
  v_me := game._me();
  if p_hours is null or not (game._cfg('market_durations') @> to_jsonb(p_hours)) then
    raise exception 'IG_MARKET: Geçersiz ilan süresi.' using errcode = 'P0001';
  end if;
  if p_start is null or p_start < 1 or (p_buyout is not null and p_buyout < p_start) then
    raise exception 'IG_MARKET: Geçersiz fiyat.' using errcode = 'P0001';
  end if;
  if (select count(*) from game.auctions where seller_id = v_me.id and status = 'acik')
     >= game._cfg_int('market_max_listings') then
    raise exception 'IG_MARKET: Açık ilan sınırına ulaştın.' using errcode = 'P0001';
  end if;
  select * into v_it from game.items where id = p_item and owner_id = v_me.id for update;
  if not found then
    raise exception 'IG_ITEM: Eşya bulunamadı.' using errcode = 'P0001';
  end if;
  if v_it.equipped or v_it.listed then
    raise exception 'IG_ITEM: Kuşanılı ya da zaten ilanda olan eşya satılamaz.' using errcode = 'P0001';
  end if;
  if v_it.bound_at is not null then
    raise exception 'IG_BOUND: Karaktere bağlanmış eşya satılamaz.' using errcode = 'P0001';
  end if;
  update game.items set listed = true where id = v_it.id;
  insert into game.auctions (seller_id, item_id, item_snapshot, base_id, slot, rarity, item_level,
                             start_price, buyout_price, tax_rate, ends_at)
  values (v_me.id, v_it.id, game._item_snapshot(v_it.id), v_it.base_id, v_it.slot, v_it.rarity, v_it.item_level,
          p_start, p_buyout, game._cfg_num('market_tax'), now() + make_interval(hours => p_hours))
  returning id into v_id;
  return jsonb_build_object('auction_id', v_id);
end $$;

create function game.market_bid(p_auction uuid, p_amount bigint) returns jsonb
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

create function game.market_buyout(p_auction uuid) returns jsonb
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

create function game.market_cancel(p_auction uuid) returns jsonb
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
  update game.items set listed = false where id = v_a.item_id;
  update game.auctions set status = 'iptal', settled_at = now() where id = v_a.id;
  return jsonb_build_object('auction_id', v_a.id, 'cancelled', true);
end $$;

-- Süresi dolmuş ilanları kapatır. Herkes (ve ileride pg_cron) çağırabilir.
create function game.market_settle_due(p_limit integer default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_a game.auctions; v_n integer := 0;
begin
  for v_a in
    select * from game.auctions
     where status = 'acik' and ends_at <= now()
     order by ends_at
     limit least(coalesce(p_limit, game._cfg_int('market_settle_batch')), game._cfg_int('market_settle_batch'))
     for update skip locked
  loop
    if v_a.bidder_id is not null then
      perform 1 from game.characters where id in (v_a.bidder_id, v_a.seller_id) order by id for update;
      perform game._auction_close(v_a.id, v_a.bidder_id, v_a.current_bid);
    else
      perform game._auction_close(v_a.id, null, null);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Arama: açık ilanlar, filtreli ve sayfalı.
create function game.market_search(p_slot game.equip_slot default null, p_rarity game.rarity default null,
                                   p_min_level integer default null, p_max_level integer default null,
                                   p_max_price bigint default null, p_sort text default 'bitis',
                                   p_limit integer default 50, p_offset integer default 0) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(x.row_json), '[]'::jsonb)
  from (
    select jsonb_build_object(
             'id', a.id, 'item', a.item_snapshot, 'slot', a.slot, 'rarity', a.rarity,
             'item_level', a.item_level, 'start_price', a.start_price, 'buyout_price', a.buyout_price,
             'current_bid', a.current_bid, 'ends_at', a.ends_at, 'seller', s.name,
             'mine', a.seller_id = game.my_char_id(), 'leading', a.bidder_id = game.my_char_id()) as row_json
      from game.auctions a
      left join game.characters s on s.id = a.seller_id
     where a.status = 'acik' and a.ends_at > now()
       and (p_slot is null or a.slot = p_slot)
       and (p_rarity is null or a.rarity = p_rarity)
       and (p_min_level is null or a.item_level >= p_min_level)
       and (p_max_level is null or a.item_level <= p_max_level)
       and (p_max_price is null or coalesce(a.buyout_price, a.current_bid, a.start_price) <= p_max_price)
     order by
       case when p_sort = 'fiyat' then coalesce(a.current_bid, a.start_price) end asc,
       case when p_sort = 'yeni' then a.created_at end desc,
       a.ends_at asc
     limit greatest(1, least(coalesce(p_limit, 50), 100))
     offset greatest(coalesce(p_offset, 0), 0)
  ) x
$$;

-- ---------------------------------------------------------------------------
-- Karakter silinirken (forum hesabı kapanınca) açık ilan ve teklifler temizlenir.
-- ---------------------------------------------------------------------------
create function game._characters_before_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_a record;
begin
  -- Satıcının açık ilanları iptal; en yüksek teklif sahibine altını iade edilir.
  for v_a in
    select id, bidder_id, current_bid from game.auctions
     where seller_id = old.id and status = 'acik' for update
  loop
    if v_a.bidder_id is not null then
      perform game._gold(v_a.bidder_id, v_a.current_bid, 'market_teklif_iade', v_a.id);
    end if;
    update game.auctions set status = 'iptal', settled_at = now(), bidder_id = null, current_bid = null
     where id = v_a.id;
  end loop;
  -- Bu karakterin önde olduğu teklifler düşer (emanetteki altın hesapla birlikte gider).
  update game.auctions set bidder_id = null, current_bid = null
   where bidder_id = old.id and status = 'acik';
  return old;
end $$;
create trigger characters_before_delete before delete on game.characters
  for each row execute function game._characters_before_delete();

-- ---------------------------------------------------------------------------
-- RLS ve yetkiler
-- ---------------------------------------------------------------------------
alter table game.auctions     enable row level security;
alter table game.auction_bids enable row level security;

create policy auctions_read on game.auctions for select to authenticated
  using (status = 'acik' or seller_id = (select game.my_char_id()) or bidder_id = (select game.my_char_id()));
create policy auction_bids_own on game.auction_bids for select to authenticated
  using (bidder_id = (select game.my_char_id()));

grant select on game.auctions, game.auction_bids to authenticated;

revoke execute on all functions in schema game from public;
grant execute on function
  game.market_list(uuid, bigint, bigint, integer),
  game.market_bid(uuid, bigint),
  game.market_buyout(uuid),
  game.market_cancel(uuid),
  game.market_settle_due(integer),
  game.market_search(game.equip_slot, game.rarity, integer, integer, bigint, text, integer, integer)
to authenticated;
