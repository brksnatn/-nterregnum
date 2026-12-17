// Giriş sonrası ana ekran: map/capital.webp üzerinde 8 tıklanabilir mekân.
// Kuzgun Hanı, Demirci & Saatçi Çarşısı, Atölye, Katedral/Sınır Kapısı, Darağacı Meydanı, Kara Borsa, Cemiyet Konakları ve Karakter Odası açık; diğerleri "Yakında Açılıyor" parşömeniyle karşılanır.
import { artwork, statusPanel } from '../ui/shell.js'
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

// Hızlı erişim sırası, mobilde üç sütun.
const QUICK = [
  ['han', 'Kuzgun Hanı'], ['room', 'Karakter Odası'], ['dungeon', 'Katedral', 'solo'], ['dungeon', 'Sınır Kapısı', 'boss'],
  ['shop', 'Çarşı'], ['workshop', 'Atölye'], ['arena', 'Arena'], ['market', 'Kara Borsa'], ['guild', 'Cemiyetler'],
]

export function renderMap(root, { onHan, onRoom, onShop, onDungeon, onWorkshop, onArena, onMarket, onGuild }) {
  setScene(null)
  const go = { han: onHan, room: onRoom, shop: onShop, dungeon: onDungeon, workshop: onWorkshop, arena: onArena, market: onMarket, guild: onGuild }
  // Kaydırılmış bir haritada tabelayı görünür alanın içinde tut.
  function placeSign(spot) {
    const sign = spot.querySelector('.plaque')
    const rect = spot.getBoundingClientRect()
    const x = rect.left + rect.width / 2
    const y = rect.top + rect.height * .78
    const half = sign.offsetWidth / 2 + 14
    const bounds = area.getBoundingClientRect()
    const stage = spot.parentElement.getBoundingClientRect()
    const left = Math.max(stage.left, bounds.left)
    const right = Math.min(stage.right, bounds.right)
    const center = Math.max(left + half, Math.min(x, right - half))
    const bottom = Math.max(bounds.top + sign.offsetHeight + 10, Math.min(y, bounds.bottom - 12))
    sign.style.left = (center - rect.left) + 'px'
    sign.style.bottom = (rect.bottom - bottom) + 'px'
  }

  const spots = LOCATIONS.map((l) =>
    h(
      'button',
      {
        type: 'button',
        dataset: { location: l.id },
        onpointerenter: ev => placeSign(ev.currentTarget),
        onfocus: ev => {
          const spot = ev.currentTarget
          if (spot.matches(':focus-visible')) spot.scrollIntoView({ block: 'nearest', inline: 'center' })
          placeSign(spot)
        },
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
      artwork('map/capital.webp', {
        alt: 'Başkent haritası', fetchpriority: 'high',
        onMissing: () => mount(area, statusPanel('Harita yüklenemedi. Aşağıdaki şeritten bir mekân seçebilirsin.', { kind: 'error' })),
      }),
      spots))
  mount(
    root,
    h('section', { class: 'citymap-wrap', 'aria-label': 'Şehir Haritası' },
      area,
      h('nav', { class: 'quickbar', 'aria-label': 'Hızlı erişim' },
        QUICK.map(([id, label, tab]) => h('button', {
          type: 'button', class: 'small', onclick: () => go[id](tab),
          title: LOCATIONS.find(l => l.open === id && l.tab === tab)?.name || label,
        }, label)))),
  )
  const alignSign = () => {
    area.querySelectorAll('.spot:focus-visible, .spot:hover').forEach(placeSign)
  }
  area.addEventListener('scroll', alignSign, { passive: true })
  const observer = new ResizeObserver(() => {
    if (!area.isConnected) observer.disconnect()
    else {
      const focused = area.querySelector('.spot:focus-visible')
      if (focused) focused.scrollIntoView({ block: 'nearest', inline: 'center' })
      else area.scrollLeft = (area.scrollWidth - area.clientWidth) / 2
      alignSign()
    }
  })
  observer.observe(area)
}
