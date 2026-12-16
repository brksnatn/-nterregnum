# Savaş motoru `d20-1.0.0` ve Edge Function `battle`

Kod: `supabase/functions/_shared/engine/` (motor), `_shared/battle_service.ts` (akış),
`_shared/db.ts` (PostgREST + Auth), `battle/` (Edge Function). JSON alanlarının anlamı:
[`engine-contract.md`](engine-contract.md). Motor saf TypeScript'tir; ağ, saat ve `Math.random`
kullanmaz. Aynı **anlık görüntü + tohum + canlı eylemler** her zaman aynı savaşı üretir.

## 1. Kurallar (GDD §3) ve yorumlar

| Kural | Uygulama |
| --- | --- |
| Stat mod, ustalık | `floor((stat−10)/2)`, `2 + floor((sv−1)/4)` |
| Can | 5e sabit ortalama: 1. sv `hit_die + CON`, sonra her sv `hit_die/2 + 1 + CON` (sv başına en az 1) |
| AC | `10 + zırh + DEX* + kalkan + bonus`; hafif zırh tam DEX, orta en çok +2, ağır +0 |
| İsabet | `1d20 + prof + stat mod + silah/affix bonusu ≥ AC`. Nat 1 kesin ıska, Nat 20 kesin isabet + tüm hasar zarları ×2 (affix ek zarları dahil, sabit eklemeler hariç) |
| Kurtarma | `1d20 + savunma stat mod (+ save_p, düşman save) ≥ 8 + prof + saldıran stat mod`. Kurtarmaya ustalık eklenmez (GDD formülü) |
| Avantaj / Dezavantaj | 2d20 yüksek / düşük; ikisi birden varsa birbirini götürür |
| İnisiyatif | `1d20 + DEX mod (+ init_p)`; eşitlikte yüksek DEX, o da eşitse yazı-tura (d2). Zindanda her dalgada yeniden atılır |
| Tur | Taraf başına 1 eylem: temel saldırı, yetenek (bekleme süresi) ya da iksir (savaş başına en çok 2) |
| Kanlı Sis | 15. turdan itibaren verilen **her** hasar (durum hasarı dahil) birikimli artar: 15. tur ×1.2, 16. tur ×1.4 … Yukarı yuvarlanır: her pozitif vuruş en az 1 artar (aşağı yuvarlama 1–4'lük vuruşlarda %20'yi sıfırlardı) |
| Tur sınırı | 50. tur sonunda iki taraf da ayaktaysa **beraberlik** |
| Durum süresi | Sahibinin turu sonunda azalır; sahibinin kendi turunda aldığı durum o tur azalmaz. Aynı durum yenilenir (en uzun süre), yığılmaz. Aynı kaynaktan değiştirici yenilenir |
| Susturma | Yetenek seçilemez; susturulan düşman yalnızca durum uygulamayan saldırılarını kullanır |
| Lanet | İyileşme 0, kurtarmalarda −1. Saf iyileştirme (iyileştirme yeteneği, can iksiri) lanetliyken **seçilemez** (Taktik Planı onu atlar, canlı modda `IG_ACTION`) |

### Sınıf pasifleri

| Pasif | Uygulama |
| --- | --- |
| Demir İrade (Şövalye) | Kalkan kuşanılıysa AC +2. Alınan kritiğin **ek** zarları yarıya iner |
| İlk Kurşun (Silahşör) | Savaşın 1. turundaki saldırıları (temel ve yetenek) Avantajlı ve hedef AC'sinin 2'sini yok sayar |
| Bulaşıcı Karışım (Simyacı) | `zehir` / `kanama` uygulayan kurtarma zarlarında hedefe −2 (ana kurtarması bunları uygulayan yeteneklerde o zara da) |
| Mühürlü Zihin (Ruhban) | Tüm WIS kurtarmaları Avantajlı |
| Kontra (Haydut) | Kendisine yapılan saldırı ıskalayınca bedava bir temel silah saldırısı (isabet zarıyla). Kontra zincirlenmez; sersemken yapılmaz |
| Kan Bedeli (Büyücü) | `buy_kan_sunagi` (sv 3): canın %15'i feda edilir (en az 1, ölümcül değil); sonraki **hasar veren yeteneğin** zarları ×2 (temel saldırı tüketmez), 3 tur içinde kullanılmazsa düşer |

