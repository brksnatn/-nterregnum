-- YALNIZCA YEREL TEST İÇİN (ig_seed). Canlıya ASLA uygulanmaz.
-- Migrasyon 18: zindan ölçekleme + bilet, Kelle Ödülü Panosu, Dünya Boss'u + Tellal duyurusu.
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
set client_min_messages = notice;
\set u1 '77777777-7777-4777-8777-777777777777'
\set u2 '88888888-8888-4888-8888-888888888888'
\set ut '99999999-9999-4999-8999-999999999999'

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

insert into auth.users (id) values (:'u1'), (:'u2'), (:'ut');
insert into public.profiles (id, handle, role, is_confirmed, is_suspended, earned_badges) values
  (:'u1', 'kat_a', 'member', true, false, '{}'), (:'u2', 'kat_b', 'member', true, false, '{}'),
  (:'ut', 'sehir-tellali-k', 'member', true, false, '{}');
select pg_temp.login(:'u1');
set role authenticated;
select game.character_create('Mahzenci', 'sovalye', '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}') \g /dev/null
select pg_temp.login(:'u2');
select game.character_create('Avcı', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
reset role;
select id as c1 from game.characters where user_id = :'u1' \gset
select id as c2 from game.characters where user_id = :'u2' \gset
update game.characters set level = 10, energy = 100, energy_at = now() where id in (:'c1', :'c2');

-- 1 · Zindan: ölçekleme, bilet, kat kuralları ------------------------------------------
select pg_temp.ok((select count(*) from game.dungeon_floors) = 10, '18: 10 zindan katı');
select pg_temp.ok((select (game._cfg('dungeon_ticket_seconds') #>> '{}')::int) = 3600, '18: bilet saatte 1');
select pg_temp.ok(game._scale_enemy('{"hp":10,"ac":12,"attacks":[{"hit":4,"bonus":2,"dice":"1d6"}]}', 150, 2, 3)
                  = '{"hp":15,"ac":14,"attacks":[{"hit":7,"bonus":4,"dice":"1d6"}]}'::jsonb, '18: ölçekleme: can %150, AC +2, isabet +3 (hasar +2)');
select pg_temp.ok(game._scale_enemy('{"hp":10,"ac":12}', 100, 0, 0) = '{"hp":10,"ac":12}'::jsonb, '18: ölçekleme yoksa değişmez');

select pg_temp.login(:'u1');
set role authenticated;
select game.dungeon_overview() as d0 \gset
reset role;
select pg_temp.ok((:'d0'::jsonb ->> 'tickets')::int = 6 and (:'d0'::jsonb ->> 'highest_floor')::int = 0
                  and jsonb_array_length(:'d0'::jsonb -> 'floors') = 10, '18: dungeon_overview: 6 bilet, kat 0, 10 kat');
select pg_temp.ok((:'d0'::jsonb #>> '{floors,0,locked}') = 'false' and (:'d0'::jsonb #>> '{floors,1,locked}') = 'true'
                  and (:'d0'::jsonb #>> '{floors,1,lock_reason}') = 'kat', '18: 1. kat açık, 2. kat kilitli');
select pg_temp.ok((:'d0'::jsonb #>> '{floors,4,reward,drops,rarity}') is not null
                  and (:'d0'::jsonb #> '{floors,4,reward,drops,rarity}') ? 'kadim', '18: 5. kat önizlemesinde İşlenmiş/Nadir/Kadim şansı');
select pg_temp.ok(not (:'d0'::jsonb::text like '%loot_%tables%'), '18: ham ganimet tablosu sızmıyor');

set role service_role;
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'zindan', '3')$$, :'u1'), 'IG_FLOOR');
select (game.svc_battle_start(:'u1', 'zindan', '1') ->> 'battle_id')::uuid as b1 \gset
reset role;
select pg_temp.ok((select dungeon_tickets from game.characters where id = :'c1') = 5, '18: giriş 1 bilet harcadı');
select pg_temp.ok((select snapshot #>> '{context,waves,0,hp}' from game.battles where id = :'b1')::int
                  = (select hp from game.enemies where id = 'veba_kopegi'), '18: 1. kat can ölçeği %100');
set role service_role;
select game.svc_battle_commit(:'b1', 0, '{}', '[]', 3, 'zafer') as r1 \gset
reset role;
select pg_temp.ok((select dungeon_floor from game.characters where id = :'c1') = 1, '18: kat ilerlemesi kaydedildi');
update game.characters set dungeon_floor = 4, dungeon_tickets = 6, dungeon_at = now() where id = :'c1';
set role service_role;
select (game.svc_battle_start(:'u1', 'zindan', '5') ->> 'battle_id')::uuid as b5 \gset
reset role;
select pg_temp.ok((select snapshot #>> '{context,waves,0,hp}' from game.battles where id = :'b5')::int
                  = round((select hp from game.enemies where id = 'katakomp_ghulu') * 1.2)
                  and (select snapshot #>> '{context,waves,0,ac}' from game.battles where id = :'b5')::int
                  = (select ac + 1 from game.enemies where id = 'katakomp_ghulu'), '18: 5. kat düşmanı ölçeklendi (can %120, AC +1)');
-- bilet bitince giriş yok
update game.characters set dungeon_tickets = 0, dungeon_at = now() where id = :'c1';
update game.battles set status = 'bitti', result = 'yenilgi', finished_at = now() where id = :'b5';
set role service_role;
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'zindan', '5')$$, :'u1'), 'IG_TICKET');
reset role;
-- bilet saatte bir yenilenir
update game.characters set dungeon_tickets = 0, dungeon_at = now() - interval '3 hours 5 minutes' where id = :'c1';
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok((game.dungeon_overview() ->> 'tickets')::int = 3, '18: 3 saatte 3 bilet yenilendi');
reset role;

-- İşlenmiş/Nadir/Kadim düşer ve eşya bağlanmamış gelir (Bind on Equip)
update game.characters set dungeon_floor = 9, dungeon_tickets = 6, dungeon_at = now() where id = :'c1';
delete from game.items where owner_id = :'c1' and not equipped;
do $$
declare v_r jsonb; i int; v_b uuid; v_u uuid := '77777777-7777-4777-8777-777777777777';
begin
  for i in 1 .. 6 loop
    update game.characters set dungeon_tickets = 6, dungeon_at = now() where user_id = v_u;
    set local role service_role;
    v_b := (game.svc_battle_start(v_u, 'zindan', '10') ->> 'battle_id')::uuid;
    perform game.svc_battle_commit(v_b, 0, '{}', '[]', 5, 'zafer');
    reset role;
  end loop;
end $$;
select pg_temp.ok((select count(*) from game.items where owner_id = :'c1' and not equipped) >= 1, '18: 10. kat ödüllerinde eşya düştü');
select pg_temp.ok(not exists (select 1 from game.items where owner_id = :'c1' and not equipped and bound_at is not null)
                  and not exists (select 1 from game.items where owner_id = :'c1' and not equipped and rarity not in ('islenmis','nadir','kadim')),
                  '18: düşenler bağlanmamış ve yalnızca İşlenmiş/Nadir/Kadim');

-- 2 · Kelle Ödülü Panosu ------------------------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select game.bounty_board() as bb \gset
reset role;
select pg_temp.ok((select count(*) from jsonb_array_elements(:'bb'::jsonb -> 'bounties') b where b ->> 'kind' = 'gunluk') = 3
                  and (select count(*) from jsonb_array_elements(:'bb'::jsonb -> 'bounties') b where b ->> 'kind' = 'haftalik') = 1,
                  '18: pano: 3 günlük + 1 haftalık ilan');
select pg_temp.ok(not exists (select 1 from jsonb_array_elements(:'bb'::jsonb -> 'bounties') b
                               where coalesce(b ->> 'hint', '') = '' or b #> '{enemy,save}' is null or b #> '{enemy,weak}' is null),
                  '18: her ilanda zayıflık ipucu + D&D verileri (AC, kurtarma, zayıflık)');
set role authenticated;
select pg_temp.ok(game.bounty_board() -> 'bounties' = :'bb'::jsonb -> 'bounties', '18: pano gün içinde sabit (tekrar üretilmedi)');
reset role;
select pg_temp.ok((select count(*) from game.bounties where template_id is not null) = 4, '18: yinelenen ilan yok');
select (b ->> 'id') as bid from jsonb_array_elements(:'bb'::jsonb -> 'bounties') b where b ->> 'kind' = 'gunluk' limit 1 \gset
set role service_role;
select (game.svc_battle_start(:'u1', 'kelle', :'bid') ->> 'battle_id')::uuid as bk \gset
select game.svc_battle_commit(:'bk', 0, '{}', '[]', 4, 'zafer') as rk \gset
reset role;
select pg_temp.ok((select count(*) from game.bounty_claims where char_id = :'c1' and bounty_id = :'bid') = 1, '18: kelle ödülü bir kez alındı');
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok((select (b ->> 'claimed')::boolean from jsonb_array_elements(game.bounty_board() -> 'bounties') b where b ->> 'id' = :'bid'),
                  '18: pano alınan kelleyi işaretler');
reset role;
set role service_role;
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'kelle', %L)$$, :'u1', :'bid'), 'IG_BOUNTY');
reset role;
-- gün dönünce yenisi
update game.bounties set starts_at = starts_at - interval '1 day', ends_at = ends_at - interval '1 day' where template_id is not null and kind = 'gunluk';
set role authenticated;
select pg_temp.ok((select count(*) from jsonb_array_elements(game.bounty_board() -> 'bounties') b where b ->> 'kind' = 'gunluk') = 3, '18: gün dönünce yeni günlük ilanlar');
reset role;

-- 3 · Dünya Boss'u ------------------------------------------------------------------------
select pg_temp.login(:'u2');
set role authenticated;
select game.boss_overview() as bo \gset
reset role;
select pg_temp.ok((:'bo'::jsonb #>> '{boss,open}') = 'true' and (:'bo'::jsonb #>> '{boss,hp}')::bigint = 6000
                  and (:'bo'::jsonb #>> '{boss,name}') like 'Kara Baron%', '18: ilk Dünya Boss''u tembel doğdu (6000 can)');
select pg_temp.ok((select count(*) from game.world_bosses) = 1, '18: tek aktif boss');
set role authenticated;
select game.boss_overview() \g /dev/null
reset role;
select pg_temp.ok((select count(*) from game.world_bosses) = 1, '18: ikinci okuma yeni boss doğurmaz');
select (:'bo'::jsonb #>> '{boss,id}')::uuid as boss \gset
-- savaş: hasar yalnızca sunucudaki sonuçla uygulanır
set role service_role;
select (game.svc_battle_start(:'u2', 'boss', :'boss') ->> 'battle_id')::uuid as bb2 \gset
select game.svc_battle_commit(:'bb2', 0, '{}', '[]', 6, 'yenilgi', 1500) as rb \gset
reset role;
select pg_temp.ok((select hp from game.world_bosses where id = :'boss') = 4500 and (select damage from game.world_boss_damage where boss_id = :'boss' and char_id = :'c2') = 1500,
                  '18: 1500 hasar ortak havuzdan düştü');
select pg_temp.login(:'u1');
set role authenticated;
select pg_temp.ok((game.boss_overview() #>> '{leaderboard,0,name}') = 'Avcı' and (game.boss_overview() ->> 'mine') is null, '18: sıralama: Avcı 1., Mahzenci hasarsız');
reset role;
-- ikinci oyuncu kalan canı bitirir → ödüller otomatik, Tellal duyurusu kuyrukta
select gold as g1, xp as x1 from game.characters where id = :'c1' \gset
set role service_role;
select (game.svc_battle_start(:'u1', 'boss', :'boss') ->> 'battle_id')::uuid as bb3 \gset
select game.svc_battle_commit(:'bb3', 0, '{}', '[]', 6, 'zafer', 99999) as rb3 \gset
reset role;
select pg_temp.ok((select status = 'dusuruldu' and hp = 0 and finalized_at is not null and last_hit_char = :'c1' from game.world_bosses where id = :'boss'),
                  '18: boss düştü, otomatik kapatıldı, son vuruş Mahzenci');
select pg_temp.ok((select damage from game.world_boss_damage where boss_id = :'boss' and char_id = :'c1') = 4500, '18: son vuruş hasarı havuzla sınırlı (4500)');
select pg_temp.ok((select gold from game.characters where id = :'c1') > :g1 and (select xp from game.characters where id = :'c1') > :x1, '18: ödüller otomatik dağıtıldı');
select pg_temp.ok((select count(*) from game.announcements where kind = 'dunya_bossu' and ref = :'boss') = 1, '18: Tellal duyurusu kaydı açıldı');
select pg_temp.ok((select status from game.announcements where kind = 'dunya_bossu' and ref = :'boss') = 'beklemede', '18: Tellal ayarsızken duyuru kuyrukta');
update game.config set value = to_jsonb(:'ut'::text) where key = 'tellal_profile_id';
select pg_temp.ok(game.svc_tellal_flush() = 1, '18: Tellal ayarlanınca duyuru foruma yayımlandı');
select pg_temp.ok((select count(*) from public.topics t join public.posts p on p.topic_id = t.id
                    where t.author_id = :'ut' and p.body like '%Kara Baron%' and p.body like '%Mahzenci%') = 1, '18: forum konusu başlığı + gövdesi doğru');
-- düşen bossa saldırılmaz; ara bekleme sonra yeni boss doğar
set role service_role;
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'boss', %L)$$, :'u1', :'boss'), 'IG_BOSS');
reset role;
set role authenticated;
select pg_temp.ok((select count(*) from game.world_bosses) = 1 and (game.boss_overview() #>> '{boss,status}') = 'dusuruldu', '18: bekleme süresinde yeni boss doğmaz');
reset role;
update game.world_bosses set defeated_at = now() - interval '3 hours';
set role authenticated;
select game.boss_overview() #>> '{boss,name}' as nb \gset
reset role;
select pg_temp.ok(:'nb' like 'Sınır Devi%' and (select count(*) from game.world_bosses) = 2, '18: bekleme sonrası sıradaki boss (Sınır Devi) doğdu');
set role authenticated;
reset role;
-- süresi dolan boss kaçar, ödül yalnızca katılım
update game.world_bosses set starts_at = now() - interval '2 days', ends_at = now() - interval '1 minute' where status = 'aktif';
set role authenticated;
select game.boss_overview() #>> '{boss,status}' as ns \gset
reset role;
select pg_temp.ok((select count(*) from game.world_bosses where status = 'kacti' and finalized_at is not null) = 1, '18: süresi dolan boss kaçtı ve kapandı');
set role authenticated;
reset role;

-- 4 · Yetkiler ----------------------------------------------------------------------------
select pg_temp.ok(has_function_privilege('authenticated', 'game.boss_overview()', 'execute')
                  and not has_function_privilege('anon', 'game.boss_overview()', 'execute')
                  and not has_function_privilege('authenticated', 'game._boss_rotate()', 'execute')
                  and not has_function_privilege('authenticated', 'game.svc_boss_finalize(uuid)', 'execute')
                  and not has_table_privilege('authenticated', 'game.bounty_templates', 'select'), '18: istemci yalnızca okuma RPC''lerini çağırır');

select 'KATEDRAL TESTI TAMAM' as sonuc;
