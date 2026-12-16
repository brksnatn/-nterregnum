-- YALNIZCA YEREL TEST İÇİN (run_local.sh). Canlı veritabanına ASLA uygulanmaz.
-- Oyun akışlarını uçtan uca çalıştırır; istemci çağrıları "authenticated" rolüyle ve RLS
-- açıkken, sunucu çağrıları "service_role" ile yapılır. Herhangi bir beklenti tutmazsa durur.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
set client_min_messages = warning;

\set u1 '11111111-1111-4111-8111-111111111111'
\set u2 '22222222-2222-4222-8222-222222222222'
\set u3 '33333333-3333-4333-8333-333333333333'
\set u4 '44444444-4444-4444-8444-444444444444'
\set ut 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

-- Yardımcılar ----------------------------------------------------------------
create function pg_temp.ok(p boolean, p_msg text) returns void language plpgsql as $$
begin
  if p is not true then raise exception 'BEKLENTI TUTMADI: %', p_msg; end if;
  raise notice 'ok  %', p_msg;
end $$;
create function pg_temp.expect(p_sql text, p_prefix text) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm like p_prefix || '%' then
      raise notice 'ok  beklenen hata %', left(sqlerrm, 60);
      return;
    end if;
    raise exception 'YANLIS HATA (% bekleniyordu): %', p_prefix, sqlerrm;
  end;
  raise exception 'HATA BEKLENIYORDU (%): %', p_prefix, p_sql;
end $$;
create function pg_temp.login(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, false);
$$;
create function pg_temp.cid(p uuid) returns uuid language sql as $$
  select id from game.characters where user_id = p
$$;
set client_min_messages = notice;

-- Forum hesapları (Supabase Auth + profiles taklidi) -----------------------------
insert into auth.users (id) values (:'u1'), (:'u2'), (:'u3'), (:'u4'), (:'ut');
insert into public.profiles (id, handle, role, is_confirmed, is_suspended, earned_badges) values
  (:'u1', 'aras', 'member', true, false, '{kurucu}'),
  (:'u2', 'bora', 'member', true, false, '{}'),
  (:'u3', 'cem',  'member', false, false, '{}'),     -- onaysız
  (:'u4', 'deniz','member', true, true, '{}'),       -- yasaklı
  (:'ut', 'sehir-tellali', 'member', true, false, '{}');
-- Kategori ve oda 11_tellal_room migrasyonundan gelir.
select pg_temp.ok(game._cfg_text('tellal_room_id') = 'sehir-tellali', '11: Tellal odası ayarlandı');

