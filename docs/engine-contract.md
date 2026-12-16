# Savaş motoru veri sözleşmesi (sürüm 1)

`game.abilities.effect`, `game.enemies.attacks / traits`, `game.stack_defs.effect`,
`game.affix_defs` kimlikleri ve `game.legendary_passives.rule_key` alanlarını **savaş motoru**
(`supabase/functions/_shared/engine/`, ayrıntılar ve yorumlar: [`battle-engine.md`](battle-engine.md)) yorumlar. Veritabanı yalnızca JSON'un biçimini doğrular; anlamı bu belge
tanımlar. Seed (`14_seed_mvp_content`) bu sözleşmeye göre yazılmıştır; motor da aynısını uygular.
Bir alan eklemek şema değişikliği değil, bu belgeye ve motora bir satır eklemektir.

Tüm zarlar sunucuda atılır. Zar ifadesi: `NdM` (`1d4` … `4d12`). Stat modifiyesi
`floor((stat-10)/2)`, ustalık `2 + floor((seviye-1)/4)` (GDD Bölüm 3).

## 1. Yetenek `effect`

Ortak anahtarlar: `kind` (zorunlu), `type` (hasar türü), `self` (kullanana etki, isteğe bağlı).

| `kind` | Anlamı | Anahtarlar |
| --- | --- | --- |
| `attack` | AC'ye karşı isabet zarı. İsabette hasar, Nat 20'de zar ×2. | `stat` (isabet ve hasar modifiyesi), `dice`, `flat` (+sabit hasar), `hit_bonus`, `ignore_ac` (hedef AC'sinden düşülür), `adv` (Avantaj), `adv_if` (hedefte bu durumlardan biri varsa Avantaj), `lifesteal_pct`, `on_hit` (durum listesi) |
| `save` | Hedef kurtarma zarı atar: `1d20 + savunma stat mod ≥ 8 + prof + stat mod`. | `stat` (saldıranın statı), `save` (hedefin kurtarma statı), `dice`, `type`, `half` (kurtarırsa yarı hasar), `on_fail` (durum listesi) |
| `heal` | Kullananı iyileştirir (`lanet` durumundayken iyileşme 0). | `stat`, `dice`, `flat` |
| `buff` | Kullanana geçici değiştirici. | `mods`, `turns` |
| `debuff` | Hedefe geçici değiştirici. Önce `save` zarı varsa, kurtarırsa etkisiz. | `stat`, `save`, `mods`, `turns` |

`self` anahtarları: `cost_pct` (canın bu yüzdesi feda edilir, ölümcül olamaz), `next_dmg_mult`
(bir sonraki hasar zarının çarpanı; kullanılana ya da `turns` bitene kadar kalır) ve `heal`
(`{"dice":…,"stat":…,"flat":…}`, `heal` türüyle aynı alanlar).

`mods` anahtarları: `ac`, `hit`, `dmg`, `save`, `init` (sayı) ve `disadvantage` (`true`: hedefin
saldırıları Dezavantajlı). 

### Durum girdisi

`{"status":"zehir","turns":3,"dice":"1d4","save":"con"}`

- `status`: `game.config.gambit_statuses` içinden. `dice` varsa her tur başı bu kadar hasar
  (`zehir`, `kanama`, `yaniyor`); yoksa durumun kendi kuralı uygulanır.
- `save` varsa hedef o statla kurtarma zarı atar; kurtarırsa durum uygulanmaz.
- Simyacı pasifi (`bulasici_karisim`): `zehir` ve `kanama` için bu zarda hedefe -2.

### Durum kuralları

| Durum | Etkisi |
| --- | --- |
| `zehir`, `kanama`, `yaniyor` | Tur başı `dice` hasarı; direnç varsa yarısı. |
| `sersem` | Etkilenen sıradaki eylemini kaybeder. |
| `susturma` | Sınıf yeteneği ve özel saldırı kullanamaz; temel saldırı ve iksir serbest. |
| `lanet` | İyileşmez; kurtarma zarlarında -1. Saf iyileştirme (iyileştirme yeteneği, can iksiri) bu sırada seçilemez. |
| `isaretli` | Ona yapılan saldırıların isabeti +2. |

## 2. Düşman

`attacks`: ağırlıklı seçimle her turda biri kullanılır (`weight` yoksa 1).

```json
{"name":"Bıçak Saplaması","hit":3,"dice":"1d6","bonus":1,"type":"fiziksel","weight":2,
 "apply":[{"status":"kanama","turns":2,"dice":"1d4","save":"con","dc":11}]}
```

- `hit`: toplam isabet bonusu (düşmanın ustalık hesabı yoktur). Nat 20 = 2× zar.
- `dc`: `apply` içindeki kurtarma zarının sabit zorluğu; oyuncu `1d20 + stat mod ≥ dc`.
- `traits`: `{"resist":[tür…],"weak":[tür…],"immune":[tür | durum…],"save":{"wis":-2}}`.
  `resist` hasarı yarıya, `weak` iki katına indirir/çıkarır, `immune` sıfırlar (durum
  adıysa o durum uygulanmaz). `save`: düşmanın kurtarma zarına eklenen değiştirici.
- Düşman statları (`stats`) kurtarma zarı ve AC dışı hesaplar için kullanılır.

Hasar türleri: `fiziksel`, `zehir`, `kanama`, `ates`, `lanet`, `kutsal`.

## 3. Yığınlar (`stack_defs.effect`)

| Tür | Biçim |
| --- | --- |
| `iksir` | `{"kind":"heal","dice":"2d4","flat":2}` · `{"kind":"buff","mods":{"hit":2},"turns":3}` · `{"kind":"cleanse","statuses":["zehir","kanama","yaniyor"]}` |
| `run` | Eşyanın soketine takılınca kalıcı: `{"hit":1}` · `{"ac":1}` · `{"dmg_dice":"1d4","type":"kanama"}` |
| `materyal` | `{}` (yalnızca zanaat ve Atölye) |

Savaşta en çok `potions_per_battle` iksir içilir. İksir yenilgide de harcanır.
`potion_pct` affix'i iksir iyileştirmesini yüzde artırır.

## 4. Affix kimlikleri

Değer `v`, eşyanın `affixes` dizisinde `{"id":…,"v":…}` olarak durur.

| Kimlik | Etki |
| --- | --- |
| `str_p` `dex_p` `con_p` `int_p` `wis_p` `cha_p` | İlgili stata +v (modifiye hesabına girer). |
| `ac_p` | AC +v. |
| `hit_p` | İsabet +v. |
| `bleed_d4` `poison_d4` `fire_d4` | Her isabete v adet d4 ek hasar (kanama, zehir, ateş türü). |
| `save_p` | Tüm kurtarma zarlarına +v. |
| `init_p` | İnisiyatif +v. |
| `pierce_p` | Hedef AC'sinden v düşülür. |
| `skill_p` | Kontrat yetenek zarına +v. |
| `potion_pct` | İksir verimi +%v. |

`gold_pct`, `xp_pct` ve `watch_mat_pct` affix'leri **bilerek yok**: ödül ve Gece Nöbeti SQL'i
henüz bu değerleri okumuyor. Ekonomi adımında (Adım 3) SQL ile birlikte eklenecek; etkisi
olmayan bir affix oyuncuya yalan söylerdi.

## 5. Yadigâr pasifleri (`rule_key`)

| `rule_key` | Kural |
| --- | --- |
| `kritik_19` | Kritik eşiği 19–20. |
| `ilk_tur_avantaj` | 1. turdaki tüm saldırılar Avantajlı. |
| `ilk_darbe_cift` | Savaşın ilk isabeti çift hasar zarı atar. |
| `olumden_don` | Savaş başına bir kez, ölümcül darbede 1 canla ayakta kalır. |
| `sis_bagisik` | Kanlı Sis hasar artışı bu karaktere uygulanmaz. |
| `ilk_iksir_bedava` | Savaşta içilen ilk iksir harcanmaz (motor onu `potions` listesine yazmaz). |

## 6. Kontrat yetenek zarı

`skill_check`: `{"stat":"dex","dc":12,"basari":"…","basarisiz":"…"}`.
Zar: `1d20 + stat mod + prof + skill_p ≥ dc`. Sonuç `state.skill` = `basari` | `basarisiz`.

- Başarı: savaş 1. turunda oyuncu Avantajlı; kontrat altını `contract_skill_bonus_pct` kadar artar
  (SQL zaten uygular).
- Başarısızlık: düşmanın ilk saldırısı Avantajlı. Ceza bundan ibarettir; ödül kesilmez.

## 7. Başlangıç ve ganimet ayarları

- `game.config.starter_items`: `{"sovalye":["demir_kilic",…],…}` sınıf kimliğine göre eşya tabanları.
  Kuşanılabilir olanlar otomatik kuşanılır (slot boşsa).
- `game.config.starter_stacks`: `{"iksir_can_kucuk":3}` başlangıç yığınları.
- `game.config.starter_belt`: `["iksir_can_kucuk"]` kemer yuvalarına (1, 2) sırayla.
- `game.config.night_watch_loot_table`: Gece Nöbeti materyal tablosu.
