-- Interregnum 19 · Simyacı & Zırhçı Atölyesi: parçalama, kırılmayan yükseltme (+1..+5), tek affix yenileme,
-- rün / mühür soketleme ve rün üretimi.
--
-- DURUM: 2026-12-16 kullanıcı onayıyla canlıya uygulandı (Frankfurt, sürüm 20261216164724); işlevler, yetkiler ve RLS doğrulandı.
-- Yalnızca game şemasına dokunur (public/forum tabloları ve malikane-media kovası değil). Hiçbir tablo silinmez.
--
-- Kurallar (hepsi sunucuda, tek transaction; karakter satırı ve eşya satırları FOR UPDATE ile kilitlenir):
--   * Parçalama: kuşanılmamış, Kara Borsa'da olmayan eşyalar nadirliğe göre materyale dönüşür (en çok 20 eşya/çağrı).
--   * Yükseltme: +1'den +5'e; başarı şansı kademeyle düşer. BAŞARISIZLIKTA EŞYA ASLA KIRILMAZ/SİLİNMEZ: yalnızca
--     harcanan altın ve materyal gider. Seviye bonusu savaşta game._combatant ile (anlık görüntüye) eklenir;
--     savaş motoru değişmez (docs/battle-engine.md).
--   * Yenileme: oyuncunun seçtiği TEK affix, aynı slot/nadirlik havuzundan yeniden zarlanır (diğer affix'ler kalır).
--   * Soket: yalnızca Kadim / Yadigâr eşyalar (items_socket_chk). Rün takmak eskisini yok eder.
--   * Rün üretimi: tarif (altın + materyal) ile rün yığını üretilir.

-- ---------------------------------------------------------------------------
-- Ayarlar
-- ---------------------------------------------------------------------------
insert into game.config (key, value, note) values
  ('upgrade_table',
   '{"1":{"chance":100,"gold":60,"mats":{"main":3}},
     "2":{"chance":85,"gold":120,"mats":{"main":5,"okult_tozu":1}},
     "3":{"chance":70,"gold":220,"mats":{"main":7,"okult_tozu":2,"pirinc_disli":1}},
     "4":{"chance":55,"gold":400,"mats":{"main":10,"okult_tozu":3,"pirinc_disli":2}},
     "5":{"chance":40,"gold":700,"mats":{"main":14,"okult_tozu":5,"pirinc_disli":3}}}',
   'Atölye yükseltme: hedef seviye → başarı yüzdesi, taban altın, materyaller ("main" = eşyanın slotuna göre ana materyal)'),
  ('upgrade_gold_mult', '{"siradan":1,"islenmis":1.5,"nadir":2.5,"kadim":4,"yadigar":6}', 'Yükseltme altın çarpanı (nadirliğe göre)'),
  ('reroll_cost',
   '{"islenmis":{"gold":80,"mats":{"okult_tozu":1}},
     "nadir":{"gold":200,"mats":{"okult_tozu":2,"pirinc_disli":1}},
     "kadim":{"gold":450,"mats":{"okult_tozu":3,"pirinc_disli":2}},
     "yadigar":{"gold":900,"mats":{"okult_tozu":5,"pirinc_disli":3}}}',
   'Atölye: tek affix yenileme bedeli (nadirliğe göre; Sıradan eşyada affix yoktur)'),
  ('socket_cost', '{"gold":150,"mats":{"pirinc_disli":1}}', 'Atölye: rün / mühür soketleme bedeli'),
  ('rune_recipes',
   '{"run_isabet":{"gold":120,"mats":{"okult_tozu":3,"pirinc_disli":2}},
     "run_zirh":{"gold":120,"mats":{"okult_tozu":3,"demir_parcasi":6}},
     "run_kan":{"gold":200,"mats":{"okult_tozu":4,"kemik_tozu":6}},
     "run_ates":{"gold":200,"mats":{"okult_tozu":4,"pirinc_disli":3}},
     "run_zehir":{"gold":200,"mats":{"okult_tozu":4,"deri_parcasi":6}}}',
   'Atölye: rün üretim tarifleri (altın + materyal)'),
  ('salvage_yield',
   '{"siradan":{"main":[1,2]},
     "islenmis":{"main":[2,3],"okult_tozu":[1,1]},
     "nadir":{"main":[3,5],"okult_tozu":[1,2],"pirinc_disli":[1,1]},
     "kadim":{"main":[5,8],"okult_tozu":[2,4],"pirinc_disli":[1,3],"kemik_tozu":[1,3]},
     "yadigar":{"main":[8,12],"okult_tozu":[4,6],"pirinc_disli":[3,5],"kemik_tozu":[2,4]}}',
   'Atölye: parçalama verimi (nadirliğe göre materyal aralıkları; "main" = slotun ana materyali)'),
  ('salvage_max_batch', '20', 'Tek parçalama çağrısında en çok eşya')
