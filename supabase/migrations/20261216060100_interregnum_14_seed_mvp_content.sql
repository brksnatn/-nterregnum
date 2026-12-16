-- Interregnum 14 · MVP başlangıç içeriği (ilk geçiş sayıları).
--
-- Yalnızca VERİ: şema değişmez. Sınır Başkenti'nde seviye 1–10 arasını oynanabilir kılar:
--   6 sınıf x 3 yetenek, iksir / materyal / rün, seviye 1–10 eşya tabanları, affix havuzu,
--   6 Yadigâr pasifi, ganimet tabloları, 11 düşman, 9 kontrat, Katedral Mahzeni 1–5. katlar,
--   sınıfa göre başlangıç kuşanımı ve Gece Nöbeti materyal tablosu.
-- JSON alanlarının anlamı docs/engine-contract.md'dedir (motor onu uygular).
--
-- Sayılar ilk geçiştir: motor yazıldıktan sonra simülasyonla Adım 3'te (Ekonomi & Seviye
-- Denge Tablosu) yeniden dengelenir. Kimlikler kalıcıdır; yalnızca sayılar değişir.

-- ---------------------------------------------------------------------------
-- Yığınlar: iksir, materyal, rün
-- ---------------------------------------------------------------------------
insert into game.stack_defs (id, kind, name, description, effect, rarity, max_stack) values
  ('iksir_can_kucuk',  'iksir', 'Küçük Şifa İksiri',  'Bulanık kırmızı bir karışım. Yaralarını kısmen kapatır.',
   '{"kind":"heal","dice":"2d4","flat":2}', 'siradan', 99),
  ('iksir_can_buyuk',  'iksir', 'Büyük Şifa İksiri',  'Simyacı Çarşısı''nın en çok satan şişesi.',
   '{"kind":"heal","dice":"4d4","flat":4}', 'islenmis', 99),
  ('iksir_keskin_goz', 'iksir', 'Keskin Göz Tentürü', 'Üç tur boyunca nişanını keskinleştirir.',
   '{"kind":"buff","mods":{"hit":2},"turns":3}', 'islenmis', 99),
  ('iksir_demir_deri', 'iksir', 'Demir Deri Merhemi', 'Üç tur boyunca derini sertleştirir.',
   '{"kind":"buff","mods":{"ac":2},"turns":3}', 'islenmis', 99),
  ('iksir_panzehir',   'iksir', 'Panzehir',           'Zehri, kanamayı ve yanmayı keser.',
   '{"kind":"cleanse","statuses":["zehir","kanama","yaniyor"]}', 'islenmis', 99),
  ('demir_parcasi',    'materyal', 'Demir Parçası',   'Kırık silah ve zırhlardan kalma işlenebilir demir.', '{}', 'siradan', 9999),
  ('deri_parcasi',     'materyal', 'Deri Parçası',    'Tabaklanmış, kullanılabilir deri.',                  '{}', 'siradan', 9999),
  ('kemik_tozu',       'materyal', 'Kemik Tozu',      'Katakomplardan öğütülmüş kalıntı.',                  '{}', 'siradan', 9999),
  ('okult_tozu',       'materyal', 'Okült Toz',       'Ayin artığı; simyacılar ve ruhbanlar arar.',         '{}', 'islenmis', 9999),
  ('pirinc_disli',     'materyal', 'Pirinç Dişli',    'Saatçi mahzenlerinden çıkan küçük bir mekanizma parçası.', '{}', 'islenmis', 9999),
  ('run_isabet',       'run',   'Keskin Rün',         'Soketlendiğinde isabeti +1 artırır.',      '{"hit":1}', 'nadir', 99),
  ('run_zirh',         'run',   'Demir Rün',          'Soketlendiğinde zırh sınıfını +1 artırır.', '{"ac":1}',  'nadir', 99),
  ('run_kan',          'run',   'Kan Mührü',          'Soketlendiğinde her isabete 1d4 kanama ekler.',
   '{"dmg_dice":"1d4","type":"kanama"}', 'nadir', 99);

