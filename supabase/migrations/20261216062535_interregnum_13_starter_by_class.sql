-- Interregnum 13 · Başlangıç kuşanımı sınıfa göre.
--
-- 05_characters'taki game.character_create tek bir genel starter_items listesi veriyordu:
-- her sınıf aynı silahı alırdı. Burada yalnızca başlangıç eşyası döngüsü değişir:
--   * starter_items hâlâ düz dizi olabilir (herkese), ya da {"sovalye":[…], …} (sınıfa göre);
--   * starter_stacks {"iksir_can_kucuk":3} yığınlarını verir;
--   * starter_belt ["iksir_can_kucuk"] kemer yuvalarını (1, 2) doldurur.
-- Fonksiyonun geri kalanı 05'tekiyle aynıdır. CREATE OR REPLACE yetkileri korur.

insert into game.config (key, value, note) values
  ('starter_stacks', '{}', 'Yeni karaktere verilecek yığınlar: {"yığın_kimliği": adet}'),
  ('starter_belt',   '[]', 'Yeni karakterin İksir Kemeri yuvaları (en çok 2 iksir kimliği)')
on conflict (key) do nothing;

create or replace function game.character_create(p_name text, p_class game.class_id, p_stats jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid   uuid := auth.uid();
  v_name  text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_cls   game.classes;
  v_costs jsonb := game._cfg('point_buy_costs');
  v_bonus jsonb := game._cfg('class_bonus');
  v_spent integer := 0;
  v_st    jsonb := '{}'::jsonb;
  v_key   text;
  v_id    uuid;
  v_base  text;
  v_item  uuid;
  v_con   text;
  v_starter jsonb;
  v_qty   integer;
  v_pos   integer;
begin
  if v_uid is null then
    raise exception 'IG_AUTH: Önce giriş yapmalısın.' using errcode = 'P0001';
  end if;
  if not game._user_can_play(v_uid) then
    raise exception 'IG_LOCKED: Hesabın şu an oyuna giremiyor (onay, yasak ya da bakım).' using errcode = 'P0001';
  end if;
  if exists (select 1 from game.characters where user_id = v_uid) then
    raise exception 'IG_HAS_CHAR: Bu hesabın zaten bir karakteri var.' using errcode = 'P0001';
  end if;
  select * into v_cls from game.classes where id = p_class;
  if not found then
    raise exception 'IG_CLASS: Bilinmeyen sınıf.' using errcode = 'P0001';
  end if;
  if jsonb_typeof(p_stats) is distinct from 'object' then
    raise exception 'IG_STATS: Statlar {"str":…,"dex":…,…} biçiminde gönderilmeli.' using errcode = 'P0001';
  end if;
  foreach v_key in array array['str', 'dex', 'con', 'int', 'wis', 'cha'] loop
    if jsonb_typeof(p_stats -> v_key) is distinct from 'number' or not (v_costs ? (p_stats ->> v_key)) then
      raise exception 'IG_STATS: % için 8–15 arası bir tamsayı gir.', upper(v_key) using errcode = 'P0001';
    end if;
    v_spent := v_spent + (v_costs ->> (p_stats ->> v_key))::integer;
    v_st := v_st || jsonb_build_object(v_key, (p_stats ->> v_key)::integer);
  end loop;
  if v_spent > game._cfg_int('point_buy_budget') then
    raise exception 'IG_STATS: Puan bütçesi aşıldı (% / %).', v_spent, game._cfg_int('point_buy_budget') using errcode = 'P0001';
  end if;
  v_st := jsonb_set(v_st, array[v_cls.primary_stat::text],
                    to_jsonb((v_st ->> v_cls.primary_stat::text)::integer + (v_bonus ->> 0)::integer));
  v_st := jsonb_set(v_st, array[v_cls.secondary_stat::text],
                    to_jsonb((v_st ->> v_cls.secondary_stat::text)::integer + (v_bonus ->> 1)::integer));

  begin
    insert into game.characters (user_id, name, class_id, str, dex, con, int, wis, cha,
                                 energy, arena_tickets, dungeon_tickets)
    values (v_uid, v_name, p_class,
            (v_st ->> 'str')::smallint, (v_st ->> 'dex')::smallint, (v_st ->> 'con')::smallint,
            (v_st ->> 'int')::smallint, (v_st ->> 'wis')::smallint, (v_st ->> 'cha')::smallint,
            game._cfg_int('energy_max'), game._cfg_int('arena_ticket_max'), game._cfg_int('dungeon_ticket_max'))
    returning id into v_id;
  exception
    when unique_violation then
      get stacked diagnostics v_con = constraint_name;
      if v_con = 'characters_name_key' then
        raise exception 'IG_NAME_TAKEN: Bu isim alınmış.' using errcode = 'P0001';
      end if;
      raise exception 'IG_HAS_CHAR: Bu hesabın zaten bir karakteri var.' using errcode = 'P0001';
    when check_violation then
      raise exception 'IG_NAME: İsim 3–20 karakter olmalı; harf, boşluk, kesme, nokta ve tire kullanılabilir.' using errcode = 'P0001';
  end;

  insert into game.gambits (owner_id, context, rules) values (v_id, 'pve', '[]'), (v_id, 'pvp', '[]');

  -- Başlangıç kuşanımı: starter_items sınıf kimliğine göre {"sovalye":[…]} ya da düz dizi (herkese).
  v_starter := game._cfg('starter_items');
  if jsonb_typeof(v_starter) = 'object' then
    v_starter := v_starter -> p_class::text;
  end if;
  if jsonb_typeof(v_starter) = 'array' then
    for v_base in select jsonb_array_elements_text(v_starter) loop
      if exists (select 1 from game.item_bases where id = v_base) then
        v_item := game._roll_item(v_id, v_base, 'siradan', 1, 'baslangic');
        update game.items it set equipped = true, bound_at = now()
         where it.id = v_item
           and not exists (select 1 from game.items o where o.owner_id = v_id and o.slot = it.slot and o.equipped);
      end if;
    end loop;
  end if;

  -- Başlangıç yığınları (iksir vb.) ve kemer yuvaları.
  v_starter := game._cfg('starter_stacks');
  if jsonb_typeof(v_starter) = 'object' then
    for v_base, v_qty in select key, value::integer from jsonb_each_text(v_starter) loop
      if v_qty > 0 and exists (select 1 from game.stack_defs where id = v_base) then
        perform game._stack_add(v_id, v_base, v_qty);
      end if;
    end loop;
  end if;
  v_starter := game._cfg('starter_belt');
  if jsonb_typeof(v_starter) = 'array' then
    for v_base, v_pos in select value, ord::integer
                           from jsonb_array_elements_text(v_starter) with ordinality as t(value, ord)
                          where ord <= 2 loop
      if exists (select 1 from game.stack_defs where id = v_base and kind = 'iksir') then
        insert into game.belt (owner_id, pos, def_id) values (v_id, v_pos, v_base);
      end if;
    end loop;
  end if;

  return game.character_state();
end $$;

revoke execute on function game.character_create(text, game.class_id, jsonb) from public;
grant  execute on function game.character_create(text, game.class_id, jsonb) to authenticated;