on conflict (key) do nothing;

-- Temel rün / mühür seti (migrasyon 14'te üç tane vardı; iki tane daha)
insert into game.stack_defs (id, kind, name, description, effect, rarity, max_stack) values
  ('run_ates',  'run', 'Alev Mührü',  'Soketlendiğinde her isabete 1d4 ateş ekler.',  '{"dmg_dice":"1d4","type":"ates"}',  'nadir', 99),
  ('run_zehir', 'run', 'Zehir Mührü', 'Soketlendiğinde her isabete 1d4 zehir ekler.', '{"dmg_dice":"1d4","type":"zehir"}', 'nadir', 99)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Yardımcılar
-- ---------------------------------------------------------------------------
-- Slotun ana zanaat materyali.
create function game._item_main_mat(p_slot game.equip_slot) returns text
language sql immutable set search_path = '' as $$
  select case when p_slot in ('ana_silah', 'yan_el', 'govde', 'baslik') then 'demir_parcasi'
              when p_slot in ('eldiven', 'cizme', 'pelerin', 'iksir_kemeri') then 'deri_parcasi'
              else 'pirinc_disli' end
$$;

-- Yükseltme seviyesinin savaş bonusu (affix biçiminde). İstemci aynı kuralı src/ui/items.js'te yansıtır.
--   ana silah / silah niteliğindeki yan el: isabet ceil(u/2)    gövde ve kalkan: AC ceil(u/3)
--   başlık, çizme: inisiyatif ceil(u/2)   eldiven: delme ceil(u/3)   pelerin: kurtarma ceil(u/2)
--   yüzük: yetenek zarı ceil(u/2)         cep saati, iksir kemeri: iksir etkisi %5 × u
create function game._upgrade_affixes(p_slot game.equip_slot, p_is_shield boolean, p_u integer) returns jsonb
language sql immutable set search_path = '' as $$
  select case
    when coalesce(p_u, 0) <= 0 then '[]'::jsonb
    when p_slot = 'ana_silah' or (p_slot = 'yan_el' and not coalesce(p_is_shield, false))
      then jsonb_build_array(jsonb_build_object('id', 'hit_p', 'v', (p_u + 1) / 2))
    when p_slot = 'govde' or (p_slot = 'yan_el' and coalesce(p_is_shield, false))
      then jsonb_build_array(jsonb_build_object('id', 'ac_p', 'v', (p_u + 2) / 3))
    when p_slot in ('baslik', 'cizme') then jsonb_build_array(jsonb_build_object('id', 'init_p', 'v', (p_u + 1) / 2))
    when p_slot = 'eldiven' then jsonb_build_array(jsonb_build_object('id', 'pierce_p', 'v', (p_u + 2) / 3))
    when p_slot = 'pelerin' then jsonb_build_array(jsonb_build_object('id', 'save_p', 'v', (p_u + 1) / 2))
    when p_slot = 'yuzuk' then jsonb_build_array(jsonb_build_object('id', 'skill_p', 'v', (p_u + 1) / 2))
    else jsonb_build_array(jsonb_build_object('id', 'potion_pct', 'v', 5 * p_u))
  end
$$;

-- Savaş anlık görüntüsü: yükseltme bonusu affix listesine eklenir (migrasyon 06'daki işlevin tek satır farkı).
create or replace function game._combatant(p_char uuid, p_context text) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  return (
    select jsonb_build_object(
      'type', 'karakter', 'id', ch.id, 'name', ch.name, 'class', ch.class_id, 'level', ch.level,
      'stats', jsonb_build_object('str', ch.str, 'dex', ch.dex, 'con', ch.con,
                                  'int', ch.int, 'wis', ch.wis, 'cha', ch.cha),
      'hit_die', cl.hit_die,
      'passive', cl.passive_key,
      'abilities', coalesce((
        select jsonb_agg(jsonb_build_object('id', a.id, 'cooldown', a.cooldown, 'effect', a.effect)
                         order by a.sort, a.id)
          from game.abilities a
         where a.class_id = ch.class_id and a.unlock_level <= ch.level), '[]'::jsonb),
      'items', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', i.id, 'slot', i.slot, 'rarity', i.rarity, 'upgrade', i.upgrade,
                 'affixes', i.affixes || game._upgrade_affixes(i.slot, b.is_shield, i.upgrade), 'legendary', lp.rule_key, 'socket', sd.effect,
                 'base', jsonb_build_object('id', b.id, 'armor_weight', b.armor_weight, 'base_ac', b.base_ac,
                                            'is_shield', b.is_shield, 'damage_dice', b.damage_dice,
                                            'damage_stat', b.damage_stat, 'two_handed', b.two_handed))
                 order by i.slot)
          from game.items i
          join game.item_bases b on b.id = i.base_id
          left join game.legendary_passives lp on lp.id = i.legendary_id
          left join game.stack_defs sd on sd.id = i.socket_id
         where i.owner_id = ch.id and i.equipped), '[]'::jsonb),
      'gambit', coalesce((select g.rules from game.gambits g
                           where g.owner_id = ch.id and g.context = p_context), '[]'::jsonb),
      'belt', coalesce((
        select jsonb_agg(jsonb_build_object('pos', bl.pos, 'id', bl.def_id,
                                            'qty', coalesce(st.qty, 0), 'effect', d.effect)
                         order by bl.pos)
          from game.belt bl
          join game.stack_defs d on d.id = bl.def_id
          left join game.stacks st on st.owner_id = bl.owner_id and st.def_id = bl.def_id
         where bl.owner_id = ch.id
           and exists (select 1 from game.items k
                        where k.owner_id = ch.id and k.equipped and k.slot = 'iksir_kemeri')), '[]'::jsonb),
      'guild', (select jsonb_build_object('kutuphane', gu.lv_kutuphane, 'mahzen', gu.lv_mahzen,
                                          'savas_odasi', gu.lv_savas_odasi)
                  from game.guild_members m join game.guilds gu on gu.id = m.guild_id
                 where m.char_id = ch.id))
      from game.characters ch
      join game.classes cl on cl.id = ch.class_id
     where ch.id = p_char);