-- ---------------------------------------------------------------------------
-- Eşya tabanları (seviye 1–10)
-- id, slot, ad, min seviye, zırh ağırlığı, taban AC, kalkan mı, hasar zarı, hasar stat,
-- çift el, gerekli stat, gerekli değer, NPC fiyatı
-- ---------------------------------------------------------------------------
insert into game.item_bases (id, slot, name, min_level, armor_weight, base_ac, is_shield,
                             damage_dice, damage_stat, two_handed, req_stat, req_value, price) values
  -- Şövalye silahları (STR)
  ('demir_kilic',          'ana_silah', 'Demir Kılıç',            1,  null, 0, false, '1d8',  'str', false, null,  null, 30),
  ('celik_kilic',          'ana_silah', 'Çelik Kılıç',            4,  null, 0, false, '1d10', 'str', false, 'str', 12,   180),
  ('savas_baltasi',        'ana_silah', 'Savaş Baltası',          7,  null, 0, false, '2d6',  'str', true,  'str', 14,   650),
  ('sovalye_palasi',       'ana_silah', 'Şövalye Palası',         10, null, 0, false, '2d8',  'str', true,  'str', 15,   1600),
  -- Silahşör silahları (DEX, çakmaklı)
  ('capakli_tabanca',      'ana_silah', 'Çakmaklı Tabanca',       1,  null, 0, false, '1d10', 'dex', false, null,  null, 35),
  ('av_tufegi',            'ana_silah', 'Çakmaklı Av Tüfeği',     4,  null, 0, false, '2d6',  'dex', true,  'dex', 13,   200),
  ('cift_namlulu_tabanca', 'ana_silah', 'Çift Namlulu Tabanca',   7,  null, 0, false, '1d12', 'dex', false, 'dex', 14,   680),
  ('usta_tufek',           'ana_silah', 'Usta İşi Tüfek',         10, null, 0, false, '2d8',  'dex', true,  'dex', 15,   1650),
  -- Simyacı silahları (INT)
  ('pirinc_baston',        'ana_silah', 'Pirinç Uçlu Baston',     1,  null, 0, false, '1d6',  'int', false, null,  null, 25),
  ('gumus_hancer',         'ana_silah', 'Gümüş İşlemeli Hançer',  4,  null, 0, false, '1d8',  'int', false, null,  null, 170),
  ('damitma_asasi',        'ana_silah', 'Damıtma Asası',          7,  null, 0, false, '1d10', 'int', false, 'int', 14,   620),
  ('usta_simyaci_asasi',   'ana_silah', 'Usta Simyacı Asası',     10, null, 0, false, '2d6',  'int', true,  'int', 15,   1550),
  -- Ruhban silahları (WIS)
  ('demir_gurz',           'ana_silah', 'Demir Gürz',             1,  null, 0, false, '1d6',  'wis', false, null,  null, 28),
  ('kutsal_gurz',          'ana_silah', 'Kutsal Gürz',            4,  null, 0, false, '1d8',  'wis', false, null,  null, 175),
  ('aziz_teberi',          'ana_silah', 'Aziz Teberi',            7,  null, 0, false, '1d12', 'wis', true,  'wis', 14,   640),
  ('aziz_gurzu',           'ana_silah', 'Aziz Gürzü',             10, null, 0, false, '1d10', 'wis', false, 'wis', 15,   1580),
  -- Haydut silahları (DEX)
  ('baston_kilic',         'ana_silah', 'Baston-Kılıç',           1,  null, 0, false, '1d6',  'dex', false, null,  null, 30),
  ('ince_kilic',           'ana_silah', 'İnce Kılıç',             4,  null, 0, false, '1d8',  'dex', false, null,  null, 175),
  ('gece_hanceri',         'ana_silah', 'Gece Hançeri',           7,  null, 0, false, '1d10', 'dex', false, 'dex', 14,   640),
  ('kuzgun_kilici',        'ana_silah', 'Kuzgun Kılıcı',          10, null, 0, false, '1d12', 'dex', false, 'dex', 15,   1580),
  -- Büyücü silahları (INT)
  ('ayin_hanceri',         'ana_silah', 'Ayin Hançeri',           1,  null, 0, false, '1d4',  'int', false, null,  null, 25),
  ('kemik_asa',            'ana_silah', 'Kemik Asa',              4,  null, 0, false, '1d6',  'int', false, null,  null, 165),
  ('kara_asa',             'ana_silah', 'Kara Asa',               7,  null, 0, false, '1d8',  'int', false, 'int', 14,   630),
  ('okult_asa',            'ana_silah', 'Okült Asa',              10, null, 0, false, '1d10', 'int', true,  'int', 15,   1560),
  -- Yan el
  ('tahta_kalkan',         'yan_el', 'Tahta Kalkan',              1,  null, 1, true,  null, null, false, null,  null, 25),
  ('demir_kalkan',         'yan_el', 'Demir Kalkan',              4,  null, 2, true,  null, null, false, 'str', 12,   160),
  ('kule_kalkani',         'yan_el', 'Kule Kalkanı',              8,  null, 3, true,  null, null, false, 'str', 14,   900),
  ('ayin_kitabi',          'yan_el', 'Ayin Kitabı',               1,  null, 0, false, null, null, false, null,  null, 25),
  ('okult_koresi',         'yan_el', 'Okült Küre',                6,  null, 0, false, null, null, false, null,  null, 450),
  -- Gövde: hafif, orta, ağır
  ('deri_yelek',           'govde', 'Deri Yelek',                 1,  'hafif', 1, false, null, null, false, null,  null, 20),
  ('kalin_deri_yelek',     'govde', 'Kalın Deri Yelek',           5,  'hafif', 2, false, null, null, false, null,  null, 250),
  ('kara_deri_ceket',      'govde', 'Kara Deri Ceket',            9,  'hafif', 3, false, null, null, false, null,  null, 1000),
  ('zincir_gomlek',        'govde', 'Zincir Gömlek',              1,  'orta',  3, false, null, null, false, null,  null, 40),
  ('pullu_zirh',           'govde', 'Pullu Zırh',                 5,  'orta',  4, false, null, null, false, null,  null, 320),
  ('halkali_zirh',         'govde', 'Halkalı Zırh',               9,  'orta',  5, false, null, null, false, null,  null, 1300),
  ('demir_kusak_zirh',     'govde', 'Demir Kuşaklı Zırh',         1,  'agir',  4, false, null, null, false, null,  null, 60),
  ('catal_plaka',          'govde', 'Çatal Plaka',                6,  'agir',  6, false, null, null, false, 'str', 13,   520),
  ('kral_plakasi',         'govde', 'Kral Plakası',               10, 'agir',  7, false, null, null, false, 'str', 15,   1900),
  -- Diğer zırh slotları
  ('deri_kukuleta',        'baslik',  'Deri Kukuleta',            1,  null, 0, false, null, null, false, null, null, 15),
  ('demir_migfer',         'baslik',  'Demir Miğfer',             4,  null, 1, false, null, null, false, null, null, 140),
  ('muhafiz_migferi',      'baslik',  'Muhafız Miğferi',          8,  null, 1, false, null, null, false, null, null, 700),
  ('deri_eldiven',         'eldiven', 'Deri Eldiven',             1,  null, 0, false, null, null, false, null, null, 15),
  ('civili_eldiven',       'eldiven', 'Çivili Eldiven',           4,  null, 1, false, null, null, false, null, null, 130),
  ('zirhli_eldiven',       'eldiven', 'Zırhlı Eldiven',           8,  null, 1, false, null, null, false, null, null, 680),
  ('eski_cizme',           'cizme',   'Eski Çizme',               1,  null, 0, false, null, null, false, null, null, 15),
  ('saglam_cizme',         'cizme',   'Sağlam Çizme',             4,  null, 1, false, null, null, false, null, null, 130),
  ('demir_pabuc',          'cizme',   'Demir Pabuç',              8,  null, 1, false, null, null, false, null, null, 680),
  ('yolcu_pelerini',       'pelerin', 'Yolcu Pelerini',           1,  null, 0, false, null, null, false, null, null, 20),
  ('kuzgun_pelerini',      'pelerin', 'Kuzgun Pelerini',          4,  null, 1, false, null, null, false, null, null, 150),
  ('muhafiz_omuzlugu',     'pelerin', 'Muhafız Omuzluğu',         8,  null, 1, false, null, null, false, null, null, 720),
  ('bakir_yuzuk',          'yuzuk',   'Bakır Yüzük',              1,  null, 0, false, null, null, false, null, null, 30),
  ('gumus_muhurlu_yuzuk',  'yuzuk',   'Gümüş Mühürlü Yüzük',      6,  null, 0, false, null, null, false, null, null, 500),
  ('bozuk_cep_saati',      'tilsim',  'Bozuk Cep Saati',          1,  null, 0, false, null, null, false, null, null, 30),
  ('pirinc_cep_saati',     'tilsim',  'Pirinç Cep Saati',         6,  null, 0, false, null, null, false, null, null, 520),
  ('deri_kemer',           'iksir_kemeri', 'Deri Kemer',          1,  null, 0, false, null, null, false, null, null, 20),
  ('cok_gozlu_kemer',      'iksir_kemeri', 'Çok Gözlü Kemer',     6,  null, 0, false, null, null, false, null, null, 400);

