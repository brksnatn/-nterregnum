-- YALNIZCA YEREL TEST İÇİN (ig_seed). Canlıya ASLA uygulanmaz.
-- Migrasyon 22: Cemiyet Konakları (liste/genel bakış, bina etkileri, baskın, savaş zinciri, forum köprüsü).
\set ON_ERROR_STOP 1
\set QUIET 1
\pset pager off
set client_min_messages = notice;
\set u1 'ccccccc1-cccc-4ccc-8ccc-ccccccccccc1'
\set u2 'ccccccc2-cccc-4ccc-8ccc-ccccccccccc2'
\set u3 'ccccccc3-cccc-4ccc-8ccc-ccccccccccc3'
\set u4 'ccccccc4-cccc-4ccc-8ccc-ccccccccccc4'
\set u5 'ccccccc5-cccc-4ccc-8ccc-ccccccccccc5'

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

insert into auth.users (id) values (:'u1'), (:'u2'), (:'u3'), (:'u4'), (:'u5');
insert into public.profiles (id, handle, role, is_confirmed, is_suspended, earned_badges) values
  (:'u1', 'cm_a', 'member', true, false, '{}'), (:'u2', 'cm_b', 'member', true, false, '{}'),
  (:'u3', 'cm_c', 'member', true, false, '{}'), (:'u4', 'cm_d', 'member', true, false, '{}'),
  (:'u5', 'cm_e', 'member', true, false, '{}');