end $$;

-- Bedeli çözer: {"main":3,"okult_tozu":1} → {"demir_parcasi":3,"okult_tozu":1}
create function game._resolve_mats(p_mats jsonb, p_slot game.equip_slot) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(case when m.key = 'main' then game._item_main_mat(p_slot) else m.key end, m.value::integer), '{}'::jsonb)
    from jsonb_each_text(coalesce(p_mats, '{}'::jsonb)) m
$$;

-- Malzemeleri düşer (yetersizse IG_STACK ile bütün işlem geri alınır).
create function game._take_mats(p_char uuid, p_mats jsonb) returns void
language plpgsql set search_path = '' as $$
declare m record;
begin
  for m in select key, value::integer as qty from jsonb_each_text(p_mats) order by key loop
    perform game._stack_take(p_char, m.key, m.qty);
  end loop;
end $$;

-- Atölye eşyası: çağıranın, Kara Borsa'da olmayan eşyası; satır kilitlenir.
create function game._workshop_item(p_char uuid, p_item uuid) returns game.items
language plpgsql set search_path = '' as $$
declare v_it game.items;
begin
  select * into v_it from game.items where id = p_item and owner_id = p_char for update;
  if not found then
    raise exception 'IG_ITEM: Eşya bulunamadı.' using errcode = 'P0001';
  end if;
  if v_it.listed then
    raise exception 'IG_LISTED: Kara Borsa''daki eşyaya atölyede dokunulamaz.' using errcode = 'P0001';
  end if;
  return v_it;
end $$;

-- ---------------------------------------------------------------------------
-- İstemci RPC'leri
-- ---------------------------------------------------------------------------
-- Atölye özeti: altın, materyal ve rün bakiyesi, tüm tarifeler (ham ganimet tabloları değil).
create function game.workshop_overview() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_me game.characters;
begin
  v_me := game._me(false);
  return jsonb_build_object(
    'gold', v_me.gold,
    'materials', coalesce((select jsonb_agg(jsonb_build_object('id', s.def_id, 'qty', s.qty) order by s.def_id)
                             from game.stacks s join game.stack_defs d on d.id = s.def_id
                            where s.owner_id = v_me.id and d.kind = 'materyal'), '[]'::jsonb),
    'runes', coalesce((select jsonb_agg(jsonb_build_object('id', s.def_id, 'qty', s.qty) order by s.def_id)
                         from game.stacks s join game.stack_defs d on d.id = s.def_id
                        where s.owner_id = v_me.id and d.kind = 'run'), '[]'::jsonb),
    'upgrade_table', game._cfg('upgrade_table'),
    'upgrade_gold_mult', game._cfg('upgrade_gold_mult'),
    'reroll_cost', game._cfg('reroll_cost'),
    'socket_cost', game._cfg('socket_cost'),
    'rune_recipes', game._cfg('rune_recipes'),
    'salvage_yield', game._cfg('salvage_yield'),
    'salvage_max_batch', game._cfg_int('salvage_max_batch'));