-- ---------------------------------------------------------------------------
-- Affix havuzu (anlamlar docs/engine-contract.md §4)
-- ---------------------------------------------------------------------------
insert into game.affix_defs (id, grp, name, slots, ranges, weight)
select s.k || '_p', 'stat', '+{v} ' || s.n, '{}'::game.equip_slot[],
       '{"siradan":[1,1],"islenmis":[1,1],"nadir":[1,2],"kadim":[2,3],"yadigar":[3,4]}'::jsonb, 100
  from (values ('str', 'Güç'), ('dex', 'Çeviklik'), ('con', 'Dayanıklılık'),
               ('int', 'Zekâ'), ('wis', 'Bilgelik'), ('cha', 'Karizma')) as s(k, n);

insert into game.affix_defs (id, grp, name, slots, ranges, weight) values
  ('ac_p',      'savas', '+{v} Zırh Sınıfı',
   '{baslik,govde,eldiven,cizme,pelerin,yan_el,yuzuk,tilsim}',
   '{"siradan":[1,1],"islenmis":[1,1],"nadir":[1,1],"kadim":[1,2],"yadigar":[2,2]}', 80),
  ('hit_p',     'savas', '+{v} İsabet',
   '{ana_silah,eldiven,yuzuk,tilsim}',
   '{"siradan":[1,1],"islenmis":[1,1],"nadir":[1,1],"kadim":[1,2],"yadigar":[2,2]}', 70),
  ('bleed_d4',  'savas', '+{v}d4 Kanama',  '{ana_silah}',
   '{"nadir":[1,1],"kadim":[1,1],"yadigar":[1,2]}', 40),
  ('poison_d4', 'savas', '+{v}d4 Zehir',   '{ana_silah}',
   '{"nadir":[1,1],"kadim":[1,1],"yadigar":[1,2]}', 40),
  ('fire_d4',   'savas', '+{v}d4 Ateş',    '{ana_silah}',
   '{"nadir":[1,1],"kadim":[1,1],"yadigar":[1,2]}', 40),
  ('save_p',    'savas', '+{v} Kurtarma Zarı',
   '{baslik,govde,eldiven,cizme,pelerin,yuzuk,tilsim}',
   '{"islenmis":[1,1],"nadir":[1,1],"kadim":[1,2],"yadigar":[2,2]}', 50),
  ('init_p',    'savas', '+{v} İnisiyatif',
   '{baslik,cizme,pelerin,tilsim}',
   '{"islenmis":[1,2],"nadir":[1,3],"kadim":[2,4],"yadigar":[3,5]}', 60),
  ('pierce_p',  'savas', 'Zırh Delme {v}', '{ana_silah}',
   '{"nadir":[1,1],"kadim":[1,2],"yadigar":[2,3]}', 40),
  ('skill_p',   'kesif', '+{v} Yetenek Zarı', '{}',
   '{"islenmis":[1,1],"nadir":[1,2],"kadim":[2,3],"yadigar":[3,4]}', 60),
  ('potion_pct','kesif', 'İksir Verimi +%{v}', '{iksir_kemeri,tilsim,yuzuk}',
   '{"islenmis":[5,10],"nadir":[8,15],"kadim":[12,22],"yadigar":[20,30]}', 40);

