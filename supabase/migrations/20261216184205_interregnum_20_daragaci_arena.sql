-- Interregnum 20 · Darağacı Meydanı (PvP Arena): genel bakış, rakip önerisi, düello geçmişi, tekrar sınırı,
-- tembel sezon kapanışı ve Lord yükselişi duyurusu.
--
-- DURUM: 2026-12-16 kullanıcı onayıyla canlıya uygulandı (Frankfurt, sürüm 20261216184205); işlevler, yetkiler ve tetikleyici doğrulandı.
-- Yalnızca game şemasına dokunur (public/forum tabloları ve malikane-media kovası değil). Hiçbir tablo silinmez.
--
-- Zaten var olanlar (migrasyon 03/05/06/09): Arena bileti (2 saatte 1, en çok 6), arena_seasons / arena_ratings,
-- Elo (K=32) ile Şeref Puanı, 5 lig, game._arena_apply, svc_arena_season_close (Lord + Tellal), arena_opponents,
-- arena_leaderboard ve svc_battle_start/commit içinde 'arena' dalı (iki taraf da kendi 'pvp' Taktik Planıyla,
-- savunan da güncel kuşanılı eşyalarıyla anlık görüntüye girer; savaş motoru TS'te sunucuda çözülür).
-- Bu migrasyon şunları ekler:
--   * arena_overview()      : Şeref, lig, sıra, bilet, sezon sonu, lig eşikleri.
--   * arena_opponents()     : (yenilendi) kazanç/kayıp önizlemesi + aynı rakibe kalan hak; her çağrı yeni 3 aday (reroll).
--   * arena_history(), arena_duel(): saldırı/savunma geçmişi ve iki taraf için okunur d20 günlüğü.
--   * Aynı rakibe 24 saatte en çok 3 saldırı (Şeref çiftçiliğini keser); tetikleyici, bilet harcamasını da geri alır.
--   * Süresi dolan sezon, arena_overview/arena_opponents çağrılınca kapanır (Lord + ödül + Tellal duyurusu).
--   * Bir savaşçı Lord Ligi'ne ilk kez yükselince Şehir Tellalı duyurusu (_arena_apply yenilendi).

insert into game.config (key, value, note) values
  ('arena_repeat_limit', '3',  'Aynı rakibe, pencere içinde en çok saldırı sayısı'),
  ('arena_repeat_hours', '24', 'Aynı rakip sınırının pencere uzunluğu (saat)')
on conflict (key) do nothing;

update game.config
   set value = '{"avci":{"gold":100},"muhafiz":{"gold":250},"yargic":{"gold":500},"lord":{"gold":1000}}',
       updated_at = now()
 where key = 'arena_season_rewards' and value = '{}'::jsonb;

-- ---------------------------------------------------------------------------
-- Yardımcılar
-- ---------------------------------------------------------------------------
-- Süresi dolmuş açık sezon varsa kapatır (başka işlem önce kapattıysa sessizce geçer).
create function game._arena_rollover() returns void
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from game.arena_seasons where status = 'acik' and ends_at <= now()) then
    begin
      perform game.svc_arena_season_close(false);
    exception when sqlstate 'P0001' then
      null;
    end;
  end if;
end $$;

-- Elo beklentisine göre (kazanırsa, kaybederse) Şeref farkı.
create function game._arena_elo_preview(p_mine integer, p_theirs integer, out gain integer, out loss integer)
language sql immutable set search_path = '' as $$
  select round(game._cfg_num('arena_elo_k') * (1 - 1 / (1 + power(10::numeric, (p_theirs - p_mine) / 400.0))))::integer,
         round(game._cfg_num('arena_elo_k') * (1 / (1 + power(10::numeric, (p_theirs - p_mine) / 400.0))))::integer
$$;

-- Aynı rakibe pencere içindeki saldırı sayısı.
create function game._arena_recent_hits(p_attacker uuid, p_defender uuid) returns integer
language sql stable set search_path = '' as $$
  select count(*)::integer from game.battles b
   where b.kind = 'arena' and b.attacker_id = p_attacker and b.defender_id = p_defender
     and b.created_at > now() - make_interval(hours => game._cfg_int('arena_repeat_hours'))
$$;