select pg_temp.login(:'u1'); set role authenticated;
select game.character_create('Üstat Alp', 'sovalye', '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}') \g /dev/null
select pg_temp.login(:'u2');
select game.character_create('Kâhya Bora', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
select pg_temp.login(:'u3');
select game.character_create('Çırak Can', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
select pg_temp.login(:'u4');
select game.character_create('Rakip Dağ', 'sovalye', '{"str":15,"dex":14,"con":13,"int":12,"wis":10,"cha":8}') \g /dev/null
select pg_temp.login(:'u5');
select game.character_create('Rakip Ela', 'silahsor', '{"str":10,"dex":15,"con":14,"int":12,"wis":13,"cha":8}') \g /dev/null
reset role;
select id as c1 from game.characters where user_id = :'u1' \gset
select id as c2 from game.characters where user_id = :'u2' \gset
select id as c3 from game.characters where user_id = :'u3' \gset
select id as c4 from game.characters where user_id = :'u4' \gset
select id as c5 from game.characters where user_id = :'u5' \gset
update game.characters set level = 12, gold = 20000 where id = :'c1';
update game.characters set level = 10, gold = 5000 where id = :'c2';
update game.characters set level = 11, gold = 5000 where id = :'c3';
update game.characters set level = 14, gold = 20000 where id = :'c4';
update game.characters set level = 10, gold = 5000 where id = :'c5';

-- 1 · Kurma, başvuru, liste ----------------------------------------------------
select pg_temp.login(:'u1'); set role authenticated;
select game.guild_browse() as b0 \gset
select pg_temp.ok((:'b0'::jsonb -> 'found' ->> 'level')::int = 10 and (:'b0'::jsonb ->> 'in_guild')::boolean = false, '22: liste: kurma şartı ve üyelik durumu');
select (game.guild_create('Kuzgun Divanı', 'KZG', 'Karanlığın bekçileri') ->> 'guild_id') as ga \gset
select pg_temp.login(:'u4');
select (game.guild_create('Kızıl Gölge', 'KGL', 'Kızıl yemin') ->> 'guild_id') as gb \gset
select pg_temp.login(:'u2');
select game.guild_apply(:'ga', 'Katılmak istiyorum') \g /dev/null
select game.guild_browse('kuzgun') as b1 \gset
select pg_temp.ok((:'b1'::jsonb ->> 'total')::int = 1
                  and (:'b1'::jsonb #>> '{guilds,0,applied}')::boolean = true
                  and (:'b1'::jsonb #>> '{guilds,0,capacity}')::int = 10, '22: liste arama, başvuru işareti, kapasite 10');
select pg_temp.login(:'u3');
select game.guild_apply(:'ga', 'Ben de') \g /dev/null
select pg_temp.login(:'u5');
select game.guild_apply(:'gb', 'Ela') \g /dev/null
select pg_temp.login(:'u1');
select pg_temp.ok((game.guild_overview() -> 'applications') @> '[{"name":"Kâhya Bora"}]'::jsonb, '22: Üstat başvuruları görür');
select game.guild_decide(:'c2', true) \g /dev/null
select game.guild_decide(:'c3', true) \g /dev/null
select game.guild_set_rank(:'c2', 'kahya') \g /dev/null
select pg_temp.login(:'u4');
select game.guild_decide(:'c5', true) \g /dev/null

-- 2 · Genel bakış, binalar, bağış, yükseltme -------------------------------------
select pg_temp.login(:'u1');
select game.guild_overview() as o1 \gset
select pg_temp.ok((:'o1'::jsonb #>> '{guild,members}')::int = 3 and (:'o1'::jsonb ->> 'my_rank') = 'ustat'
                  and jsonb_array_length(:'o1'::jsonb -> 'buildings') = 4, '22: genel bakış: üye sayısı, rütbe, 4 bina');
select pg_temp.ok((:'o1'::jsonb #>> '{bonuses,reroll_cap}')::int = 0 and (:'o1'::jsonb #>> '{buildings,3,effect}') like '%Sv.1 gerekir%',
                  '22: bina sıfırken bonus yok, Savaş Odası uyarısı var');
select pg_temp.login(:'u3');
select pg_temp.ok((game.guild_overview() -> 'applications') = '[]'::jsonb and (game.guild_overview() -> 'ledger') = '[]'::jsonb,
                  '22: Çırak başvuru ve kasa defterini görmez');
select game.guild_deposit(3000) \g /dev/null
select pg_temp.login(:'u1');
select game.guild_deposit(9000) \g /dev/null
select pg_temp.ok((game.guild_overview() #>> '{guild,treasury}')::int = 12000, '22: kasa bağışları toplandı');
select game.guild_upgrade('konak') \g /dev/null
select game.guild_upgrade('konak') \g /dev/null
select game.guild_upgrade('savas_odasi') \g /dev/null
select game.guild_upgrade('kutuphane') \g /dev/null
select game.guild_upgrade('mahzen') \g /dev/null
select game.guild_overview() as o2 \gset
select pg_temp.ok((:'o2'::jsonb #>> '{guild,capacity}')::int = 14, '22: Ana Konak 2 seviye → kapasite 14');
select pg_temp.ok((:'o2'::jsonb #>> '{bonuses,reroll_cap}')::int = 1 and (:'o2'::jsonb #>> '{bonuses,potion_pct}')::int = 3
                  and (:'o2'::jsonb #>> '{bonuses,xp_pct}')::numeric = 2 and (:'o2'::jsonb #>> '{bonuses,watch_pct}')::int = 1,
                  '22: Kütüphane XP+2, yeniden atış 1; Mahzen iksir +3, nöbet +1');
reset role;
update game.guilds set treasury = 0 where id = :'ga'::uuid;
select pg_temp.login(:'u1'); set role authenticated;
select pg_temp.expect($$select game.guild_upgrade('mahzen')$$, 'IG_TREASURY');
reset role;
update game.guilds set treasury = 6000 where id = :'ga'::uuid;
select pg_temp.login(:'u1'); set role authenticated;
select pg_temp.login(:'u3');
select pg_temp.expect($$select game.guild_upgrade('konak')$$, 'IG_RANK');

-- Savaş snapshot'ında bina etkileri
reset role;
select pg_temp.ok((game._combatant(:'c1', 'pve') -> 'guild' ->> 'potion_pct')::int = 3
                  and (game._combatant(:'c1', 'pve') -> 'guild' ->> 'reroll')::int = 1, '22: _combatant guild: potion_pct 3, reroll 1');
insert into game.guild_weekly_use (char_id, week_start, rerolls) values (:'c1', game._guild_week(), 1);
select pg_temp.ok((game._combatant(:'c1', 'pve') -> 'guild' ->> 'reroll')::int = 0, '22: haftalık yeniden atış kullanılınca 0');
delete from game.guild_weekly_use where char_id = :'c1';

-- 3 · Forum diplomasi konusu ---------------------------------------------------------
insert into public.topics (id, room_id, author_id, title)
values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc', 'sehir-tellali', :'u2', 'Kuzgun Divanı Diplomasi');
select pg_temp.login(:'u2'); set role authenticated;
select pg_temp.ok(game.guild_topic_candidates() @> '[{"title":"Kuzgun Divanı Diplomasi"}]'::jsonb, '22: Kâhya konu adaylarını görür');
select game.guild_link_topic('cccccccc-cccc-4ccc-8ccc-cccccccccccc') \g /dev/null
select pg_temp.login(:'u3');
select pg_temp.ok(game.guild_topic_candidates() = '[]'::jsonb, '22: Çırak konu adayı alamaz');
select pg_temp.login(:'u1');
select pg_temp.ok((game.guild_overview() #>> '{guild,forum_topic,title}') = 'Kuzgun Divanı Diplomasi', '22: genel bakış forum konusunu gösterir');

-- 4 · Baskın ---------------------------------------------------------------------------------
select game.guild_raid_overview() as r0 \gset
select pg_temp.ok((:'r0'::jsonb #>> '{raid,max_floor}')::int = 6 and (:'r0'::jsonb #>> '{raid,hp}')::int = 600
                  and (:'r0'::jsonb #>> '{raid,floor}')::int = 1 and (:'r0'::jsonb ->> 'can_attack')::boolean,
                  '22: baskın: Savaş Odası Sv.1 → 6 kat, kat 1 canı 600 (3 üye, taban 5)');
select (:'r0'::jsonb #>> '{raid,id}') as raid \gset
reset role;
select pg_temp.expect(format('select game.svc_battle_start(%L, ''baskin'', %L, ''gambit'', null, ''t'')', :'u5', :'raid'), 'IG_SAVAS_ODASI');
select pg_temp.expect(format('select game.svc_battle_start(%L, ''baskin'', %L, ''gambit'', null, ''t'')', :'u4', :'raid'), 'IG_SAVAS_ODASI');
select game.svc_battle_start(:'u1', 'baskin', :'raid', 'gambit', null, 't') as s1 \gset
select pg_temp.ok((:'s1'::jsonb #>> '{snapshot,context,boss,hp}')::int = 600 and (:'s1'::jsonb ->> 'kind') = 'baskin'
                  and (:'s1'::jsonb #>> '{snapshot,context,boss,name}') like '%Kat 1', '22: baskın savaşı başladı, ortak can anlık görüntüde');
select (:'s1'::jsonb ->> 'battle_id') as b1 \gset
select pg_temp.expect(format('select game.svc_battle_start(%L, ''baskin'', %L, ''gambit'', null, ''t'')', :'u1', :'raid'), 'IG_BATTLE_OPEN');
select game.svc_battle_commit(:'b1'::uuid, 0, '{}'::jsonb, '[]'::jsonb, 3, 'yenilgi', 250, '[]'::jsonb) as k1 \gset
select pg_temp.ok((:'k1'::jsonb #>> '{rewards,applied}')::int = 250 and (:'k1'::jsonb #>> '{rewards,boss_hp}')::int = 350, '22: baskın hasarı kat canından düştü (600 → 350)');
select pg_temp.ok((select (state ->> 'hp')::int from game.guild_raids where id = :'raid'::uuid) = 350, '22: baskın durumu güncellendi');
-- Günlük sınır (3)
select game.svc_battle_start(:'u1', 'baskin', :'raid', 'gambit', null, 't') ->> 'battle_id' as b2 \gset
select game.svc_battle_commit(:'b2'::uuid, 0, '{}'::jsonb, '[]'::jsonb, 3, 'yenilgi', 100, '[]'::jsonb) \g /dev/null
select game.svc_battle_start(:'u1', 'baskin', :'raid', 'gambit', null, 't') ->> 'battle_id' as b3 \gset
select game.svc_battle_commit(:'b3'::uuid, 0, '{}'::jsonb, '[]'::jsonb, 3, 'yenilgi', 100, '[]'::jsonb) \g /dev/null
select pg_temp.expect(format('select game.svc_battle_start(%L, ''baskin'', %L, ''gambit'', null, ''t'')', :'u1', :'raid'), 'IG_RAID_DAILY');
-- Kat temizleme: ikinci üye 150 can bırakır, öldürücü vuruş
select game.svc_battle_start(:'u2', 'baskin', :'raid', 'gambit', null, 't') ->> 'battle_id' as b4 \gset
select treasury as t0 from game.guilds where id = :'ga'::uuid \gset
select gold as g2_0 from game.characters where id = :'c2' \gset
select game.svc_battle_commit(:'b4'::uuid, 0, '{}'::jsonb, '[]'::jsonb, 3, 'zafer', 99999, '[]'::jsonb) as k4 \gset
select pg_temp.ok((:'k4'::jsonb #>> '{rewards,floor_cleared}')::boolean and (:'k4'::jsonb #>> '{rewards,applied}')::int = 150,
                  '22: kat temizlendi, uygulanan hasar kalan canla sınırlı (150)');
select pg_temp.ok((select treasury from game.guilds where id = :'ga'::uuid) - :'t0'::bigint = round(600 * 1.05)::bigint, '22: kat ödülü kasaya girdi (Savaş Odası +%5)');
select pg_temp.ok((select gold from game.characters where id = :'c2') - :'g2_0'::bigint = round(round(600 * 1.05) * 0.1), '22: katılımcı ödülü dağıtıldı');
select pg_temp.ok((select floor_reached from game.guild_raids where id = :'raid'::uuid) = 1
                  and (select (state ->> 'hp')::int from game.guild_raids where id = :'raid'::uuid) = 900, '22: kat 2 canı 900 (1800 × 5/10)');
select pg_temp.login(:'u2'); set role authenticated;
select game.guild_raid_overview() as r1 \gset
select pg_temp.ok((:'r1'::jsonb #>> '{raid,floor}')::int = 2 and (:'r1'::jsonb #>> '{mine,hits}')::int = 1
                  and (:'r1'::jsonb #>> '{leaderboard,0,name}') = 'Üstat Alp', '22: baskın sıralaması ve kişisel vuruşlar');
reset role;
-- Süresi dolmuş baskına saldırılamaz
update game.guild_raids set week_start = week_start - 7 where id = :'raid'::uuid;
select pg_temp.expect(format('select game.svc_battle_start(%L, ''baskin'', %L, ''gambit'', null, ''t'')', :'u3', :'raid'), 'IG_RAID');
update game.guild_raids set week_start = week_start + 7 where id = :'raid'::uuid;

-- 5 · Savaş ---------------------------------------------------------------------------------------------
update game.guilds set lv_savas_odasi = 1, lv_konak = 1 where id = :'gb'::uuid;
select pg_temp.login(:'u3'); set role authenticated;
select pg_temp.expect(format('select game.guild_war_declare(%L)', :'gb'), 'IG_RANK');
select pg_temp.login(:'u1');
select pg_temp.expect(format('select game.guild_war_declare(%L)', :'ga'), 'IG_TARGET');
select (game.guild_war_declare(:'gb') ->> 'war_id') as war \gset
select pg_temp.expect(format('select game.guild_war_declare(%L)', :'gb'), 'IG_WAR_ACTIVE');
select game.guild_war_overview() as w0 \gset
select pg_temp.ok((:'w0'::jsonb #>> '{war,status}') = 'hazirlik' and (:'w0'::jsonb ->> 'roster_cap')::int = 6
                  and (:'w0'::jsonb #>> '{war,attacker,tag}') = 'KZG', '22: savaş ilan edildi, hazırlıkta, kadro sınırı 6');
select pg_temp.ok((extract(epoch from ((:'w0'::jsonb #>> '{war,starts_at}')::timestamptz - (:'w0'::jsonb #>> '{war,declared_at}')::timestamptz)) / 3600)::int = 12,
                  '22: hazırlık süresi 12 saat');
select game.guild_war_join() \g /dev/null
select pg_temp.expect($$select game.guild_war_join()$$, 'IG_WAR_ROSTER');
select pg_temp.login(:'u2'); select game.guild_war_join() \g /dev/null
select pg_temp.login(:'u3'); select game.guild_war_join() \g /dev/null
select game.guild_war_leave() \g /dev/null
select pg_temp.expect($$select game.guild_war_leave()$$, 'IG_WAR_PREP');
select game.guild_war_join() \g /dev/null
select pg_temp.login(:'u4'); select game.guild_war_join() \g /dev/null
select pg_temp.login(:'u5'); select game.guild_war_join() \g /dev/null
reset role;
select pg_temp.expect(format('select game.svc_war_next(%L, %L, ''t'')', :'u1', :'war'), 'IG_WAR_PREP');
select pg_temp.expect(format('select game.svc_war_next(%L, %L, ''t'')', gen_random_uuid(), :'war'), 'IG_WAR:');
update game.guild_wars set starts_at = declared_at where id = :'war'::uuid;
select pg_temp.login(:'u2'); set role authenticated;
select pg_temp.expect(format('select game.guild_war_join()'), 'IG_WAR_PREP');
reset role;

-- Zincir: A kadro (Sv.10 Bora, Sv.11 Can, Sv.12 Alp); B kadro (Sv.10 Ela, Sv.14 Dağ).
select game.svc_war_next(:'u1', :'war', 't') as m1 \gset
select pg_temp.ok((:'m1'::jsonb #>> '{snapshot,attacker,name}') = 'Kâhya Bora' and (:'m1'::jsonb #>> '{snapshot,defender,name}') = 'Rakip Ela'
                  and (:'m1'::jsonb -> 'snapshot' -> 'attacker' ->> 'start_hp') is null, '22: 1. maç: en düşük seviyeler karşılaşır, can taşımı yok');
select (:'m1'::jsonb ->> 'battle_id') as mb1 \gset
select game.svc_war_next(:'u1', :'war', 't') as m1b \gset
select pg_temp.ok((:'m1b'::jsonb ->> 'battle_id') = :'mb1', '22: yarım kalan maç aynı savaşı yeniden verir');
-- A kazanır: kalan can 7 taşınır
select game.svc_battle_commit(:'mb1'::uuid, 0,
   '{"view":{"A":{"can":7},"D":{"can":0}}}'::jsonb, '[{"tur":1,"olay":"tur","msg":"x"}]'::jsonb, 3, 'zafer', 10, '[]'::jsonb) \g /dev/null
select game.svc_war_next(:'u1', :'war', 't') as m2 \gset
select pg_temp.ok((:'m2'::jsonb #>> '{snapshot,attacker,name}') = 'Kâhya Bora' and (:'m2'::jsonb #>> '{snapshot,defender,name}') = 'Rakip Dağ'
                  and (:'m2'::jsonb #>> '{snapshot,attacker,start_hp}')::int = 7, '22: kazanan kalan canıyla (7) sıradaki rakibe çıkar');
select (:'m2'::jsonb ->> 'battle_id') as mb2 \gset
-- A kaybeder: Dağ 20 canla kalır; sıradaki A savaşçısı Çırak Can
select game.svc_battle_commit(:'mb2'::uuid, 0,
   '{"view":{"A":{"can":0},"D":{"can":20}}}'::jsonb, '[]'::jsonb, 4, 'yenilgi', 5, '[]'::jsonb) \g /dev/null
select game.svc_war_next(:'u1', :'war', 't') as m3 \gset
select pg_temp.ok((:'m3'::jsonb #>> '{snapshot,attacker,name}') = 'Çırak Can' and (:'m3'::jsonb #>> '{snapshot,defender,name}') = 'Rakip Dağ'
                  and (:'m3'::jsonb #>> '{snapshot,defender,start_hp}')::int = 20, '22: yenilenin yerine sıradaki gelir; savunan 20 canla sürer');
select (:'m3'::jsonb ->> 'battle_id') as mb3 \gset
select game.svc_battle_commit(:'mb3'::uuid, 0, '{"view":{"A":{"can":0},"D":{"can":9}}}'::jsonb, '[]'::jsonb, 4, 'yenilgi', 5, '[]'::jsonb) \g /dev/null
select game.svc_war_next(:'u1', :'war', 't') as m4 \gset
select pg_temp.ok((:'m4'::jsonb #>> '{snapshot,attacker,name}') = 'Üstat Alp' and (:'m4'::jsonb #>> '{snapshot,defender,start_hp}')::int = 9, '22: son A savaşçısı (Sv.12) 9 canlı Dağ ile');
select t as t1 from (select treasury as t from game.guilds where id = :'gb'::uuid) x \gset
select gold as g4_0 from game.characters where id = :'c4' \gset
select game.svc_battle_commit((:'m4'::jsonb ->> 'battle_id')::uuid, 0, '{"view":{"A":{"can":0},"D":{"can":4}}}'::jsonb, '[]'::jsonb, 4, 'yenilgi', 5, '[]'::jsonb) \g /dev/null
select game.svc_war_next(:'u2', :'war', 't') as fin \gset
select pg_temp.ok((:'fin'::jsonb ->> 'done')::boolean and (:'fin'::jsonb #>> '{war,status}') = 'bitti'
                  and (:'fin'::jsonb #>> '{war,winner_guild}') = :'gb', '22: A kadrosu tükendi → savunan cemiyet kazandı');
select pg_temp.ok((select treasury from game.guilds where id = :'gb'::uuid) - :'t1'::bigint = round(4000 * 1.05)::bigint, '22: galip kasa ödülü (Savaş Odası Sv.1 +%5)');
select pg_temp.ok((select gold from game.characters where id = :'c4') - :'g4_0'::bigint = round(round(4000 * 1.05) * 0.1), '22: galip kadro üyesine ödül');
select pg_temp.ok((select count(*) from game.guild_war_matches where war_id = :'war'::uuid and winner_char is not null) = 4, '22: 4 maç kayıtlı, kazananlar işlendi');
select pg_temp.ok((select count(*) from game.announcements where kind = 'cemiyet_savasi' and ref = :'war') = 1, '22: Tellal duyurusu kuyruğa alındı');
select pg_temp.ok((select title from game.announcements where kind = 'cemiyet_savasi' and ref = :'war') like '%Kızıl Gölge%', '22: duyuru başlığı galibi içerir');
select game.svc_war_next(:'u1', :'war', 't') as again \gset
select pg_temp.ok((:'again'::jsonb ->> 'done')::boolean, '22: biten savaş tekrar çağrılırsa done döner');
-- Arşivlenmiş günlük ve doğrudan erişim
select pg_temp.login(:'u1'); set role authenticated;
select id as mid1 from game.guild_war_matches where war_id = :'war'::uuid and round = 1 \gset
select pg_temp.ok((game.guild_war_match_log(:'mid1'::bigint) ->> 'result') = 'zafer'
                  and jsonb_array_length(game.guild_war_match_log(:'mid1'::bigint) -> 'log') = 1, '22: savaş günlüğü arşivden okunur');
select game.guild_war_overview() as w1 \gset
select pg_temp.ok(jsonb_array_length(:'w1'::jsonb #> '{war,matches}') = 4 and (:'w1'::jsonb #>> '{war,summary,wins_a}')::int = 1
                  and (:'w1'::jsonb #>> '{war,summary,wins_d}')::int = 3 and jsonb_array_length(:'w1'::jsonb -> 'history') = 1, '22: savaş özeti: 4 maç, skor 1-3, geçmiş');
select pg_temp.login(:'u5');
select pg_temp.ok(game.guild_war_match_log(:'mid1'::bigint) ->> 'result' = 'zafer', '22: rakip cemiyet de arşivi okuyabilir');
reset role;
-- Açık PvE savaşı olan savaşçı, savaşa çağrılınca ödülsüz kapatılır; Ela'nın savaşı yeni bir savaşta
insert into game.guild_wars (attacker_guild, defender_guild, declared_by, starts_at, declared_at)
  values (:'gb', :'ga', :'c4', now(), now() - interval '1 hour') returning id as war2 \gset
insert into game.guild_war_roster (war_id, char_id, guild_id) values (:'war2', :'c5', :'gb'), (:'war2', :'c3', :'ga');
select game.svc_battle_start(:'u5', 'kontrat', (select id from game.contract_defs where is_active order by min_level limit 1), 'canli', null, 't') ->> 'battle_id' as open5 \gset
select game.svc_war_next(:'u4', :'war2', 't') as w2m \gset
select pg_temp.ok((select status from game.battles where id = :'open5'::uuid) = 'bitti' and (select result from game.battles where id = :'open5'::uuid) = 'kacis',
                  '22: savaşa çağrılan karakterin açık PvE savaşı kapatıldı');
-- Boş kadro: savunan boşsa saldıran kazanır
select game.svc_battle_commit((:'w2m'::jsonb ->> 'battle_id')::uuid, 0, '{"view":{"A":{"can":5},"D":{"can":0}}}'::jsonb, '[]'::jsonb, 3, 'zafer', 1, '[]'::jsonb) \g /dev/null
select game.svc_war_next(:'u4', :'war2', 't') as fin2 \gset
select pg_temp.ok((:'fin2'::jsonb #>> '{war,winner_guild}') = :'gb', '22: savunan kadro tükenince saldıran kazandı (2. savaş)');
\echo CEMIYET TESTI TAMAM