-- ---------------------------------------------------------------------------
-- Yadigâr pasifleri: her ekipman slotunda en az biri uygun olmalı (seed_check.sql doğrular). (kural anahtarları docs/engine-contract.md §5)
-- ---------------------------------------------------------------------------
insert into game.legendary_passives (id, name, rule_key, description, slots) values
  ('keskin_goz',     'Keskin Gözlü',    'kritik_19',       'Kritik eşiği 19–20''ye iner.',                               '{ana_silah,yuzuk,tilsim}'),
  ('pusu_ustasi',    'Pusu Ustası',     'ilk_tur_avantaj', 'İlk turdaki tüm saldırıların Avantajlı olur.',               '{baslik,pelerin,cizme}'),
  ('ilk_kan',        'İlk Kan',         'ilk_darbe_cift',  'Savaşın ilk isabeti çift hasar zarı atar.',                  '{ana_silah,eldiven}'),
  ('olumden_donus',  'Ölümden Dönüş',   'olumden_don',     'Savaş başına bir kez, ölümcül darbede 1 canla ayakta kalırsın.', '{govde,tilsim,yan_el}'),
  ('sisin_evladi',   'Sisin Evladı',    'sis_bagisik',     'Kanlı Sis hasar artışı sana uygulanmaz.',                    '{govde,pelerin}'),
  ('bitmeyen_sise',  'Bitmeyen Şişe',   'ilk_iksir_bedava','Savaşta içtiğin ilk iksir harcanmaz.',                        '{iksir_kemeri}');

-- ---------------------------------------------------------------------------
-- Sınıf yetenekleri: sınıf başına 3 (seviye 1, 3, 5). effect biçimi: docs/engine-contract.md §1
-- ---------------------------------------------------------------------------
insert into game.abilities (id, class_id, name, description, cooldown, unlock_level, effect, sort) values
  ('sov_kalkan_darbesi', 'sovalye', 'Kalkan Darbesi', 'Kalkanınla çarparsın; rakip sersemleyebilir.', 3, 1,
   '{"kind":"attack","stat":"str","dice":"1d8","type":"fiziksel","on_hit":[{"status":"sersem","turns":1,"save":"str"}]}', 1),
  ('sov_zirh_delen_vurus', 'sovalye', 'Zırh Delen Vuruş', 'Zırhın eklem yerine nişan alırsın; hedef AC''sinin 3 puanı yok sayılır.', 3, 3,
   '{"kind":"attack","stat":"str","dice":"2d6","type":"fiziksel","ignore_ac":3}', 2),
  ('sov_demir_durus', 'sovalye', 'Demir Duruş', 'Zırhını sıkılaştırıp nefes alırsın: 3 tur AC +2 ve biraz can.', 4, 5,
   '{"kind":"buff","mods":{"ac":2},"turns":3,"self":{"heal":{"dice":"1d8","stat":"con"}}}', 3),

  ('sil_isaretli_atis', 'silahsor', 'İşaretli Atış', 'Hedefi sonraki atışlar için işaretlersin.', 3, 1,
   '{"kind":"attack","stat":"dex","dice":"1d10","type":"fiziksel","on_hit":[{"status":"isaretli","turns":3}]}', 1),
  ('sil_cakmakli_salvo', 'silahsor', 'Çakmaklı Salvo', 'Namluyu doldurup tek ağır atış: yüksek hasar.', 4, 3,
   '{"kind":"attack","stat":"dex","dice":"3d6","type":"fiziksel"}', 2),
  ('sil_okult_av', 'silahsor', 'Okült Av', 'Gümüş saçmalı atış: kutsal hasar, hedef AC''sinin 2 puanı yok sayılır.', 3, 5,
   '{"kind":"attack","stat":"dex","dice":"2d8","type":"kutsal","ignore_ac":2,"hit_bonus":1}', 3),

  ('sim_zehir_sisesi', 'simyaci', 'Zehir Şişesi', 'Fırlattığın şişe zehirli buhar bırakır.', 3, 1,
   '{"kind":"save","stat":"int","save":"con","dice":"1d6","type":"zehir","on_fail":[{"status":"zehir","turns":3,"dice":"1d4"}]}', 1),
  ('sim_yakici_karisim', 'simyaci', 'Yakıcı Karışım', 'Asitli alev: kurtarılırsa yarı hasar verir.', 3, 3,
   '{"kind":"save","stat":"int","save":"dex","dice":"2d6","type":"ates","half":true,"on_fail":[{"status":"yaniyor","turns":2,"dice":"1d6"}]}', 2),
  ('sim_onarici_iksir', 'simyaci', 'Onarıcı İksir', 'Kendi karışımından içip yaralarını sararsın.', 4, 5,
   '{"kind":"heal","stat":"int","dice":"2d6","flat":2}', 3),

  ('ruh_kutsal_muhur', 'ruhban', 'Kutsal Mühür', 'Alnına basılan mühür yakar.', 3, 1,
   '{"kind":"attack","stat":"wis","dice":"2d6","type":"kutsal"}', 1),
  ('ruh_susturma_ayini', 'ruhban', 'Susturma Ayini', 'Rakibin dilini bağlarsın: yetenek ve özel saldırı kullanamaz.', 4, 3,
   '{"kind":"save","stat":"wis","save":"wis","dice":"1d4","type":"kutsal","on_fail":[{"status":"susturma","turns":2}]}', 2),
  ('ruh_sifa_duasi', 'ruhban', 'Şifa Duası', 'Mühürlü bir dua ile yaraların kapanır.', 4, 5,
   '{"kind":"heal","stat":"wis","dice":"2d8","flat":0}', 3),

  ('hay_derin_kesik', 'haydut', 'Derin Kesik', 'Zayıf noktaya inen bıçak; yara kanar.', 2, 1,
   '{"kind":"attack","stat":"dex","dice":"1d8","type":"fiziksel","on_hit":[{"status":"kanama","turns":3,"dice":"1d4"}]}', 1),
  ('hay_aldatma_hamlesi', 'haydut', 'Aldatma Hamlesi', 'Blöf ve sahte hamle: rakibin saldırıları 2 tur Dezavantajlı olur.', 4, 3,
   '{"kind":"debuff","stat":"cha","save":"wis","turns":2,"mods":{"disadvantage":true}}', 2),
  ('hay_arka_darbe', 'haydut', 'Arka Darbe', 'Sersemlemiş, susturulmuş ya da işaretli rakibe Avantajlı vurursun.', 3, 5,
   '{"kind":"attack","stat":"dex","dice":"3d6","type":"fiziksel","adv_if":["sersem","susturma","isaretli"]}', 3),

  ('buy_kan_ayini', 'buyucu', 'Kan Ayini', 'Yasak bir ayin: rakipten can çalarsın.', 3, 1,
   '{"kind":"attack","stat":"int","dice":"2d8","type":"lanet","lifesteal_pct":50}', 1),
  ('buy_kan_sunagi', 'buyucu', 'Kan Sunağı', 'Canının %15''ini sunarsın; sonraki hasar zarın ikiye katlanır.', 3, 3,
   '{"kind":"buff","turns":3,"self":{"cost_pct":15,"next_dmg_mult":2}}', 2),
  ('buy_yara_laneti', 'buyucu', 'Yara Laneti', 'Rakibin yaraları kapanmaz: iyileşmesi kesilir.', 4, 5,
   '{"kind":"save","stat":"int","save":"wis","dice":"2d6","type":"lanet","on_fail":[{"status":"lanet","turns":3}]}', 3);

