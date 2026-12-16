// Giriş sonrası ana ekran: map/capital.webp üzerinde 8 tıklanabilir mekân.
// Kuzgun Hanı ve Karakter Odası açık; diğerleri "Yakında Açılıyor" parşömeniyle karşılanır.
import { assetUrl } from '../lib/supabase.js'
import { h, mount, setScene } from '../ui/dom.js'
import { showScroll } from '../ui/scroll.js'

// Konumlar haritanın yüzdesi olarak: x/y = sol-üst köşe, w/h = boyut (2560×1440 görsele göre).
// `open` mekânlar ekran adına gider; diğerlerinde `soon` metni parşömen penceresinde gösterilir.
export const LOCATIONS = [
  { id: 'sinir_kapisi', name: 'Sınır Kapısı', x: 14, y: 20, w: 17, h: 24, scene: 'battle_bg',
    soon: 'Surların dışında kontratlar ve seferler seni bekleyecek. Kapı nöbetçileri henüz mühürlerini çözmedi.' },
  { id: 'katedral_mahzeni', name: 'Katedral Mahzeni', x: 44, y: 4, w: 17, h: 46,
    soon: 'Mahzenin merdivenleri taş kapıyla kapalı. Rahipler, aşağıda uyuyanları uyandırmadan önce ayini tamamlıyor.' },
  { id: 'cemiyet_konaklari', name: 'Cemiyet Konakları', x: 75, y: 5, w: 22, h: 34,
    soon: 'Cemiyetlerin kapıları henüz davetsiz misafire açılmıyor. Loncalar kurulduğunda ilk sen duyacaksın.' },
  { id: 'kuzgun_hani', name: 'Kuzgun Hanı', x: 23, y: 42, w: 22, h: 29, open: 'han' },
  { id: 'simyaci_zirhci', name: 'Simyacı & Zırhçı Atölyesi', x: 61, y: 20, w: 11, h: 52,
    soon: 'Kule atölyesinin kazanları daha yeni kaynamaya başladı. Zırhlar ve karışımlar çok yakında tezgâhta.' },
  { id: 'daragaci_meydani', name: 'Darağacı Meydanı', x: 50, y: 73, w: 22, h: 25, scene: 'arena_bg',
    soon: 'Meydan kalabalığı hazır, ip ve sahne hazır; yalnızca meydan okuyacak kimse yok. Oyuncu karşılaşmaları yapım aşamasında.' },
  { id: 'demirci_saatci', name: 'Demirci & Saatçi Çarşısı', x: 72, y: 58, w: 27, h: 38,
    soon: 'Körükler henüz ısınıyor, çarkların dişlileri yağlanıyor. Çarşı kapılarını yakında açacak.' },
  { id: 'kara_borsa', name: 'Kara Borsa', x: 0, y: 63, w: 18, h: 33,
    soon: 'Kemerin altındaki tüccarlar kimseye bir şey söylemiyor. Borsa, ancak vakti gelince fısıltıyla açılacak.' },
]

export function renderMap(root, { character, portraitPath, onHan, onRoom, onReload, onLogout }) {
  setScene(null)
  const go = { han: onHan, room: onRoom }
  const spots = LOCATIONS.map((l) =>
    h(
      'button',
      {
        type: 'button',
        class: `spot${l.open ? ' open' : ''}`,
        style: { left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%` },
        'aria-label': l.open ? l.name : `${l.name} (yakında açılıyor)`,
        onclick: (ev) =>
          l.open
            ? go[l.open]()
            : showScroll({
                title: l.name,
                text: l.soon,
                image: l.scene ? assetUrl(`scenes/${l.scene}.webp`) : null,
                returnFocus: ev.currentTarget,
              }),
      },
      h('span', { class: 'plaque' }, l.name, !l.open && h('em', null, 'Yakında')),
    ),
  )

  mount(
    root,
    h(
      'div',
      { class: 'page wide' },
      h('div', { class: 'topbar' },
        h('div', { class: 'brand' }, 'Interregnum', h('small', null, character ? `${character.name} · Şehir` : 'Şehir')),
        h('div', { class: 'row' },
          h('button', { class: 'avatar-btn', onclick: onRoom, 'aria-label': 'Karakter Odası' },
            portraitPath && h('img', { src: assetUrl(portraitPath), alt: '' }), h('span', null, 'Karakter Odası')),
          h('button', { class: 'ghost small', onclick: onReload }, 'Yenile'),
          h('button', { class: 'ghost small', onclick: onLogout }, 'Çıkış'))),
      h('div', { class: 'citymap frame' },
        h('div', { class: 'citymap-stage' },
          h('img', { src: assetUrl('map/capital.webp'), alt: 'Şehir haritası: sur kapısı, katedral, cemiyet konakları, han, atölyeler, darağacı meydanı, çarşı ve kara borsa', decoding: 'async' }),
          spots)),
      h('p', { class: 'muted small', style: { marginTop: '.75rem' } }, 'Bir mekâna dokun. Kuzgun Hanı ve Karakter Odası açık; diğer mekânlar yapım aşamasında.'),
    ),
  )
}
