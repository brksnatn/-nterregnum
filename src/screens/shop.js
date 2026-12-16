// Demirci & Saatçi Çarşısı: NPC dükkânı. Teklifler, fiyatlar ve nadirlikler sunucudan gelir (game.shop_offers);
// satın alma ve geri satma game.shop_buy / game.shop_sell RPC'leriyle atomik yapılır.
import { errorText, myItems, shopBuy, shopOffers, shopSell } from '../lib/api.js'
import { h, mount, nf, setScene } from '../ui/dom.js'
import { SLOT_NAME, itemCard, itemIcon, rarityName } from '../ui/items.js'

const GROUPS = [
  ['Silahlar ve Yan El', ['ana_silah', 'yan_el']],
  ['Zırhlar', ['baslik', 'govde', 'eldiven', 'cizme', 'pelerin']],
  ['Tılsım, Yüzük ve Kemer', ['yuzuk', 'tilsim', 'iksir_kemeri']],
]

export async function renderShop(root, { character, catalog, onMap, onRoom, onLogout }) {
  setScene(null)
  let tab = 'buy'
  let data = null
  let bag = []
  let busy = false
  let note = null // { ok, text }
  const qtys = {}

  const body = h('div')
  const goldChip = () => h('span', { class: 'chip brass gold-chip' }, `${nf.format(data?.gold ?? character.gold)} altın`)

  async function refresh() {
    const [d, items] = await Promise.all([shopOffers(), myItems()])
    data = d
    bag = items.filter((i) => !i.equipped)
  }

  async function run(fn, okText) {
    if (busy) return
    busy = true
    note = null
    draw()
    try { await fn(); await refresh(); note = { ok: true, text: okText } } catch (e) { note = { ok: false, text: errorText(e) } }
    busy = false
    draw()
  }

  const sellPrice = (it) => {
    const base = catalog.baseById[it.base_id]
    return Math.floor(base.price * (data.sell_mult?.[it.rarity] ?? 1) * data.sell_pct)
  }

  function offerCard(o) {
    const bagFull = data.bag_used >= data.bag_size
    if (o.kind === 'potion') {
      const def = catalog.stackById[o.def_id]
      const q = Math.min(Math.max(qtys[o.id] || 1, 1), data.potion_max_buy)
      const total = o.price * q
      const reason = total > data.gold ? 'Yeterli altının yok.' : ''
      const qty = h('input', { type: 'number', min: 1, max: data.potion_max_buy, value: q, 'aria-label': 'Adet', onchange: () => { qtys[o.id] = Number(qty.value); draw() } })
      return h('div', { class: `item-card rar-${o.rarity}` },
        h('span', { class: 'item-ico lg ph-ico potion' }, h('span', { class: 'flask' }, '⚗')),
        h('div', { class: 'item-body' },
          h('div', { class: 'item-name' }, def.name),
          h('div', { class: 'item-sub' }, `${rarityName(catalog, o.rarity)} · Savaş iksiri`),
          h('div', { class: 'item-lines' }, h('li', null, def.description))),
        h('div', { class: 'buy-box' }, qty, h('button', { class: 'primary small', disabled: busy || !!reason, title: reason, onclick: () => run(() => shopBuy(o.id, q), `${def.name} ×${q} alındı.`) }, `Satın Al · ${nf.format(total)}`), reason && h('div', { class: 'muted small' }, reason)))
    }
    const reason = o.sold ? 'Satıldı' : bagFull ? 'Çantan dolu.' : o.price > data.gold ? 'Yeterli altının yok.' : ''
    return itemCard(catalog, o, {
      className: o.sold ? 'sold' : '',
      footer: h('div', { class: 'buy-box' },
        h('button', { class: 'primary small', disabled: busy || !!reason, title: reason, onclick: () => run(() => shopBuy(o.id), `${catalog.baseById[o.base_id].name} çantana eklendi.`) }, o.sold ? 'Satıldı' : `Satın Al · ${nf.format(o.price)}`),
        reason && !o.sold && h('div', { class: 'muted small' }, reason)),
    })
  }

  function buyTab() {
    const offers = data.offers
    const sections = GROUPS.map(([title, slots]) => {
      const list = offers.filter((o) => o.kind === 'item' && slots.includes(catalog.baseById[o.base_id].slot))
      return list.length > 0 ? h('section', null, h('h3', null, title), h('div', { class: 'offer-grid' }, list.map(offerCard))) : null
    })
    const potions = offers.filter((o) => o.kind === 'potion')
    return h('div', { class: 'stack' },
      h('p', { class: 'muted serif' }, 'Tezgâhtaki mallar her gün yenilenir ve yalnızca sana göre dizilir. Fiyatları demirci belirler; pazarlık yok.'),
      sections,
      potions.length > 0 ? h('section', null, h('h3', null, 'Savaş İksirleri'), h('div', { class: 'offer-grid' }, potions.map(offerCard))) : null)
  }

  function sellTab() {
    const rows = bag.filter((i) => !i.listed)
    return h('div', { class: 'stack' },
      h('p', { class: 'muted serif' }, `Saatçi çıraklarına eşyalarını satabilirsin; verdikleri fiyat alış fiyatının yaklaşık %${Math.round(data.sell_pct * 100)}’i. Kuşanılı eşyalar ve Kara Borsa’daki eşyalar satılamaz.`),
      rows.length ? h('div', { class: 'offer-grid' }, rows.map((it) => {
        const price = sellPrice(it)
        return itemCard(catalog, it, { footer: h('div', { class: 'buy-box' },
          h('button', { class: 'small', disabled: busy || price < 1, onclick: () => {
            if (confirm(`${catalog.baseById[it.base_id].name} ${nf.format(price)} altına satılsın mı?`)) run(() => shopSell(it.id), `${catalog.baseById[it.base_id].name} ${nf.format(price)} altına satıldı.`)
          } }, `Sat · ${nf.format(price)}`),
          it.bound_at && h('div', { class: 'muted small' }, 'Bağlı eşya')) })
      })) : h('p', { class: 'muted' }, 'Çantanda satılacak eşya yok.'))
  }

  function draw() {
    const nav = h('div', { class: 'row' },
      h('button', { class: 'small', onclick: onMap }, 'Şehir Haritası'),
      h('button', { class: 'small', onclick: onRoom }, 'Karakter Odası'),
      h('button', { class: 'ghost small', onclick: onLogout }, 'Çıkış'))
    mount(
      body,
      h('div', { class: 'topbar' },
        h('div', { class: 'brand' }, 'Demirci & Saatçi Çarşısı', h('small', null, 'Interregnum')),
        h('div', { class: 'row' }, goldChip(), h('span', { class: 'chip' }, `Çanta ${data.bag_used} / ${data.bag_size}`), nav)),
      note && h('div', { class: note.ok ? 'notice' : 'alert', role: note.ok ? 'status' : 'alert' }, note.text),
      h('div', { class: 'frame' },
        h('div', { class: 'tabs', role: 'tablist' },
          h('button', { role: 'tab', 'aria-selected': String(tab === 'buy'), class: tab === 'buy' ? 'on' : '', onclick: () => { tab = 'buy'; draw() } }, 'Satın Al'),
          h('button', { role: 'tab', 'aria-selected': String(tab === 'sell'), class: tab === 'sell' ? 'on' : '', onclick: () => { tab = 'sell'; draw() } }, 'Sat')),
        tab === 'buy' ? buyTab() : sellTab()))
  }

  mount(root, h('div', { class: 'page wide' }, body))
  mount(body, h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Tezgâh hazırlanıyor…')))
  try {
    await refresh()
    draw()
  } catch (e) {
    mount(body, h('div', { class: 'frame' }, h('h2', null, 'Çarşıya ulaşılamadı'), h('div', { class: 'alert' }, errorText(e)), h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => renderShop(root, { character, catalog, onMap, onRoom, onLogout }) }, 'Tekrar dene'), h('button', { onclick: onMap }, 'Şehir Haritası'))))
  }
}