-- Test kataloğu (içerik Adım 2/3'te gelecek) ------------------------------------
insert into game.item_bases (id, slot, name, damage_dice, damage_stat, two_handed, price) values
  ('kisa_kilic', 'ana_silah', 'Kısa Kılıç', '1d6', 'str', false, 10),
  ('balta',      'ana_silah', 'Savaş Baltası', '1d12', 'str', true, 30);
insert into game.item_bases (id, slot, name, armor_weight, base_ac, is_shield) values
  ('deri_zirh', 'govde',  'Deri Zırh', 'hafif', 1, false),
  ('kalkan',    'yan_el', 'Kalkan', null, 2, true);
insert into game.affix_defs (id, grp, name, ranges) values
  ('guc',  'stat',  '+{v} Güç',       '{"siradan":[1,1],"islenmis":[1,1],"nadir":[1,2],"kadim":[2,3],"yadigar":[3,4]}'),
  ('ceviklik','stat','+{v} Çeviklik', '{"siradan":[1,1],"islenmis":[1,1],"nadir":[1,2],"kadim":[2,3],"yadigar":[3,4]}'),
  ('dayaniklilik','stat','+{v} Dayanıklılık','{"islenmis":[1,1],"nadir":[1,2],"kadim":[2,3],"yadigar":[3,4]}'),
  ('isabet','savas','+{v} İsabet',    '{"islenmis":[1,1],"nadir":[1,1],"kadim":[1,2],"yadigar":[2,2]}'),
  ('altin','kesif','+%{v} Altın',     '{"nadir":[3,5],"kadim":[5,8],"yadigar":[8,10]}');
insert into game.legendary_passives (id, name, rule_key, description) values
  ('kizil_ofke', 'Kızıl Öfke', 'kritik_19', '19-20 kritik.');
insert into game.stack_defs (id, kind, name) values
  ('kucuk_iksir', 'iksir', 'Küçük Şifa İksiri'), ('demir', 'materyal', 'Demir Cevheri');
insert into game.loot_tables (id, entries, nothing_w, rolls) values
  ('kurt_ganimet', '[{"w":50,"base":"deri_zirh","rarity":{"nadir":50,"kadim":50}},{"w":50,"stack":"demir","min":1,"max":3}]', 0, 3);
insert into game.enemies (id, name, kind, level, ac, hp, stats, xp, gold_min, gold_max, loot_table_id) values
  ('kurt', 'Kurt', 'siradan', 1, 12, 11, '{"str":12,"dex":15,"con":12,"int":3,"wis":12,"cha":6}', 300, 5, 10, 'kurt_ganimet'),
  ('ejder', 'Kül Ejderi', 'dunya_bossu', 20, 18, 5000, '{"str":24,"dex":10,"con":22,"int":14,"wis":12,"cha":16}', 0, 0, 0, null);
insert into game.contract_defs (id, region_id, name, energy_cost, skill_check, enemy_id, reward) values
  ('kurt_avi', 'baskent', 'Kurt Avı', 10, '{"stat":"wis","dc":12}', 'kurt', '{"gold":[20,20]}');
insert into game.dungeon_floors (floor, name, enemy_ids) values (1, 'Mahzen Kapısı', '{kurt,kurt}');
insert into game.cosmetics (id, kind, name, forum_badge) values
  ('kurucu_unvani', 'unvan', 'Kurucu', 'kurucu'),
  ('ejder_avcisi', 'unvan', 'Ejder Avcısı', null),
  ('kul_cerceve', 'cerceve', 'Kül Çerçeve', null);
update game.cosmetics set asset_path = 'frames/kul.webp' where id = 'kul_cerceve';
update game.config set value = '["kisa_kilic"]' where key = 'starter_items';
update game.config set value = '"https://example.test/storage/v1/object/public/game-assets/"' where key = 'assets_base_url';
insert into storage.objects (bucket_id, name) values ('game-assets', 'portraits/sovalye_1.webp');

-- 1 · Karakter ---------------------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok(game.character_state() -> 'character' = 'null'::jsonb, 'karakter yokken state null');
select pg_temp.ok((game.character_create('Aras', 'sovalye',
         '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}') -> 'character' ->> 'str')::int = 17,
       'karakter_create: Şövalye STR +2');
select pg_temp.expect($$select game.character_create('Aras2','sovalye','{"str":8,"dex":8,"con":8,"int":8,"wis":8,"cha":8}')$$, 'IG_HAS_CHAR');
select pg_temp.ok((select count(*) from game.characters) = 1, 'RLS: yalnızca kendi karakteri');
select pg_temp.ok((select count(*) from game.items where equipped) = 1, 'başlangıç kılıcı kuşanılı');
select pg_temp.expect($$update game.characters set gold = 999999$$, 'permission denied');
select pg_temp.expect($$select * from game.battle_seeds$$, 'permission denied');
select pg_temp.expect($$select * from game.loot_tables$$, 'permission denied');
select pg_temp.ok((select count(*) from game.ledger) >= 0, 'defter okunabilir (kendi satırları)');
select pg_temp.expect($$select game.svc_battle_start(auth.uid(), 'kontrat', 'kurt_avi')$$, 'permission denied');
select pg_temp.expect($$select game.character_create('x','sovalye','{"str":15,"dex":15,"con":15,"int":15,"wis":15,"cha":15}')$$, 'IG_HAS_CHAR');
reset role;

select pg_temp.login(:'u2');
set role authenticated;
select pg_temp.expect($$select game.character_create('aras','haydut','{"str":8,"dex":15,"con":14,"int":12,"wis":10,"cha":13}')$$, 'IG_NAME_TAKEN');
select pg_temp.expect($$select game.character_create('Bora','haydut','{"str":15,"dex":15,"con":15,"int":12,"wis":10,"cha":13}')$$, 'IG_STATS');
select pg_temp.expect($$select game.character_create('B0ra!','haydut','{"str":8,"dex":15,"con":14,"int":12,"wis":10,"cha":13}')$$, 'IG_NAME');
select pg_temp.ok(game.character_create('Bora', 'haydut',
         '{"str":8,"dex":15,"con":14,"int":12,"wis":10,"cha":13}') -> 'character' ->> 'class_id' = 'haydut', 'ikinci karakter');
reset role;

select pg_temp.login(:'u3');
set role authenticated;
select pg_temp.expect($$select game.character_create('Cem','buyucu','{"str":8,"dex":14,"con":14,"int":15,"wis":12,"cha":8}')$$, 'IG_LOCKED');
reset role;
select pg_temp.login(:'u4');
set role authenticated;
select pg_temp.expect($$select game.character_create('Deniz','buyucu','{"str":8,"dex":14,"con":14,"int":15,"wis":12,"cha":8}')$$, 'IG_LOCKED');
reset role;

select pg_temp.cid(:'u1') as c1, pg_temp.cid(:'u2') as c2 \gset

-- Bakım modu: üyeler oyuna da giremez.
update public.site_settings set maintenance_mode = true;
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.expect($$select game.gambit_save('pve', '[]')$$, 'IG_LOCKED');
reset role;
update public.site_settings set maintenance_mode = false;

-- 2 · Taktik Planı, kemer, stat --------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok(jsonb_array_length(game.gambit_save('pve',
  '[{"if":{"k":"can_alti","v":30},"then":{"k":"iksir","v":1}},
    {"if":{"k":"her_zaman","v":"atilir"},"then":{"k":"temel_saldiri"}}]')) = 2, 'gambit_save');
select pg_temp.ok(game.gambit_save('pve', '[{"if":{"k":"her_zaman","v":5},"then":{"k":"temel_saldiri"}}]') -> 0 -> 'if' = '{"k":"her_zaman"}', 'gambit: değer almayan koşulun v''si atılır');
select pg_temp.expect($$select game.gambit_save('pve', '[{"if":{"k":"yok"},"then":{"k":"temel_saldiri"}}]')$$, 'IG_GAMBIT');
select pg_temp.expect($$select game.gambit_save('pve', '[{"if":{"k":"can_alti","v":300},"then":{"k":"temel_saldiri"}}]')$$, 'IG_GAMBIT');
select pg_temp.ok(jsonb_array_length(game.belt_set(1, 'kucuk_iksir')) = 1, 'belt_set');
select pg_temp.expect($$select game.belt_set(2, 'demir')$$, 'IG_BELT');
select pg_temp.expect($$select game.stat_allocate('{"str":1}')$$, 'IG_POINTS');
reset role;

-- 3 · Kontrat savaşı (Edge Function = service_role) ------------------------------
insert into game.stacks (owner_id, def_id, qty) values (:'c1', 'kucuk_iksir', 3);
set role service_role;
select (game.svc_battle_start(:'u1', 'kontrat', 'kurt_avi', 'gambit', null, 'test-1') ->> 'battle_id') as b1 \gset
select pg_temp.ok((select energy from game.characters where user_id = :'u1') = 90, 'kontrat 10 enerji düştü');
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'zindan', '1')$$, :'u1'), 'IG_BATTLE_OPEN');
select pg_temp.ok(game.svc_battle_load(:'u1') ->> 'id' = :'b1', 'svc_battle_load');
select pg_temp.ok((game.svc_battle_commit(:'b1', 0, '{"tur":1}', '[{"t":1,"m":"vuruş"}]', 1) ->> 'version')::int = 1, 'ara commit');
select pg_temp.expect(format($$select game.svc_battle_commit(%L, 0, null, '[]', 1)$$, :'b1'), 'IG_CONFLICT');
select game.svc_battle_commit(:'b1', 1, '{"skill":"basari"}', '[]', 3, 'zafer', 0, '[{"id":"kucuk_iksir","qty":5}]') as r1 \gset
select pg_temp.ok((:'r1'::jsonb -> 'rewards' ->> 'potions_used')::int = 2, 'savaş başına en fazla 2 iksir');
select pg_temp.ok((select qty from game.stacks where owner_id = :'c1' and def_id = 'kucuk_iksir') = 1, 'iksirler kemerden düştü');
select pg_temp.ok((game.svc_battle_commit(:'b1', 1, null, '[]', 3, 'zafer') ->> 'already')::boolean, 'aynı bitiş idempotent');
reset role;
select pg_temp.ok((select seed is not null and status = 'bitti' from game.battles where id = :'b1'), 'bitince tohum açıklandı');
select pg_temp.ok((select gold > 0 and xp > 0 from game.characters where user_id = :'u1'), 'altın ve XP verildi');
select pg_temp.ok((select sum(delta) from game.ledger where char_id = :'c1')
                  = (select gold from game.characters where user_id = :'u1'), 'altın defteri bakiyeyle tutarlı');