-- Tekrar sınırı: bilet harcaması aynı transaction'da olduğundan hata onu da geri alır.
create function game._arena_repeat_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.kind = 'arena' and new.defender_id is not null
     and game._arena_recent_hits(new.attacker_id, new.defender_id) >= game._cfg_int('arena_repeat_limit') then
    raise exception 'IG_ARENA_REPEAT: Bu rakibe son % saatte en çok % kez meydan okuyabilirsin.',
      game._cfg_int('arena_repeat_hours'), game._cfg_int('arena_repeat_limit') using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger battles_arena_repeat before insert on game.battles
  for each row execute function game._arena_repeat_guard();

-- ---------------------------------------------------------------------------
-- _arena_apply: migrasyon 09'daki gövde + Lord Ligi'ne yükseliş duyurusu
-- ---------------------------------------------------------------------------
create or replace function game._arena_apply(p_attacker uuid, p_defender uuid, p_result game.battle_result,
                                             p_battle uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_season integer := game._arena_season();
  v_start  integer := game._cfg_int('arena_honor_start');
  v_k      numeric := game._cfg_num('arena_elo_k');
  v_ra     integer;
  v_rd     integer;
  v_la     game.league;
  v_na     game.league;
  v_s      numeric;
  v_delta  integer;
  v_gold   bigint := 0;
  v_name   text;
begin
  if p_defender is null then
    return '{}'::jsonb;
  end if;
  insert into game.arena_ratings (season_id, char_id, honor)
  values (v_season, p_attacker, v_start), (v_season, p_defender, v_start)
  on conflict do nothing;
  perform 1 from game.arena_ratings
   where season_id = v_season and char_id in (p_attacker, p_defender)
   order by char_id for update;
  select honor, league into v_ra, v_la from game.arena_ratings where season_id = v_season and char_id = p_attacker;
  select honor into v_rd from game.arena_ratings where season_id = v_season and char_id = p_defender;

  v_s := case p_result when 'zafer' then 1 when 'beraberlik' then 0.5 else 0 end;
  v_delta := round(v_k * (v_s - 1 / (1 + power(10::numeric, (v_rd - v_ra) / 400.0))));

  update game.arena_ratings
     set honor = greatest(0, honor + v_delta),
         wins = wins + (v_s = 1)::integer, losses = losses + (v_s = 0)::integer, draws = draws + (v_s = 0.5)::integer,
         league = game._league_for(greatest(0, honor + v_delta)), updated_at = now()
   where season_id = v_season and char_id = p_attacker
  returning league into v_na;
  update game.arena_ratings
     set honor = greatest(0, honor - v_delta),
         wins = wins + (v_s = 0)::integer, losses = losses + (v_s = 1)::integer, draws = draws + (v_s = 0.5)::integer,
         league = game._league_for(greatest(0, honor - v_delta)), updated_at = now()
   where season_id = v_season and char_id = p_defender;

  if v_s = 1 then
    v_gold := game._cfg_int('arena_win_gold');
    perform game._gold(p_attacker, v_gold, 'arena_zafer', p_battle);
  end if;

  if v_na = 'lord' and v_la <> 'lord' then
    select ch.name into v_name from game.characters ch where ch.id = p_attacker;
    perform game._tellal_announce('arena_lordu', 'yukselis-s' || v_season || '-' || p_attacker,
      left('Şehir Tellalı · Darağacı Meydanı''nda yeni bir Lord yükseliyor: ' || v_name, 90),
      format(E'[b]%s fermanıdır.[/b]\n\nDarağacı Meydanı''nda kan hiç durmuyor: [b]%s[/b], Şeref Ligi''nin zirvesine, Lord sırasına çıktı. Tahtı geri almak isteyen varsa meydan hâlâ açık.\n\n[i]Interregnum''dan Şehir Tellalı bildirir.[/i]',
             coalesce(game._cfg_text('era_label'), 'Interregnum'), v_name));
  end if;

  return jsonb_build_object('season', v_season, 'honor_delta', v_delta,
                            'honor', greatest(0, v_ra + v_delta), 'gold', v_gold);
end $$;

-- ---------------------------------------------------------------------------
-- İstemci RPC'leri
-- ---------------------------------------------------------------------------
create function game.arena_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me     game.characters;
  v_season game.arena_seasons;
  v_r      game.arena_ratings;
  v_t      record;
  v_max    integer := game._cfg_int('arena_ticket_max');
  v_secs   integer := game._cfg_int('arena_ticket_seconds');
  v_start  integer := game._cfg_int('arena_honor_start');
  v_honor  integer;
  v_league game.league;
  v_rank   integer;
  v_min    jsonb := game._cfg('arena_league_min');
  v_next   text;
  v_lord   uuid;
begin
  v_me := game._me(false);
  perform game._arena_rollover();
  select * into v_season from game.arena_seasons where id = game._arena_season();
  select * into v_r from game.arena_ratings where season_id = v_season.id and char_id = v_me.id;
  v_honor := coalesce(v_r.honor, v_start);
  v_league := coalesce(v_r.league, game._league_for(v_start));
  if v_r.char_id is not null then
    select count(*) + 1 into v_rank from game.arena_ratings x
     where x.season_id = v_season.id
       and (x.honor, x.wins, -extract(epoch from x.updated_at)) > (v_r.honor, v_r.wins, -extract(epoch from v_r.updated_at));
  end if;
  select * into v_t from game._regen(v_me.arena_tickets, v_me.arena_at, v_max, v_secs);
  v_next := case v_league when 'serseri' then 'avci' when 'avci' then 'muhafiz' when 'muhafiz' then 'yargic'
                          when 'yargic' then 'lord' else null end;
  select s.lord_char into v_lord from game.arena_seasons s where s.status = 'kapandi' order by s.id desc limit 1;
  return jsonb_build_object(
    'season', jsonb_build_object('id', v_season.id, 'ends_at', v_season.ends_at),
    'honor', v_honor, 'league', v_league, 'league_name', game._league_name(v_league),
    'next_league', v_next, 'next_league_name', case when v_next is not null then game._league_name(v_next::game.league) end,
    'next_league_at', case when v_next is not null then (v_min ->> v_next)::integer end,
    'wins', coalesce(v_r.wins, 0), 'losses', coalesce(v_r.losses, 0), 'draws', coalesce(v_r.draws, 0),
    'rank', v_rank,
    'tickets', v_t.val, 'ticket_max', v_max, 'ticket_seconds', v_secs,
    'next_ticket_at', case when v_t.val < v_max then v_t.at + make_interval(secs => v_secs) end,
    'leagues', jsonb_build_array(
      jsonb_build_object('id', 'serseri', 'name', 'Sokak Serserisi', 'min', 0),
      jsonb_build_object('id', 'avci', 'name', 'Avcı', 'min', (v_min ->> 'avci')::integer),
      jsonb_build_object('id', 'muhafiz', 'name', 'Muhafız', 'min', (v_min ->> 'muhafiz')::integer),
      jsonb_build_object('id', 'yargic', 'name', 'Yargıç', 'min', (v_min ->> 'yargic')::integer),
      jsonb_build_object('id', 'lord', 'name', 'Lord', 'min', (v_min ->> 'lord')::integer)),
    'win_gold', game._cfg_int('arena_win_gold'),
    'lord_min_matches', game._cfg_int('arena_lord_min_matches'),
    'repeat_limit', game._cfg_int('arena_repeat_limit'), 'repeat_hours', game._cfg_int('arena_repeat_hours'),
    'is_lord', v_lord = v_me.id,
    'rewards', coalesce(game._cfg('arena_season_rewards'), '{}'::jsonb));
end $$;

-- Yakın Şeref puanlı 3 rakip (her çağrı yeni bir seçim: "Yenile"). Kazanç/kayıp Elo önizlemesi dahil.
create or replace function game.arena_opponents() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me game.characters; v_season integer; v_start integer := game._cfg_int('arena_honor_start'); v_mine integer;
  v_limit integer := game._cfg_int('arena_repeat_limit');
begin
  v_me := game._me(false);
  perform game._arena_rollover();
  v_season := game._arena_season();
  select r.honor into v_mine from game.arena_ratings r where r.season_id = v_season and r.char_id = v_me.id;
  v_mine := coalesce(v_mine, v_start);
  return coalesce((
    select jsonb_agg(x.j)
      from (select jsonb_build_object(
                     'char_id', cand.id, 'name', cand.name, 'class', cand.class_id,
                     'level', cand.level, 'honor', cand.honor,
                     'league', game._league_name(cand.league), 'league_id', cand.league,
                     'wins', cand.wins, 'losses', cand.losses,
                     'gain', (game._arena_elo_preview(v_mine, cand.honor)).gain,
                     'loss', (game._arena_elo_preview(v_mine, cand.honor)).loss,
                     'hits_left', greatest(0, v_limit - game._arena_recent_hits(v_me.id, cand.id))) as j
              from (select ch.id, ch.name, ch.class_id, ch.level,
                           coalesce(r.honor, v_start) as honor, coalesce(r.league, 'serseri') as league,
                           coalesce(r.wins, 0) as wins, coalesce(r.losses, 0) as losses
                      from game.characters ch
                      left join game.arena_ratings r on r.season_id = v_season and r.char_id = ch.id
                     where ch.id <> v_me.id and game._user_can_play(ch.user_id)
                       and game._arena_recent_hits(v_me.id, ch.id) < v_limit
                     order by abs(coalesce(r.honor, v_start) - v_mine), ch.id
                     limit game._cfg_int('arena_opponent_pool')) cand
             order by game._rand()
             limit 3) x), '[]'::jsonb);
end $$;

-- Düello geçmişi: hem saldırdığım hem bana yapılan bitmiş arena savaşları (benim açımdan sonuç).
create function game.arena_history(p_limit integer default 30) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me(false);
  return coalesce((
    select jsonb_agg(x.j order by x.created_at desc)
      from (select b.created_at,
                   jsonb_build_object(
                     'id', b.id,
                     'role', case when b.attacker_id = v_me.id then 'saldiri' else 'savunma' end,
                     'result', case when b.attacker_id = v_me.id then b.result::text
                                    when b.result = 'zafer' then 'yenilgi'
                                    when b.result = 'yenilgi' then 'zafer' else b.result::text end,
                     'opponent', jsonb_build_object('char_id', o.id, 'name', coalesce(o.name, 'Bilinmeyen'),
                                                    'class', o.class_id, 'level', o.level),
                     'honor_delta', case when b.attacker_id = v_me.id then (b.rewards ->> 'honor_delta')::integer
                                         else -(b.rewards ->> 'honor_delta')::integer end,
                     'gold', case when b.attacker_id = v_me.id then coalesce((b.rewards ->> 'gold')::bigint, 0) else 0 end,
                     'turns', b.turns, 'created_at', b.created_at) as j
              from game.battles b
              left join game.characters o
                on o.id = case when b.attacker_id = v_me.id then b.defender_id else b.attacker_id end
             where b.kind = 'arena' and b.status = 'bitti'
               and (b.attacker_id = v_me.id or b.defender_id = v_me.id)
             order by b.created_at desc
             limit greatest(1, least(coalesce(p_limit, 30), 100))) x), '[]'::jsonb);
end $$;

-- Tek düellonun okunur d20 günlüğü (yalnızca katılımcılar; ham anlık görüntü / Taktik Planı sızmaz).
create function game.arena_duel(p_battle uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_me game.characters; v_b game.battles;
begin
  v_me := game._me(false);
  select * into v_b from game.battles
   where id = p_battle and kind = 'arena' and status = 'bitti'
     and (attacker_id = v_me.id or defender_id = v_me.id);
  if not found then
    raise exception 'IG_DUEL: Düello bulunamadı.' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'id', v_b.id,
    'role', case when v_b.attacker_id = v_me.id then 'saldiri' else 'savunma' end,
    'result', case when v_b.attacker_id = v_me.id then v_b.result::text
                   when v_b.result = 'zafer' then 'yenilgi'
                   when v_b.result = 'yenilgi' then 'zafer' else v_b.result::text end,
    'attacker', jsonb_build_object('name', v_b.snapshot #>> '{attacker,name}', 'class', v_b.snapshot #>> '{attacker,class}',
                                   'level', (v_b.snapshot #>> '{attacker,level}')::integer),
    'defender', jsonb_build_object('name', v_b.snapshot #>> '{defender,name}', 'class', v_b.snapshot #>> '{defender,class}',
                                   'level', (v_b.snapshot #>> '{defender,level}')::integer),
    'honor_delta', case when v_b.attacker_id = v_me.id then (v_b.rewards ->> 'honor_delta')::integer
                        else -(v_b.rewards ->> 'honor_delta')::integer end,
    'turns', v_b.turns, 'created_at', v_b.created_at, 'log', v_b.log);
end $$;

-- ---------------------------------------------------------------------------
-- Yetkiler
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema game from public;
grant execute on function
  game.arena_overview(),
  game.arena_opponents(),
  game.arena_history(integer),
  game.arena_duel(uuid)
to authenticated;
