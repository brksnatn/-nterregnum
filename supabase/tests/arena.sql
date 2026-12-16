-- YALNIZCA YEREL TEST İÇİN (ig_seed). Canlıya ASLA uygulanmaz.
-- Migrasyon 20: Darağacı Meydanı (genel bakış, rakipler, geçmiş, düello günlüğü, tekrar sınırı, Lord, sezon).
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
set client_min_messages = notice;
\set u1 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
\set u2 'aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
\set u3 'aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3'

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
  (:'u1', 'ar_a', 'member', true, false, '{}'), (:'u2', 'ar_b', 'member', true, false, '{}'),
  (:'u3', 'ar_c', 'member', true, false, '{}');
select pg_temp.login(:'u1');
set role authenticated;
select game.character_create('Meydancı', 'sovalye', '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}') \g /dev/null
select pg_temp.login(:'u2');
select game.character_create('Cellat', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
select pg_temp.login(:'u3');
select game.character_create('Seyirci', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
reset role;
select id as c1 from game.characters where user_id = :'u1' \gset
select id as c2 from game.characters where user_id = :'u2' \gset
select id as c3 from game.characters where user_id = :'u3' \gset
-- Sınav havuzunu küçük tut: yalnızca bu üç karakter rakip adayı olsun.
update game.characters set arena_tickets = 6, arena_at = now() where id in (:'c1', :'c2', :'c3');

-- 1 · Genel bakış ---------------------------------------------------------------
select pg_temp.login(:'u1');
set role authenticated;
select game.arena_overview() as o0 \gset
reset role;
select pg_temp.ok((:'o0'::jsonb ->> 'honor')::int = 1000 and (:'o0'::jsonb ->> 'league') = 'serseri'
                  and (:'o0'::jsonb ->> 'league_name') = 'Sokak Serserisi', '20: başlangıç Şeref 1000, Sokak Serserisi');
select pg_temp.ok((:'o0'::jsonb ->> 'tickets')::int = 6 and (:'o0'::jsonb ->> 'ticket_max')::int = 6, '20: 6 arena bileti');
select pg_temp.ok(jsonb_array_length(:'o0'::jsonb -> 'leagues') = 5 and (:'o0'::jsonb #>> '{leagues,4,name}') = 'Lord'
                  and (:'o0'::jsonb ->> 'next_league') = 'avci' and (:'o0'::jsonb ->> 'next_league_at')::int = 1100, '20: 5 lig + sıradaki lig eşiği');
select pg_temp.ok((:'o0'::jsonb ->> 'rank') is null, '20: maç yapmayan oyuncunun sırası yok');

-- 2 · Rakipler (reroll) -----------------------------------------------------------
set role authenticated;
select game.arena_opponents() as op \gset
reset role;
select pg_temp.ok(jsonb_array_length(:'op'::jsonb) between 1 and 3 and not (:'op'::jsonb::text like '%' || :'c1' || '%'),
                  '20: en çok 3 rakip, kendisi yok');
select pg_temp.ok((:'op'::jsonb #>> '{0,gain}')::int + (:'op'::jsonb #>> '{0,loss}')::int = 32
                  and (:'op'::jsonb #>> '{0,hits_left}')::int = 3, '20: Elo kazanç+kayıp = K (32), 3 hak');

-- 3 · Düello: savunmanın ve saldırının kaydı ---------------------------------------
set role service_role;
select (game.svc_battle_start(:'u1', 'arena', null, 'gambit', :'c2') ->> 'battle_id')::uuid as b1 \gset
reset role;
select pg_temp.ok((select arena_tickets from game.characters where id = :'c1') = 5, '20: düello 1 bilet harcadı');
set role service_role;
select game.svc_battle_commit(:'b1', 0, '{}',
  '[{"olay":"basla","msg":"Düello başlar"},{"olay":"tur","msg":"1. tur"},{"olay":"bitis","msg":"Meydancı kazandı"}]', 3, 'zafer') as r1 \gset
reset role;
select pg_temp.ok((:'r1'::jsonb #>> '{rewards,honor_delta}')::int = 16, '20: eşit puanlı Elo galibiyeti +16');
select pg_temp.ok((select honor from game.arena_ratings where char_id = :'c1' and season_id = game._arena_season()) = 1016
                  and (select honor from game.arena_ratings where char_id = :'c2' and season_id = game._arena_season()) = 984, '20: Şeref iki tarafta güncellendi');

select pg_temp.login(:'u1');
set role authenticated;
select game.arena_history(10) as h1 \gset
select game.arena_duel(:'b1') as d1 \gset
reset role;
select pg_temp.ok(jsonb_array_length(:'h1'::jsonb) = 1 and (:'h1'::jsonb #>> '{0,role}') = 'saldiri'
                  and (:'h1'::jsonb #>> '{0,result}') = 'zafer' and (:'h1'::jsonb #>> '{0,honor_delta}')::int = 16
                  and (:'h1'::jsonb #>> '{0,opponent,name}') = 'Cellat', '20: saldıranın geçmişi');
select pg_temp.ok(jsonb_array_length(:'d1'::jsonb -> 'log') = 3 and not (:'d1'::jsonb ? 'snapshot'), '20: düello günlüğü var, anlık görüntü sızmıyor');
select pg_temp.login(:'u2');
set role authenticated;
select game.arena_history(10) as h2 \gset
select game.arena_duel(:'b1') as d2 \gset
reset role;
select pg_temp.ok((:'h2'::jsonb #>> '{0,role}') = 'savunma' and (:'h2'::jsonb #>> '{0,result}') = 'yenilgi'
                  and (:'h2'::jsonb #>> '{0,honor_delta}')::int = -16 and (:'h2'::jsonb #>> '{0,opponent,name}') = 'Meydancı', '20: savunanın geçmişi (yenilgi, -16)');
select pg_temp.ok((:'d2'::jsonb ->> 'result') = 'yenilgi' and jsonb_array_length(:'d2'::jsonb -> 'log') = 3, '20: savunan da günlüğü okur');
select pg_temp.login(:'u3');
set role authenticated;
select pg_temp.expect(format($$select game.arena_duel(%L)$$, :'b1'), 'IG_DUEL');
select pg_temp.ok(jsonb_array_length(game.arena_history(10)) = 0, '20: üçüncü kişinin geçmişi boş');
reset role;

-- 4 · Aynı rakibe tekrar sınırı --------------------------------------------------------
do $t$
declare v_b uuid; v_u text := 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1'; v_c2 uuid := (select id from game.characters where name = 'Cellat');
begin
  for i in 1..2 loop
    v_b := (game.svc_battle_start(v_u::uuid, 'arena', null, 'gambit', v_c2) ->> 'battle_id')::uuid;
    perform game.svc_battle_commit(v_b, 0, '{}', '[]', 3, 'yenilgi');
  end loop;
end $t$;
select pg_temp.ok((select count(*) from game.battles where kind = 'arena' and attacker_id = :'c1') = 3, '20: 3 düello kaydı');
update game.characters set arena_tickets = 4 where id = :'c1';
set role service_role;
select pg_temp.expect(format($$select game.svc_battle_start(%L, 'arena', null, 'gambit', %L)$$, :'u1', :'c2'), 'IG_ARENA_REPEAT');
reset role;
select pg_temp.ok((select arena_tickets from game.characters where id = :'c1') = 4, '20: reddedilen düello bilet harcamadı');
select pg_temp.login(:'u1');
set role authenticated;
select game.arena_opponents() as op2 \gset
reset role;
select pg_temp.ok(not (:'op2'::jsonb::text like '%' || :'c2' || '%'), '20: sınırı dolan rakip öneride çıkmaz');
set role service_role;
select (game.svc_battle_start(:'u1', 'arena', null, 'gambit', :'c3') ->> 'battle_id')::uuid as b4 \gset
select game.svc_battle_commit(:'b4', 0, '{}', '[]', 3, 'beraberlik') \g /dev/null
reset role;
select pg_temp.ok((select count(*) from game.battles where kind = 'arena' and status = 'bitti') = 4, '20: başka rakibe düello serbest');

-- 5 · Lord Ligi'ne yükseliş duyurusu --------------------------------------------------
update game.arena_ratings set honor = 1595, league = 'yargic' where char_id = :'c1' and season_id = game._arena_season();
update game.arena_ratings set honor = 1595 where char_id = :'c3' and season_id = game._arena_season();
update game.characters set arena_tickets = 6 where id = :'c1';
set role service_role;
select (game.svc_battle_start(:'u1', 'arena', null, 'gambit', :'c3') ->> 'battle_id')::uuid as b5 \gset
select game.svc_battle_commit(:'b5', 0, '{}', '[]', 3, 'zafer') \g /dev/null
reset role;
select pg_temp.ok((select league from game.arena_ratings where char_id = :'c1' and season_id = game._arena_season()) = 'lord', '20: Lord Ligine çıkıldı');
select pg_temp.ok((select count(*) from game.announcements where kind = 'arena_lordu' and ref like 'yukselis-%') = 1, '20: Lord yükselişi Tellala düştü (tek)');

-- 6 · Süresi dolan sezon kendiliğinden kapanır ------------------------------------------
update game.config set value = '1' where key = 'arena_lord_min_matches';
update game.arena_seasons set ends_at = now() - interval '1 minute', starts_at = now() - interval '8 days' where status = 'acik';
select max(id) as old_season from game.arena_seasons \gset
select pg_temp.login(:'u2');
set role authenticated;
select game.arena_overview() as o2 \gset
reset role;
select pg_temp.ok((select status from game.arena_seasons where id = :'old_season') = 'kapandi'
                  and (select count(*) from game.arena_seasons where status = 'acik') = 1, '20: eski sezon kapandı, yenisi açıldı');
select pg_temp.ok((select lord_char from game.arena_seasons where id = :'old_season') = :'c1', '20: sezon Lordu zirvedeki oyuncu');
select pg_temp.ok((select count(*) from game.announcements where kind = 'arena_lordu' and ref = 'sezon-' || :'old_season') = 1, '20: sezon Lordu duyurusu');
select pg_temp.ok((:'o2'::jsonb ->> 'honor')::int = round(1000 + ((select honor from game.arena_ratings where season_id = :'old_season' and char_id = :'c2') - 1000) / 2.0)::int and (:'o2'::jsonb #>> '{season,id}')::int > :'old_season'::int, '20: yeni sezonda Şeref yarıya çekildi');

-- 7 · Yetkiler ----------------------------------------------------------------------
select pg_temp.ok(has_function_privilege('authenticated', 'game.arena_overview()', 'execute')
                  and has_function_privilege('authenticated', 'game.arena_history(integer)', 'execute')
                  and has_function_privilege('authenticated', 'game.arena_duel(uuid)', 'execute')
                  and not has_function_privilege('anon', 'game.arena_overview()', 'execute')
                  and not has_function_privilege('authenticated', 'game._arena_rollover()', 'execute')
                  and not has_function_privilege('authenticated', 'game._arena_apply(uuid, uuid, game.battle_result, uuid)', 'execute'), '20: yetkiler');
\echo ARENA TESTI TAMAM