end $$;

-- Yükseltme: seviye +1 (en çok +5). Başarısızlıkta altın/materyal gider, eşya aynen kalır.
create function game.item_upgrade(p_item uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me    game.characters;
  v_it    game.items;
  v_row   jsonb;
  v_to    integer;
  v_gold  bigint;
  v_chance numeric;
  v_ok    boolean;
begin
  v_me := game._me();
  v_it := game._workshop_item(v_me.id, p_item);
  if v_it.upgrade >= 5 then
    raise exception 'IG_UPGRADE: Eşya zaten +5.' using errcode = 'P0001';
  end if;
  v_to := v_it.upgrade + 1;
  v_row := game._cfg('upgrade_table') -> v_to::text;
  v_chance := (v_row ->> 'chance')::numeric;
  v_gold := ceil((v_row ->> 'gold')::numeric * coalesce((game._cfg('upgrade_gold_mult') ->> v_it.rarity::text)::numeric, 1));
  perform game._gold(v_me.id, -v_gold, 'atolye_yukseltme', v_it.id);
  perform game._take_mats(v_me.id, game._resolve_mats(v_row -> 'mats', v_it.slot));
  v_ok := game._rand() * 100 < v_chance;
  if v_ok then
    update game.items set upgrade = v_to where id = v_it.id;
  end if;
  return jsonb_build_object('success', v_ok, 'upgrade', case when v_ok then v_to else v_it.upgrade end,
                            'chance', v_chance, 'gold_spent', v_gold,
                            'gold', (select gold from game.characters where id = v_me.id));
end $$;

-- Tek affix yenileme: p_index (0 tabanlı) yalnızca o affix'i havuzdan yeniden zarlar; diğerleri aynı kalır.
create function game.item_reroll(p_item uuid, p_index integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me    game.characters;
  v_it    game.items;
  v_cost  jsonb;
  v_n     integer;
  v_other text[];
  v_new   jsonb;
  v_old   jsonb;
begin
  v_me := game._me();
  v_it := game._workshop_item(v_me.id, p_item);
  v_n := jsonb_array_length(v_it.affixes);
  if v_n = 0 then
    raise exception 'IG_AFFIX: Bu eşyada yenilenecek özellik yok.' using errcode = 'P0001';
  end if;
  if p_index is null or p_index < 0 or p_index >= v_n then
    raise exception 'IG_AFFIX: Geçersiz özellik seçimi.' using errcode = 'P0001';
  end if;
  v_cost := game._cfg('reroll_cost') -> v_it.rarity::text;
  if v_cost is null then
    raise exception 'IG_AFFIX: Bu eşya yenilenemez.' using errcode = 'P0001';
  end if;
  perform game._gold(v_me.id, -(v_cost ->> 'gold')::bigint, 'atolye_yenileme', v_it.id);
  perform game._take_mats(v_me.id, v_cost -> 'mats');
  v_old := v_it.affixes -> p_index;
  select coalesce(array_agg(a.value ->> 'id'), '{}') into v_other
    from jsonb_array_elements(v_it.affixes) with ordinality a(value, ord) where a.ord - 1 <> p_index;
  v_new := game._roll_affixes(v_it.slot, v_it.rarity, 1, v_other) -> 0;
  if v_new is null then
    raise exception 'IG_AFFIX: Havuzda uygun özellik kalmadı.' using errcode = 'P0001';
  end if;
  update game.items set affixes = jsonb_set(affixes, array[p_index::text], v_new) where id = v_it.id;
  return jsonb_build_object('index', p_index, 'old', v_old, 'new', v_new,
                            'gold', (select gold from game.characters where id = v_me.id));
end $$;

-- Rün / mühür soketleme (yalnızca Kadim ve Yadigâr). Eski rün yok olur.
create function game.item_socket(p_item uuid, p_rune text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me   game.characters;
  v_it   game.items;
  v_cost jsonb := game._cfg('socket_cost');
begin
  v_me := game._me();
  v_it := game._workshop_item(v_me.id, p_item);
  if v_it.rarity not in ('kadim', 'yadigar') then
    raise exception 'IG_SOCKET: Yalnızca Kadim ve Yadigâr eşyalarda soket vardır.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from game.stack_defs d where d.id = p_rune and d.kind = 'run') then
    raise exception 'IG_SOCKET: Bu bir rün / mühür değil.' using errcode = 'P0001';
  end if;
  perform game._stack_take(v_me.id, p_rune, 1);
  perform game._gold(v_me.id, -(v_cost ->> 'gold')::bigint, 'atolye_soket', v_it.id);
  perform game._take_mats(v_me.id, v_cost -> 'mats');
  update game.items set socket_id = p_rune where id = v_it.id;
  return jsonb_build_object('socket', p_rune, 'replaced', v_it.socket_id,
                            'gold', (select gold from game.characters where id = v_me.id));
end $$;

-- Rün üretimi (tarif: altın + materyal).
create function game.rune_craft(p_rune text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me game.characters;
  v_rec jsonb := game._cfg('rune_recipes') -> p_rune;
  v_qty integer;
begin
  v_me := game._me();
  if v_rec is null then
    raise exception 'IG_RUNE: Bu rünün tarifi yok.' using errcode = 'P0001';
  end if;
  perform game._gold(v_me.id, -(v_rec ->> 'gold')::bigint, 'atolye_run', null);
  perform game._take_mats(v_me.id, v_rec -> 'mats');
  v_qty := game._stack_add(v_me.id, p_rune, 1);
  return jsonb_build_object('rune', p_rune, 'qty', v_qty, 'gold', (select gold from game.characters where id = v_me.id));
end $$;

-- Parçalama: kuşanılmamış eşyalar materyale dönüşür (rün takılıysa geri verilir; yükseltme başına ek ana materyal).
create function game.item_salvage(p_items uuid[]) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_me    game.characters;
  v_it    game.items;
  v_id    uuid;
  v_ids   uuid[];
  v_y     jsonb;
  v_k     record;
  v_main  text;
  v_gain  jsonb := '{}'::jsonb;
  v_q     integer;
  v_n     integer := 0;
begin
  v_me := game._me();
  select coalesce(array_agg(distinct x order by x), '{}') into v_ids from unnest(coalesce(p_items, '{}')) x;
  if cardinality(v_ids) = 0 then
    raise exception 'IG_SALVAGE: Parçalanacak eşya seçilmedi.' using errcode = 'P0001';
  end if;
  if cardinality(v_ids) > game._cfg_int('salvage_max_batch') then
    raise exception 'IG_SALVAGE: Tek seferde en çok % eşya parçalanabilir.', game._cfg_int('salvage_max_batch') using errcode = 'P0001';
  end if;
  foreach v_id in array v_ids loop
    v_it := game._workshop_item(v_me.id, v_id);
    if v_it.equipped then
      raise exception 'IG_SALVAGE: Kuşanılı eşya parçalanamaz; önce çıkar.' using errcode = 'P0001';
    end if;
    v_y := game._cfg('salvage_yield') -> v_it.rarity::text;
    v_main := game._item_main_mat(v_it.slot);
    for v_k in select key, value from jsonb_each(coalesce(v_y, '{}'::jsonb)) loop
      v_q := game._rand_int((v_k.value ->> 0)::integer, (v_k.value ->> 1)::integer);
      v_gain := jsonb_set(v_gain, array[case when v_k.key = 'main' then v_main else v_k.key end],
        to_jsonb(coalesce((v_gain ->> case when v_k.key = 'main' then v_main else v_k.key end)::integer, 0) + v_q));
    end loop;
    if v_it.upgrade > 0 then
      v_gain := jsonb_set(v_gain, array[v_main], to_jsonb(coalesce((v_gain ->> v_main)::integer, 0) + v_it.upgrade));
    end if;
    if v_it.socket_id is not null then
      v_gain := jsonb_set(v_gain, array[v_it.socket_id], to_jsonb(coalesce((v_gain ->> v_it.socket_id)::integer, 0) + 1));
    end if;
    delete from game.items where id = v_it.id;
    v_n := v_n + 1;
  end loop;
  for v_k in select key, value::integer as qty from jsonb_each_text(v_gain) order by key loop
    perform game._stack_add(v_me.id, v_k.key, v_k.qty);
  end loop;
  return jsonb_build_object('salvaged', v_n,
    'gained', coalesce((select jsonb_agg(jsonb_build_object('id', g.key, 'qty', g.value::integer) order by g.key)
                          from jsonb_each_text(v_gain) g), '[]'::jsonb));
end $$;

-- ---------------------------------------------------------------------------
-- Yetkiler
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema game from public;
grant execute on function
  game.workshop_overview(),
  game.item_upgrade(uuid),
  game.item_reroll(uuid, integer),
  game.item_socket(uuid, text),
  game.rune_craft(text),
  game.item_salvage(uuid[])
to authenticated;