-- ---------------------------------------------------------------------------
-- Ganimet tabloları: eşya girişleri item_bases'ten üretilir (var olmayan kimlik olamaz).
-- Eşya ağırlıkları bilerek düşük: Atölye / NPC dükkânı gelene kadar çanta (40) dolmasın.
-- ---------------------------------------------------------------------------
insert into game.loot_tables (id, entries, nothing_w, rolls)
select t.id,
       coalesce((select jsonb_agg(jsonb_build_object('w', 3, 'base', b.id) order by b.id)
                   from game.item_bases b where b.min_level between t.lo and t.hi), '[]'::jsonb)
       || t.stacks,
       t.nothing, 1
  from (values
    ('loot_sokak_1', 1, 3,  80, '[{"w":30,"stack":"demir_parcasi","min":1,"max":2},
                                  {"w":30,"stack":"deri_parcasi","min":1,"max":2},
                                  {"w":15,"stack":"kemik_tozu","min":1,"max":1},
                                  {"w":20,"stack":"iksir_can_kucuk","min":1,"max":1}]'::jsonb),
    ('loot_sokak_2', 4, 6,  70, '[{"w":30,"stack":"demir_parcasi","min":1,"max":3},
                                  {"w":25,"stack":"deri_parcasi","min":1,"max":3},
                                  {"w":10,"stack":"okult_tozu","min":1,"max":1},
                                  {"w":20,"stack":"iksir_can_kucuk","min":1,"max":2},
                                  {"w":8,"stack":"iksir_can_buyuk","min":1,"max":1}]'::jsonb),
    ('loot_sokak_3', 7, 10, 60, '[{"w":25,"stack":"demir_parcasi","min":2,"max":4},
                                  {"w":20,"stack":"pirinc_disli","min":1,"max":2},
                                  {"w":15,"stack":"okult_tozu","min":1,"max":2},
                                  {"w":15,"stack":"iksir_can_buyuk","min":1,"max":1},
                                  {"w":10,"stack":"iksir_panzehir","min":1,"max":1}]'::jsonb)
  ) as t(id, lo, hi, nothing, stacks);