select pg_temp.ok((select level from game.characters where user_id = :'u1') >= 2, 'seviye atladı');

-- Zindan + çekilme
set role service_role;
select (game.svc_battle_start(:'u1', 'zindan', '1', 'canli') ->> 'battle_id') as b2 \gset
reset role;
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok((select count(*) from game.battles where id = :'b2' and seed is null) = 1, 'oyuncu kendi savaşını görür, tohum gizli');
select pg_temp.ok(game.battle_forfeit() ->> 'result' = 'kacis', 'battle_forfeit');
select pg_temp.ok(game.stat_allocate('{"str":1}') -> 'character' ->> 'str' = '18', 'stat_allocate');
reset role;

-- 4 · Eşyalar ------------------------------------------------------------------
select id as it_kalkan from (select game._roll_item(:'c1', 'kalkan', 'kadim', 5, 'test') as id) x \gset
select id as it_balta from (select game._roll_item(:'c1', 'balta', 'yadigar', 5, 'test') as id) x \gset
select pg_temp.ok((select jsonb_array_length(affixes) = 4 and legendary_id is not null from game.items where id = :'it_balta'), 'Yadigâr: 4 affix + efsanevi pasif');
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok(game.equip(:'it_kalkan') is not null, 'kalkan kuşanıldı');
select game.equip(:'it_balta') \g /dev/null
select pg_temp.ok((select not equipped from game.items where id = :'it_kalkan'), 'çift elli silah yan eli boşalttı');
select game.unequip('ana_silah') \g /dev/null
select pg_temp.ok((select count(*) from game.items where equipped and slot = 'ana_silah') = 0, 'unequip');
reset role;

