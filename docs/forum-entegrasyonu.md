# malikaneforum.tr · Interregnum rozeti, mini kart ve menü bağlantısı

Forum şablonuna **tek betik** eklenir; veri tarafı zaten canlıdır (yeni migrasyon yok).

## 1. Veri (salt-okunur, anon)

`game.public_cards(p_users uuid[])` (migrasyon 10; `SECURITY DEFINER`, `anon` + `authenticated`). Giriş: forum
`profiles.id` (= auth kullanıcı kimliği) listesi, en çok 100. Yalnızca `public_card = true` olan karakterler döner.

| Alan | Anlamı |
|---|---|
| `user_id` | giriş kimliği |
| `karakter_adi`, `sinif`, `sinif_id`, `seviye` | karakter özeti |
| `cemiyet`, `cemiyet_etiketi` | cemiyet adı / etiketi (yoksa `null`) |
| `arena_unvani` | Darağacı Meydanı unvanı |
| `unvan`, `cerceve_url` | seçili kozmetikler |
| `portre_url` | `game-assets` içindeki yağlı boya portre (herkese açık kova) |

Envanter, altın, e-posta, enerji vb. **hiçbir zaman** dönmez. Oyuncu kartını oyundan gizlerse (`character_profile_update`)
satır hiç dönmez. Elle deneme:

```bash
curl -s -X POST "$SUPABASE_URL/rest/v1/rpc/public_cards" -H "apikey: $PUBLISHABLE_KEY" \
  -H "Content-Profile: game" -H "Content-Type: application/json" -d '{"p_users":["<profil-uuid>"]}'
```

## 2. Ön yüz

Tema alt bilgisine (tüm sayfalarda yüklenen yere) bir satır:

```html
<script src="https://brksnatn.github.io/-nterregnum/forum/interregnum-card.js" defer
        data-menu="#ana-menu" data-menu-label="Interregnum"></script>
```

- `data-menu`: menü kapsayıcısının CSS seçicisi. `UL/OL` ise `<li>`, değilse doğrudan `<a>` eklenir (iki kez eklenmez). Boşsa menü bağlantısı eklenmez.
- İsteğe bağlı: `data-game-url`, `data-supabase-url`, `data-anon-key` (varsayılanlar canlı proje ve yayındaki oyun).

Profil sayfasına ve mesaj altı imzaya, yazarın kimliğiyle işaretleme koyun (şablon motorunuzun değişkeniyle):

```html
<!-- mesaj altı imza: 88×31 rozet -->
<span data-interregnum-user="{{ yazar.id }}" data-interregnum-variant="badge"></span>

<!-- profil sayfası: yağlı boya portreli mini kart -->
<div data-interregnum-user="{{ profil.id }}"></div>
```

Davranış:

- Sayfadaki tüm işaretler **tek toplu istekte** (≤100 kimlik) sorgulanır; sonuç önbelleğe alınır.
- Karakter yoksa / kart gizliyse / istek başarısızsa öğe **boş kalır**; hiçbir şey eklenmez, hata fırlatılmaz.
- Sonradan yüklenen gönderiler (sonsuz kaydırma vb.) `MutationObserver` ile otomatik işlenir.
- Kart `Shadow DOM` içinde çizilir; forum CSS'i kartı bozmaz, kart forumu bozmaz. Tüm metin `textContent` ile yazılır
  (karakter adı vb. kullanıcı girdisi HTML olarak yorumlanmaz); portre yalnızca Supabase projesinin `https` adresinden yüklenir.
- Rozet: 88×31 SVG (resim dosyası yok), tıklayınca oyuna gider. Kart: Sınıf, Seviye, Cemiyet, Arena unvanı, «OYUNA GEÇ».

CSP kullanıyorsanız: `script-src https://brksnatn.github.io`, `connect-src https://adxsesfclazxalryucwb.supabase.co`,
`img-src https://adxsesfclazxalryucwb.supabase.co`.