insert into game.loot_tables (id, entries, nothing_w, rolls)
select t.id,
       coalesce((select jsonb_agg(jsonb_build_object('w', 4, 'base', b.id, 'rarity', t.rar) order by b.id)
                   from game.item_bases b where b.min_level between t.lo and t.hi), '[]'::jsonb)
       || t.stacks,
       t.nothing, t.rolls
  from (values
    ('loot_elit_1', 1, 6, '{"islenmis":55,"nadir":35,"kadim":10}'::jsonb, 10, 2::smallint,
     '[{"w":20,"stack":"okult_tozu","min":1,"max":2},
       {"w":15,"stack":"iksir_can_buyuk","min":1,"max":1},
       {"w":6,"stack":"run_isabet","min":1,"max":1},
       {"w":6,"stack":"run_zirh","min":1,"max":1}]'::jsonb),
    ('loot_elit_2', 4, 10, '{"islenmis":35,"nadir":45,"kadim":18,"yadigar":2}'::jsonb, 10, 2::smallint,
     '[{"w":20,"stack":"okult_tozu","min":1,"max":3},
       {"w":15,"stack":"iksir_can_buyuk","min":1,"max":2},
       {"w":8,"stack":"run_isabet","min":1,"max":1},
       {"w":8,"stack":"run_zirh","min":1,"max":1},
       {"w":6,"stack":"run_kan","min":1,"max":1}]'::jsonb),
    ('loot_boss_1', 7, 10, '{"nadir":50,"kadim":40,"yadigar":10}'::jsonb, 0, 3::smallint,
     '[{"w":25,"stack":"okult_tozu","min":2,"max":4},
       {"w":20,"stack":"iksir_can_buyuk","min":1,"max":2},
       {"w":12,"stack":"run_kan","min":1,"max":1},
       {"w":12,"stack":"run_isabet","min":1,"max":1},
       {"w":12,"stack":"run_zirh","min":1,"max":1}]'::jsonb)
  ) as t(id, lo, hi, rar, nothing, rolls, stacks);

-- Gece Nöbeti: yalnızca materyal.
insert into game.loot_tables (id, entries, nothing_w, rolls) values
  ('loot_nobet',
   '[{"w":30,"stack":"demir_parcasi","min":1,"max":3},
     {"w":30,"stack":"deri_parcasi","min":1,"max":3},
     {"w":25,"stack":"kemik_tozu","min":1,"max":2},
     {"w":10,"stack":"okult_tozu","min":1,"max":1},
     {"w":10,"stack":"pirinc_disli","min":1,"max":2}]'::jsonb, 0, 1);

