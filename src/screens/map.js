// Giriş sonrası ana ekran: map/capital.webp üzerinde 8 tıklanabilir mekân.
// Kuzgun Hanı, Demirci & Saatçi Çarşısı, Atölye, Katedral/Sınır Kapısı, Darağacı Meydanı, Kara Borsa, Cemiyet Konakları ve Karakter Odası açık; diğerleri "Yakında Açılıyor" parşömeniyle karşılanır.
import { assetUrl } from '../lib/supabase.js'
import { h, mount, setScene } from '../ui/dom.js'
import { showScroll } from '../ui/scroll.js'

// Konumlar haritanın yüzdesi olarak: x/y = sol-üst köşe, w/h = boyut (2560×1440 görsele göre).
// `open` mekânlar ekran adına gider; diğerlerinde `soon` metni parşömen penceresinde gösterilir.
export const LOCATIONS = [
  { id: 'sinir_kapisi', name: 'Sınır Kapısı', x: 14, y: 20, w: 17, h: 24, scene: 'battle_bg', open: 'dungeon', tab: 'boss' },
  { id: 'katedral_mahzeni', name: 'Katedral Mahzeni', x: 44, y: 4, w: 17, h: 46, open: 'dungeon', tab: 'solo' },
  { id: 'cemiyet_konaklari', name: 'Cemiyet Konakları', x: 75, y: 5, w: 22, h: 34, open: 'guild' },
  { id: 'kuzgun_hani', name: 'Kuzgun Hanı', x: 23, y: 42, w: 22, h: 29, open: 'han' },
  { id: 'simyaci_zirhci', name: 'Simyacı & Zırhçı Atölyesi', x: 61, y: 20, w: 11, h: 52, open: 'workshop' },
  { id: 'daragaci_meydani', name: 'Darağacı Meydanı', x: 50, y: 73, w: 22, h: 25, scene: 'arena_bg', open: 'arena' },
  { id: 'demirci_saatci', name: 'Demirci & Saatçi Çarşısı', x: 72, y: 58, w: 27, h: 38, open: 'shop' },
  { id: 'kara_borsa', name: 'Kara Borsa', x: 0, y: 63, w: 18, h: 33, open: 'market' },
]

// Hızlı erişim şeridindeki sıra (tek satır; dar ekranlarda yatay kayar).
const QUICK = [
  ['han', 'Kuzgun Hanı'], ['room', 'Karakter Odası'], ['dungeon', 'Katedral Mahzeni', 'solo'], ['dungeon', 'Sınır Kapısı', 'boss'],
  ['shop', 'Çarşı'], ['workshop', 'Atölye'], ['arena', 'Darağacı'], ['market', 'Kara Borsa'], ['guild', 'Cemiyetler'],
]

export function renderMap(root, { onHan, onRoom, onShop, onDungeon, onWorkshop, onArena, onMarket, onGuild }) {
  setScene(null)
  const go = { han: onHan, room: onRoom, shop: onShop, dungeon: onDungeon, workshop: onWorkshop, arena: onArena, market: onMarket, guild: onGuild }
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
            ? go[l.open](l.tab)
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

  const area = h('div', { class: 'citymap-area' },
    h('div', { class: 'citymap-stage' },
      h('img', { src: assetUrl('map/capital.webp'), alt: 'Şehir haritası: sur kapısı, katedral, cemiyet konakları, han, atölyeler, darağacı meydanı, çarşı ve kara borsa', decoding: 'async' }),
      spots))
  mount(
    root,
    h('div', { class: 'citymap-wrap' },
      area,
      h('nav', { class: 'quickbar', 'aria-label': 'Hızlı erişim' },
        QUICK.map(([id, label, tab]) => h('button', { type: 'button', class: 'small', onclick: () => go[id](tab) }, label)))),
  )
  // Dikey ekranda kaydırılabilir haritayı ortadan başlat.
  requestAnimationFrame(() => { area.scrollLeft = (area.scrollWidth - area.clientWidth) / 2 })
}
