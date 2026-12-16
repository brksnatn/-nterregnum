-- Interregnum 16: eşya tabanlarına simge yolu (game.item_bases.icon_path).
-- DURUM: 2026-12-16 kullanıcı onayıyla canlıya uygulandı (Frankfurt, sürüm 20261216133324); 48/56 taban simgeli.
-- Yalnızca game şemasında mevcut satırların boş icon_path sütununu doldurur; tablo/sütun eklemez,
-- public (forum) tablolarına ve malikane-media kovasına dokunmaz. Dosyalar game-assets kovasında
-- (items/…) bulunmalı; yoksa istemci simgeyi sessizce gizler. Yeniden çalıştırmak zararsızdır.
-- Eşleme, görsel paketinin manifest.json (slot, armor_class) bilgisine göre yapıldı:
-- hafif gövde → okült cübbe, orta → avcı paltosu, ağır → plaka zırh. Görseli olmayan tabanlar boş kalır.
update game.item_bases b
   set icon_path = m.icon_path
  from (values
    -- ana el
    ('demir_kilic',          'items/weapons/longsword_01.webp'),
    ('celik_kilic',          'items/weapons/longsword_01.webp'),
    ('kuzgun_kilici',        'items/weapons/longsword_01.webp'),
    ('savas_baltasi',        'items/weapons/greatsword_01.webp'),
    ('sovalye_palasi',       'items/weapons/greatsword_01.webp'),
    ('capakli_tabanca',      'items/offhand/flintlock_01.webp'),
    ('cift_namlulu_tabanca', 'items/offhand/flintlock_01.webp'),
    ('av_tufegi',            'items/weapons/musket_01.webp'),
    ('usta_tufek',           'items/weapons/musket_01.webp'),
    ('pirinc_baston',        'items/weapons/cane_sword_01.webp'),
    ('baston_kilic',         'items/weapons/cane_sword_01.webp'),
    ('ince_kilic',           'items/weapons/cane_sword_01.webp'),
    ('gumus_hancer',         'items/weapons/ritual_dagger_01.webp'),
    ('gece_hanceri',         'items/weapons/ritual_dagger_01.webp'),
    ('ayin_hanceri',         'items/weapons/ritual_dagger_01.webp'),
    ('demir_gurz',           'items/weapons/mace_01.webp'),
    ('kutsal_gurz',          'items/weapons/mace_01.webp'),
    ('aziz_gurzu',           'items/weapons/mace_01.webp'),
    -- yan el
    ('tahta_kalkan',         'items/offhand/steel_shield_01.webp'),
    ('demir_kalkan',         'items/offhand/steel_shield_01.webp'),
    ('kule_kalkani',         'items/offhand/steel_shield_01.webp'),
    -- gövde (armor_class'a göre)
    ('deri_yelek',           'items/armors/occult_robe_01.webp'),
    ('kalin_deri_yelek',     'items/armors/occult_robe_01.webp'),
    ('kara_deri_ceket',      'items/armors/occult_robe_01.webp'),
    ('zincir_gomlek',        'items/armors/hunter_coat_01.webp'),
    ('pullu_zirh',           'items/armors/hunter_coat_01.webp'),
    ('halkali_zirh',         'items/armors/hunter_coat_01.webp'),
    ('demir_kusak_zirh',     'items/armors/plate_armor_01.webp'),
    ('catal_plaka',          'items/armors/plate_armor_01.webp'),
    ('kral_plakasi',         'items/armors/plate_armor_01.webp'),
    -- diğer zırh slotları
    ('deri_kukuleta',        'items/armors/occult_hood_01.webp'),
    ('demir_migfer',         'items/armors/knight_helmet_01.webp'),
    ('muhafiz_migferi',      'items/armors/knight_helmet_01.webp'),
    ('deri_eldiven',         'items/armors/plate_gauntlets_01.webp'),
    ('civili_eldiven',       'items/armors/plate_gauntlets_01.webp'),
    ('zirhli_eldiven',       'items/armors/plate_gauntlets_01.webp'),
    ('eski_cizme',           'items/armors/hunter_boots_01.webp'),
    ('saglam_cizme',         'items/armors/hunter_boots_01.webp'),
    ('demir_pabuc',          'items/armors/hunter_boots_01.webp'),
    ('yolcu_pelerini',       'items/armors/pauldron_cloak_01.webp'),
    ('kuzgun_pelerini',      'items/armors/pauldron_cloak_01.webp'),
    ('muhafiz_omuzlugu',     'items/armors/pauldron_cloak_01.webp'),
    -- takı, tılsım, kemer
    ('bakir_yuzuk',          'items/accessories/signet_ring_01.webp'),
    ('gumus_muhurlu_yuzuk',  'items/accessories/signet_ring_01.webp'),
    ('bozuk_cep_saati',      'items/accessories/pocket_watch_01.webp'),
    ('pirinc_cep_saati',     'items/accessories/pocket_watch_01.webp'),
    ('deri_kemer',           'items/armors/utility_belt_01.webp'),
    ('cok_gozlu_kemer',      'items/armors/utility_belt_01.webp')
  ) as m(id, icon_path)
 where b.id = m.id
   and b.icon_path is distinct from m.icon_path;