-- ---------------------------------------------------------------------------
-- Düşmanlar (seviye 1–10). attacks / traits biçimi: docs/engine-contract.md §2
-- ---------------------------------------------------------------------------
insert into game.enemies (id, name, title, kind, level, ac, hp, stats, attacks, traits,
                          xp, gold_min, gold_max, loot_table_id) values
  ('veba_kopegi', 'Veba Köpeği', 'Han Mahzeninin Kâbusu', 'siradan', 1, 11, 12,
   '{"str":12,"dex":13,"con":12,"int":2,"wis":10,"cha":4}',
   '[{"name":"Isırık","hit":3,"dice":"1d6","bonus":0,"type":"fiziksel",
      "apply":[{"status":"kanama","turns":2,"dice":"1d4","save":"con","dc":10}]}]',
   '{"resist":["zehir"]}', 50, 6, 12, 'loot_sokak_1'),
  ('sokak_hirsizi', 'Sokak Hırsızı', 'Cep Kesen', 'siradan', 1, 12, 14,
   '{"str":10,"dex":14,"con":11,"int":10,"wis":11,"cha":12}',
   '[{"name":"Bıçak Saplaması","hit":3,"dice":"1d6","bonus":1,"type":"fiziksel","weight":3},
     {"name":"Alçak Darbe","hit":5,"dice":"1d4","bonus":0,"type":"fiziksel","weight":1}]',
   '{}', 55, 8, 16, 'loot_sokak_1'),
  ('yol_haydudu', 'Yol Haydudu', 'Kuzgun Yolu Pusucusu', 'siradan', 2, 12, 22,
   '{"str":13,"dex":13,"con":12,"int":10,"wis":11,"cha":10}',
   '[{"name":"Tabanca Atışı","hit":4,"dice":"1d8","bonus":1,"type":"fiziksel","weight":2},
     {"name":"Pala","hit":4,"dice":"1d6","bonus":2,"type":"fiziksel","weight":2}]',
   '{}', 80, 12, 22, 'loot_sokak_1'),
  ('mezar_hirsizi', 'Mezar Hırsızı', 'Gece Kazıcısı', 'siradan', 3, 12, 30,
   '{"str":14,"dex":11,"con":13,"int":9,"wis":10,"cha":8}',
   '[{"name":"Kürek Darbesi","hit":5,"dice":"1d8","bonus":2,"type":"fiziksel"}]',
   '{}', 120, 16, 30, 'loot_sokak_1'),
  ('karanlik_tarikatci', 'Karanlık Tarikatçı', 'Kan Ayininin Çırağı', 'siradan', 4, 13, 38,
   '{"str":10,"dex":12,"con":12,"int":13,"wis":11,"cha":14}',
   '[{"name":"Yasak Ayin","hit":5,"dice":"1d8","bonus":2,"type":"lanet",
      "apply":[{"status":"lanet","turns":2,"save":"wis","dc":12}]},
     {"name":"Hançer","hit":5,"dice":"1d6","bonus":2,"type":"fiziksel","weight":2}]',
   '{"weak":["kutsal"],"save":{"wis":1}}', 170, 22, 40, 'loot_sokak_2'),
  ('veba_doktoru', 'Veba Doktoru', 'Kuzgun Maskeli', 'elit', 5, 14, 62,
   '{"str":11,"dex":14,"con":14,"int":16,"wis":9,"cha":11}',
   '[{"name":"Cerrah Bıçağı","hit":6,"dice":"1d8","bonus":3,"type":"fiziksel","weight":2},
     {"name":"Zehirli İğne","hit":6,"dice":"1d4","bonus":2,"type":"zehir","weight":2,
      "apply":[{"status":"zehir","turns":3,"dice":"1d4","save":"con","dc":13}]}]',
   '{"immune":["zehir"],"weak":["ates"],"save":{"wis":-2}}', 480, 50, 90, 'loot_elit_1'),
  ('lanetli_nobetci', 'Lanetli Nöbetçi', 'Mühürlü Kapının Bekçisi', 'siradan', 6, 15, 60,
   '{"str":16,"dex":10,"con":15,"int":6,"wis":8,"cha":6}',
   '[{"name":"Paslı Pala","hit":6,"dice":"1d10","bonus":3,"type":"fiziksel","weight":3},
     {"name":"Kalkan Çarpması","hit":6,"dice":"1d6","bonus":3,"type":"fiziksel","weight":1,
      "apply":[{"status":"sersem","turns":1,"save":"str","dc":13}]}]',
   '{"weak":["kutsal"],"immune":["zehir"]}', 320, 40, 70, 'loot_sokak_2'),
  ('katakomp_ghulu', 'Katakomp Ghulü', 'Bitmeyen Açlık', 'siradan', 7, 13, 72,
   '{"str":15,"dex":12,"con":16,"int":4,"wis":8,"cha":4}',
   '[{"name":"Pençe","hit":7,"dice":"1d8","bonus":3,"type":"fiziksel","weight":2,
      "apply":[{"status":"kanama","turns":3,"dice":"1d4","save":"con","dc":13}]},
     {"name":"Leş Isırığı","hit":7,"dice":"1d10","bonus":3,"type":"zehir","weight":1}]',
   '{"immune":["zehir"],"weak":["ates","kutsal"]}', 440, 55, 95, 'loot_sokak_3'),
  ('kan_ayini_rahibi', 'Kan Ayini Rahibi', 'Sunağın Efendisi', 'elit', 8, 14, 98,
   '{"str":10,"dex":12,"con":14,"int":15,"wis":9,"cha":16}',
   '[{"name":"Kan Mızrağı","hit":8,"dice":"2d6","bonus":3,"type":"lanet","weight":2},
     {"name":"Yara Laneti","hit":8,"dice":"1d6","bonus":3,"type":"lanet","weight":1,
      "apply":[{"status":"lanet","turns":3,"save":"wis","dc":14}]}]',
   '{"weak":["kutsal"],"resist":["lanet"],"save":{"wis":-2}}', 1100, 90, 160, 'loot_elit_2'),
  ('cellat', 'Darağacı Celladı', 'Meydanın Son Sözü', 'siradan', 9, 15, 108,
   '{"str":17,"dex":11,"con":16,"int":8,"wis":10,"cha":9}',
   '[{"name":"Cellat Baltası","hit":9,"dice":"2d8","bonus":3,"type":"fiziksel","weight":2},
     {"name":"İp Kıskacı","hit":9,"dice":"1d8","bonus":3,"type":"fiziksel","weight":1,
      "apply":[{"status":"sersem","turns":1,"save":"str","dc":14}]}]',
   '{"immune":["sersem"],"save":{"wis":-1}}', 760, 100, 170, 'loot_sokak_3'),
  ('kara_baron', 'Kara Baron Vael', 'Düşmüş Baronluğun Son Efendisi', 'boss', 10, 16, 160,
   '{"str":18,"dex":12,"con":17,"int":12,"wis":10,"cha":16}',
   '[{"name":"Kara Pala","hit":10,"dice":"2d8","bonus":4,"type":"fiziksel","weight":3},
     {"name":"Fetret Laneti","hit":10,"dice":"1d10","bonus":4,"type":"lanet","weight":1,
      "apply":[{"status":"lanet","turns":3,"save":"wis","dc":15}]},
     {"name":"Kan Çağrısı","hit":10,"dice":"1d8","bonus":4,"type":"kanama","weight":1,
      "apply":[{"status":"kanama","turns":3,"dice":"1d6","save":"con","dc":15}]}]',
   '{"weak":["kutsal"],"resist":["zehir"],"save":{"wis":-1}}', 3400, 300, 500, 'loot_boss_1');