-- 5 · Kara Borsa ---------------------------------------------------------------
select id as it_sat from (select game._roll_item(:'c1', 'deri_zirh', 'nadir', 3, 'test') as id) x \gset
update game.characters set gold = gold + 1000 where user_id = :'u2';
insert into game.ledger (char_id, delta, balance, reason) select id, 1000, gold, 'test' from game.characters where user_id = :'u2';
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.expect(format($$select game.market_list(%L, 100, 500, 12)$$, :'it_balta'), 'IG_BOUND');
select (game.market_list(:'it_sat', 100, 500, 12) ->> 'auction_id') as a1 \gset
select pg_temp.expect(format($$select game.market_bid(%L, 200)$$, :'a1'), 'IG_');
select gold as seller_gold0 from game.characters \gset
reset role;
select pg_temp.login(:'u2');
set role authenticated;
select pg_temp.ok(jsonb_array_length(game.market_search()) >= 1, 'market_search');
select game.market_bid(:'a1', 200) \g /dev/null
select pg_temp.ok((select gold from game.characters) = 800, 'teklif emanete alındı');
select game.market_buyout(:'a1') \g /dev/null
select pg_temp.ok((select gold from game.characters) = 500, 'hemen al: önceki teklif iade + 500 ödendi');
select pg_temp.ok((select count(*) from game.items where id = :'it_sat') = 1, 'eşya alıcıya geçti');
reset role;
select pg_temp.ok((select gold from game.characters where user_id = :'u1') = :'seller_gold0'::bigint + 500 - 45, 'satıcı: 500 - %9 vergi');
select pg_temp.ok((select status = 'satildi' from game.auctions where id = :'a1'), 'ilan kapandı');
select pg_temp.ok(game.market_settle_due() = 0, 'market_settle_due');