Yadigâr pasifleri `engine-contract.md` §5'teki gibidir. Eşya `upgrade` seviyesi (Atölye, migrasyon 19)
savaş anlık görüntüsüne sunucuda (`game._combatant` → `game._upgrade_affixes`) ek affix olarak eklenir;
motor yalnızca affix'leri toplar, `upgrade` alanını ayrıca okumaz. Cemiyet binaları bu sürümde savaşı etkilemez.

## 2. Modlar

- **Gambit (Hızlı Çöz):** Taktik Planı en çok 5 satır `EĞER koşul İSE eylem`, yukarıdan aşağı.
  Koşulu tutan **ve o an yapılabilen** ilk satır seçilir; hiçbiri yoksa temel saldırı. PvP (arena)
  iki tarafı da kendi `pvp` planıyla oynar ve yalnızca Gambit'tir.
- **Canlı:** Oyuncu her tur bir eylem gönderir. Gönderirken geçersizse `IG_ACTION` (hiçbir şey
  yazılmaz). Tur içinde geçersizleşirse (ör. önce davranan düşman susturdu) günlüğe
  `eylem_gecersiz` yazılır ve temel saldırı yapılır. Canlı savaş her an Gambit ile bitirilebilir.

## 3. Determinizm ve tohum

- Tohum SQL'de (`game._rand_seed`, CSPRNG) üretilir, `game.battle_seeds`'te saklanır; istemci
  okuyamaz. Motor SplitMix64 → xoshiro128** ile ret örneklemeli zar atar.
- Motor durumu hiçbir yerde saklanmaz: her canlı istek savaşı tohumdan yeniden oynatır
  (`state.actions`) ve yalnızca yeni turu ekler.
- **Determinizm bekçisi:** yeniden üretilen günlük, saklı günlükle metin dışındaki her alanda
  birebir aynı olmalıdır; değilse `IG_REPLAY` (anlık görüntü ya da kayıt bozulmuş).
- Savaş bitince SQL tohumu `battles.seed`'de açıklar; herkes aynı motor sürümüyle savaşı yeniden
  üretebilir. Kural değişikliği = yeni `ENGINE_VERSION`; eski sürümlü açık savaş `IG_ENGINE` alır
  (oyuncu `battle_forfeit` ile çekilebilir).

## 4. Savaş günlüğü (JSON)

Her satır `{"olay", "tur", "msg", …}`; `msg` okunur Türkçe cümle, diğer alanlar makine içindir.
Tanımsız alan yazılmaz. Olaylar: `basla`, `yetenek_zari`, `inisiyatif`, `tur` (`sis`: çarpan),
`kanli_sis`, `taktik` (`satir`), `eylem_gecersiz` (`neden`), `saldiri` / `kontra` (`zar`,
`secilen`, `kenar`, `kenar_neden`, `bonus`, `toplam`, `ac`, `sonuc`, `kritik`, `hasar[]`,
`toplam_hasar`, `can`, `notlar`), `yetenek`, `kurtarma` (`stat`, `zar`, `kenar`, `bonus`,
`toplam`, `dc`, `sonuc`, `notlar`), `hasar`, `durum`, `durum_hasari`, `durum_bitti`, `sersem`,
`iksir` (`bedava`), `arinma`, `iyilesme` (`engel`), `guclendirme`, `zayiflatma`, `kan_bedeli`,
`olumden_don`, `dustu`, `dalga`, `bitis` (`sonuc`, `turlar`, `hasar`, `can`).

Örnek:

```json
{"olay":"saldiri","tur":1,"kim":"A","hedef":"D","eylem":"temel_saldiri","zar":[20],"secilen":20,
 "kenar":"normal","bonus":5,"toplam":25,"ac":12,"sonuc":"kritik","kritik":true,
 "hasar":[{"tur":"fiziksel","ham":14,"net":14}],"toplam_hasar":14,"can":0,
 "msg":"Alparslan → Veba Köpeği · Demir Kılıç: d20 [20] +5 = 25 / AC 12 → KRİTİK İSABET. Hasar: 1d8 ×2 (kritik) [3+8] +3 = 14 fiziksel. Veba Köpeği 0/40."}
```

## 5. Edge Function `battle`

`POST /functions/v1/battle`, `Authorization: Bearer <kullanıcı oturum anahtarı>`