-- ---------------------------------------------------------------------------
-- Kontratlar (Kuzgun Hanı) ve Katedral Mahzeni katları
-- ---------------------------------------------------------------------------
insert into game.contract_defs (id, region_id, name, intro, min_level, energy_cost, skill_check,
                                enemy_id, reward, sort) values
  ('han_mahzeni_kopekler', 'baskent', 'Han Mahzenindeki Kuduz Köpekler',
   'Hancı mahzenin kapısını kilitledi; içeriden hırıltı geliyor. Fermanın başlığı: Interregnum XVII.',
   1, 5, '{"stat":"str","dc":11,"basari":"Kapıyı omuzlayıp içeri dalarsın; köpekler hazırlıksız yakalanır.","basarisiz":"Kapı direnir; gürültüye gelen köpekler önce davranır."}',
   'veba_kopegi', '{}', 1),
  ('cep_kesen_cete', 'baskent', 'Cep Kesen Çete',
   'Çarşıda cüzdanlar kayboluyor. Bir hırsızın izini sürmek yeterli.',
   1, 6, '{"stat":"dex","dc":11,"basari":"Gölgelerde izini sürüp arkadan yaklaşırsın.","basarisiz":"Hırsız seni fark eder ve ilk hamleyi yapar."}',
   'sokak_hirsizi', '{}', 2),
  ('yol_kesen_haydut', 'baskent', 'Yol Kesen Haydut',
   'Kuzgun Yolu''nda tüccar arabaları soyuluyor. Sis, pusu için ideal.',
   2, 7, '{"stat":"wis","dc":12,"basari":"Çalılıktaki kıpırtıyı sezersin; pusu sana işlemez.","basarisiz":"Pusuya adım adım yürürsün."}',
   'yol_haydudu', '{}', 3),
  ('mezarlik_gece_nobeti', 'baskent', 'Mezarlıkta Gece Nöbeti',
   'Yeni gömülen bir baronun mezarı yarı açık. Kürek sesleri duyuluyor.',
   3, 8, '{"stat":"wis","dc":12,"basari":"Fener ışığını kapatıp sesin yönünü bulursun.","basarisiz":"Fener ışığın seni ele verir."}',
   'mezar_hirsizi', '{}', 4),
  ('tarikat_toplantisi', 'baskent', 'Karanlık Tarikat Toplantısı',
   'Terk edilmiş bir ahırda mum ışığı ve fısıltılar var.',
   4, 9, '{"stat":"int","dc":13,"basari":"Duvardaki yazıtı çözüp ayinin zayıf noktasını bulursun.","basarisiz":"Yazıtı yanlış okursun; ayin sen girerken tamamlanır."}',
   'karanlik_tarikatci', '{}', 5),
  ('kuyu_dibi_ghulu', 'baskent', 'Kuyu Dibindeki Açlık',
   'Eski kuyunun dibinden gelen kokular bütün mahalleyi hasta ediyor.',
   6, 10, '{"stat":"con","dc":14,"basari":"Leş kokusuna direnip sağlam bir adımla inersin.","basarisiz":"Kokudan başın döner; inişte dengeni kaybedersin."}',
   'katakomp_ghulu', '{}', 6),
  ('muhurlu_kapi_nobetcisi', 'baskent', 'Mühürlü Kapının Nöbetçisi',
   'Katedral Mahzeni''nin alt kapısını lanetli bir zırh bekliyor.',
   6, 11, '{"stat":"str","dc":14,"basari":"Mühürlü kapıyı sarsıp nöbetçiyi dengesinden edersin.","basarisiz":"Kapı yerinden oynamaz; nöbetçi uyanık bekler."}',
   'lanetli_nobetci', '{}', 7),
  ('kan_ayini_baskini', 'baskent', 'Kan Ayini Baskını',
   'Şehrin altındaki bir sunakta kurban ayini yapılıyor. Rahip aranıyor.',
   8, 12, '{"stat":"cha","dc":14,"basari":"Blöfle tarikatçıları dağıtıp rahibin yalnız kalmasını sağlarsın.","basarisiz":"Tarikatçılar seni tanır; rahip hazırlıklıdır."}',
   'kan_ayini_rahibi', '{}', 8),
  ('kara_baron_avi', 'baskent', 'Kara Baron Vael''in Peşinde',
   'Düşmüş baronluğun son efendisi hâlâ yaşıyor. Başına büyük ödül konuldu.',
   10, 15, '{"stat":"int","dc":15,"basari":"Baronun kayıp mühür defterini bulup zayıf noktasını öğrenirsin.","basarisiz":"Baron seni bekliyormuş."}',
   'kara_baron', '{"stacks":[{"id":"run_kan","qty":1}]}', 9);

insert into game.dungeon_floors (floor, name, enemy_ids, min_level, reward) values
  (1, 'Mahzenin Girişi',     '{veba_kopegi,sokak_hirsizi}',            1, '{"xp":90,"gold":[15,30],"loot_table":"loot_sokak_1"}'),
  (2, 'Eski Şarap Odaları',  '{yol_haydudu,yol_haydudu}',              2, '{"xp":140,"gold":[25,45],"loot_table":"loot_sokak_1"}'),
  (3, 'Kemik Koridoru',      '{mezar_hirsizi,karanlik_tarikatci}',     3, '{"xp":220,"gold":[40,70],"loot_table":"loot_sokak_2"}'),
  (4, 'Mühürlü Geçit',       '{lanetli_nobetci,karanlik_tarikatci}',   5, '{"xp":330,"gold":[60,100],"loot_table":"loot_sokak_2"}'),
  (5, 'Veba Doktorunun Odası','{katakomp_ghulu,veba_doktoru}',          6, '{"xp":520,"gold":[90,150],"loot_table":"loot_elit_1"}');

-- ---------------------------------------------------------------------------
-- Ayarlar: sınıfa göre başlangıç kuşanımı, başlangıç iksirleri, Gece Nöbeti tablosu
-- ---------------------------------------------------------------------------
update game.config set updated_at = now(), value = '{
  "sovalye":  ["demir_kilic","tahta_kalkan","demir_kusak_zirh","deri_kemer"],
  "silahsor": ["capakli_tabanca","zincir_gomlek","deri_kemer"],
  "simyaci":  ["pirinc_baston","deri_yelek","deri_kemer"],
  "ruhban":   ["demir_gurz","tahta_kalkan","zincir_gomlek","deri_kemer"],
  "haydut":   ["baston_kilic","deri_yelek","deri_kemer"],
  "buyucu":   ["ayin_hanceri","ayin_kitabi","deri_yelek","deri_kemer"]
}'::jsonb where key = 'starter_items';
update game.config set updated_at = now(), value = '{"iksir_can_kucuk":3}'::jsonb where key = 'starter_stacks';
update game.config set updated_at = now(), value = '["iksir_can_kucuk"]'::jsonb where key = 'starter_belt';
update game.config set updated_at = now(), value = '"loot_nobet"'::jsonb where key = 'night_watch_loot_table';