-- 6 · Cemiyet ------------------------------------------------------------------
update game.characters set level = 10, gold = gold + 9000 where user_id = :'u1';
insert into game.ledger (char_id, delta, balance, reason) select id, 9000, gold, 'test' from game.characters where user_id = :'u1';
select pg_temp.login(:'u1');
set role authenticated;
select (game.guild_create('Kuzgun Divanı', 'KZG') ->> 'guild_id') as g1 \gset
select pg_temp.ok(game.my_guild_rank() = 'ustat', 'kurucu Üstat');
reset role;
select pg_temp.login(:'u2');
set role authenticated;
select game.guild_apply(:'g1', 'Selam') \g /dev/null
reset role;
select pg_temp.login(:'u1');
set role authenticated;
select game.guild_decide(:'c2', true) \g /dev/null
select pg_temp.ok(jsonb_array_length(game.guild_roster(:'g1')) = 2, 'başvuru kabul edildi');
select game.guild_deposit(3000) \g /dev/null
select pg_temp.ok((game.guild_upgrade('konak') ->> 'level')::int = 1, 'Ana Konak 1');
select pg_temp.ok((game.guild_upgrade('kutuphane') ->> 'level')::int = 1, 'Kütüphane 1');
select pg_temp.expect($$select game.guild_upgrade('kutuphane')$$, 'IG_KONAK');
select game.guild_set_rank(:'c2', 'kahya') \g /dev/null
select pg_temp.ok((select count(*) from game.ledger where guild_id = :'g1') >= 3, 'cemiyet defteri görünür (kıdemli+)');
reset role;
insert into public.topics (id, room_id, author_id, title) values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', 'sehir-tellali', :'u2', 'Kuzgun Divanı Diplomasi');
select pg_temp.login(:'u1');
set role authenticated;
select game.guild_link_topic('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb') \g /dev/null
select pg_temp.expect($$select game.guild_update('x', 'emblems/yok.png')$$, 'IG_EMBLEM');
reset role;

-- 7 · Arena --------------------------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok(jsonb_typeof(game.arena_opponents()) = 'array', 'arena_opponents');
reset role;
set role service_role;
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'arena', null, 'canli', %L)$$, :'u1', :'c2'), 'IG_MODE');
select (game.svc_battle_start(:'u1', 'arena', null, 'gambit', :'c2') ->> 'battle_id') as b3 \gset
select game.svc_battle_commit(:'b3', 0, null, '[]', 5, 'zafer') \g /dev/null
reset role;
select pg_temp.ok((select honor from game.arena_ratings where char_id = :'c1')
                > (select honor from game.arena_ratings where char_id = :'c2'), 'Elo güncellendi');
select pg_temp.login(:'u2');
set role authenticated;
select pg_temp.ok((select count(*) from game.battles where id = :'b3') = 1, 'savunan arena kaydını görür');
select pg_temp.ok(jsonb_array_length(game.arena_leaderboard(10)) = 2, 'arena_leaderboard');
reset role;