| İstek | Anlamı |
| --- | --- |
| `{"action":"start","kind":"kontrat","ref":"han_mahzeni_kopekler","mode":"gambit"}` | Gambit: savaş baştan sona çözülür, tek commit, ödül döner |
| `{"action":"start","kind":"zindan","ref":"1","mode":"canli"}` | Canlı: hazırlık (yetenek zarı, inisiyatif) commit edilir |
| `{"action":"start","kind":"arena","opponent":"<karakter uuid>"}` | PvP, yalnızca Gambit |
| `{"action":"turn","battle_id":"…","act":{"k":"yetenek","v":"sov_kalkan_darbesi"}}` | Canlı tur (`temel_saldiri` / `yetenek` / `iksir` 1–2) |
| `{"action":"resolve","battle_id":"…"}` | Açık savaşı Taktik Planı ile bitir |
| `{"action":"state"}` | Açık savaşın durumu |

Yanıt: `{"battle_id","kind","mode","status","version","result?","rewards?","view","log"}`.
`log` yalnızca bu istekte eklenen satırlardır. Yanıtta tohum **hiçbir zaman** yoktur.
Hata: `{"error":{"code":"IG_…","message":"…"}}` — 400, 401 (`IG_AUTH`), 404 (`IG_NO_BATTLE`),
409 (`IG_CONFLICT` eşzamanlı istek, `IG_ENGINE`), 413, 500 (`IG_REPLAY`, `IG_INTERNAL`; iç
ayrıntı sızdırılmaz).

- Kullanıcı kodda `/auth/v1/user` ile doğrulanır; işlev `verify_jwt = false` ile dağıtılır
  (yeni anahtar sisteminde ağ geçidi JWT denetimi yapmaz).
- Gizli anahtar yalnızca sunucuda okunur: `SUPABASE_SECRET_KEYS.default`, yoksa
  `SUPABASE_SERVICE_ROLE_KEY` (Supabase ikisini de işleve kendisi verir; ek sır gerekmez).
- Dış bağımlılık yok (yalnızca `fetch`); `svc_battle_*` çağrıları `game` şemasına
  `Content-Profile: game` ile gider.
- Dağıtılan paket `battle/` ile `_shared/` dosyalarıdır (giriş: `battle/index.ts`). Yalnızca tip
  içeren `engine/types.ts` paketleyici tarafından atlanır (her yerde `import type`); bu beklenir.
- Motor kurallarını değiştiren her dağıtım `ENGINE_VERSION`'ı artırmalıdır: açık kalmış eski
  sürüm savaşları `IG_ENGINE` (409) alır ve yeniden oynatılmaz.

## 6. Testler

```bash
npm run test:engine                                     # 85 birim testi (Node ≥ 22.6)
PGHOST=/var/lib/postgresql PGPORT=54329 supabase/tests/run_local.sh   # SQL + uçtan uca
```

| Dosya | Kapsam |
| --- | --- |
| `rules.test.ts` | stat mod, ustalık, DEX sınırı, AC, can, ZZ, Nat 1/20, Kanlı Sis yüzdesi, zar ayrıştırma, Avantaj/Dezavantaj, tohumlu RNG |
| `combat.test.ts` | Nat 20 ×2 zar, Nat 1, isabet formülü, yetenek zarı, kurtarma (yarı hasar, DoT), direnç/zayıflık/bağışıklık, sersem, susturma, lanet, işaretli, zırh delme |
| `passives.test.ts` | 6 sınıf pasifi + 6 Yadigâr pasifi |
| `mist.test.ts` | 14/15/16. tur hasarları, DoT, Sisin Evladı, ayarlanabilir eşik, tur sınırı |
| `gambit.test.ts` | öncelik, yapılamayan satır, 5 satır sınırı, her koşul, savaşta bekleme süreleri, iksir sınırı, PvP |
| `live.test.ts` | canlı = yeniden oynatma, eylem doğrulama, tur içi geçersizleşme, 1.200 rastgele savaşlık özellik testi |
| `flow.test.ts` | iksirler, inisiyatif eşitliği, zindan dalgaları, boss can havuzu |
| `service.test.ts` | servis akışı (sahte DB), sürüm çakışması, determinizm bekçisi, BigInt tohum, PostgREST başlıkları, HTTP işleyici |
| `supabase/tests/engine_e2e.ts` | yerel PostgreSQL'de gerçek `svc_battle_*`: 6 sınıf kontrat, canlı mod, zindan, arena, boss, kelle, 18 karışık savaşın tohumdan yeniden üretimi |