-- 8 · Dünya Boss'u + Şehir Tellalı ----------------------------------------------
set role service_role;
select game.svc_boss_spawn('ejder', 1000, 24, '{"ilk5":{"gold":[100,100]},"katilim":{"gold":[10,10]},"son_vurus":{"cosmetic":"ejder_avcisi"}}') as boss \gset
select (game.svc_battle_start(:'u2', 'boss', :'boss', 'canli') ->> 'battle_id') as b4 \gset
select game.svc_battle_commit(:'b4', 0, null, '[]', 4, 'yenilgi', 300) \g /dev/null
select (game.svc_battle_start(:'u1', 'boss', :'boss', 'canli') ->> 'battle_id') as b5 \gset
select pg_temp.ok((game.svc_battle_commit(:'b5', 0, null, '[]', 6, 'zafer', 5000) -> 'rewards' ->> 'applied')::int = 700, 'hasar kalan cana kırpıldı');
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'boss', %L, 'canli')$$, :'u1', :'boss'), 'IG_BOSS');
-- Migrasyon 18: boss düşünce ödüller otomatik dağıtılır (tetikleyici); elle finalize ikinci kez 'already' döner.
select status as boss_status from game.world_bosses where id = :'boss' \gset
select pg_temp.ok(:'boss_status' = 'dusuruldu' and (select finalized_at is not null from game.world_bosses where id = :'boss'), 'boss düştü ve otomatik kapandı');
select pg_temp.ok((game.svc_boss_finalize(:'boss') ->> 'already')::boolean, 'finalize idempotent');
reset role;
select pg_temp.ok((select title_id is null from game.characters where user_id = :'u1')
                  and exists (select 1 from game.character_cosmetics where char_id = :'c1' and cosmetic_id = 'ejder_avcisi'),
                  'son vuruş kozmetiği verildi');
select pg_temp.ok((select status from game.announcements where kind = 'dunya_bossu') = 'beklemede', 'Tellal ayarsız: duyuru kuyrukta');
select pg_temp.ok((select count(*) from public.topics) = 1, 'foruma henüz yazılmadı');
update game.config set value = to_jsonb(:'ut'::text) where key = 'tellal_profile_id';
set role service_role;
select pg_temp.ok(game.svc_tellal_flush() = 1, 'svc_tellal_flush');
reset role;
select pg_temp.ok((select count(*) from public.topics t join public.posts p on p.topic_id = t.id
                   where t.author_id = :'ut' and t.room_id = 'sehir-tellali' and p.body like '%Kül Ejderi%') = 1,
                  'Tellal forum konusu + ilk mesaj');
select pg_temp.ok((select topic_id is not null from game.announcements where kind = 'dunya_bossu'), 'duyuru yayımlandı');

-- 9 · Kelle ilanı ----------------------------------------------------------------
set role service_role;
select game.svc_bounty_spawn('kurt', 'gunluk', 'Kuyu Başındaki Kurt', 'Gece çıkar', 24, '{"gold":[50,50]}', 5) as bounty \gset
select (game.svc_battle_start(:'u2', 'kelle', :'bounty', 'gambit') ->> 'battle_id') as b6 \gset
select pg_temp.ok((game.svc_battle_commit(:'b6', 0, null, '[]', 2, 'zafer') -> 'rewards') ? 'gold', 'kelle ödülü');
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'kelle', %L)$$, :'u2', :'bounty'), 'IG_BOUNTY');
select pg_temp.ok(game.svc_boss_expire_due() = 0, 'svc_boss_expire_due');
reset role;

-- 10 · Sezon kapanışı + Arena Lordu duyurusu ------------------------------------------
update game.config set value = '1' where key = 'arena_lord_min_matches';
set role service_role;
select game.svc_arena_season_close(true) \g /dev/null
reset role;
select pg_temp.ok((select count(*) from game.announcements where kind = 'arena_lordu' and status = 'yayinlandi') = 1, 'Arena Lordu duyuruldu');
select pg_temp.ok((select count(*) from game.arena_seasons where status = 'acik') = 1, 'yeni sezon açıldı');

-- 11 · Gece Nöbeti --------------------------------------------------------------
select pg_temp.login(:'u2');
set role authenticated;
select game.night_watch_start(2) \g /dev/null
reset role;
set role service_role;
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'kontrat', 'kurt_avi')$$, :'u2'), 'IG_ON_WATCH');
reset role;
update game.night_watch set started_at = now() - interval '3 hours';
select pg_temp.login(:'u2');
set role authenticated;
select game.night_watch_claim() \g /dev/null
select pg_temp.ok((select count(*) from game.ledger where reason = 'gece_nobeti') = 1, 'nöbet ödülü');
reset role;

-- 12 · Köprü: imza kartı, kozmetik, portre --------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok(jsonb_array_length(game.claim_forum_cosmetics()) = 2, 'forum nişanından kozmetik');
select game.cosmetic_select('unvan', 'kurucu_unvani') \g /dev/null
select pg_temp.expect($$select game.cosmetic_select('cerceve', 'kul_cerceve')$$, 'IG_COSMETIC');
select game.character_profile_update(null, 'portraits/sovalye_1.webp') \g /dev/null
select pg_temp.expect($$select game.character_profile_update(null, 'portraits/yok.webp')$$, 'IG_PORTRAIT');
select pg_temp.ok(jsonb_array_length(game.chars_public(array[:'c2'::uuid])) = 1, 'chars_public');
reset role;
select pg_temp.login(null);
set role anon;
select pg_temp.ok((select unvan = 'Kurucu' and cemiyet_etiketi = 'KZG' and portre_url like 'https://%sovalye_1.webp'
                     from game.public_card(:'u1')), 'anon imza kartını okur');
select pg_temp.expect($$select * from game.characters$$, 'permission denied');
select pg_temp.expect($$select game.character_state()$$, 'permission denied');
reset role;
select pg_temp.login(:'u1');
set role authenticated;
select game.character_profile_update(false) \g /dev/null
reset role;
set role anon;
select pg_temp.ok((select count(*) from game.public_card(:'u1')) = 0, 'kart gizlenince anon göremez');
reset role;

-- 13 · Hesap silinince: açık teklif iadesi, cemiyet devri -------------------------------
select id as it_sat2 from (select game._roll_item(:'c2', 'kalkan', 'nadir', 3, 'test') as id) x \gset
select pg_temp.login(:'u2');
set role authenticated;
select (game.market_list(:'it_sat2', 50, null, 24) ->> 'auction_id') as a2 \gset
reset role;
select pg_temp.login(:'u1');
set role authenticated;
select game.market_bid(:'a2', 60) \g /dev/null
reset role;
select gold as u1_gold from game.characters where user_id = :'u1' \gset
delete from auth.users where id = :'u1';
select pg_temp.ok((select count(*) from game.characters where user_id = :'u1') = 0, 'karakter silindi');
select pg_temp.ok((select rank = 'ustat' from game.guild_members where char_id = :'c2'), 'Üstatlık devredildi');
select pg_temp.ok((select current_bid is null from game.auctions where id = :'a2'), 'silinen teklif sahibinin teklifi düştü');

-- 15 · Yığının tamamı alınabilir (stacks_qty_chk ihlali yok) ----------------------------
select game._stack_add(:'c2', 'demir', 3) \g /dev/null
select pg_temp.ok(game._stack_take(:'c2', 'demir', (select qty from game.stacks where owner_id = :'c2' and def_id = 'demir')) = 0,
                  '15: yığının son adedi alınabilir (0 döner)');
select pg_temp.ok(not exists (select 1 from game.stacks where owner_id = :'c2' and def_id = 'demir'), '15: boşalan yığın satırı silindi');
select game._stack_add(:'c2', 'demir', 3) \g /dev/null
select pg_temp.ok(game._stack_take(:'c2', 'demir', 1) = 2, '15: kısmi alma kalan adedi döndürür');
select pg_temp.expect(format($$select game._stack_take(%L, 'demir', 5)$$, :'c2'), 'IG_STACK');

select 'DUMAN TESTI TAMAM' as sonuc;
