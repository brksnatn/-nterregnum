// Demirci & Saatçi Çarşısı: NPC dükkânı. Teklifler, fiyatlar ve nadirlikler sunucudan gelir (game.shop_offers);
// satın alma ve geri satma game.shop_buy / game.shop_sell RPC'leriyle atomik yapılır.
import { compareRows } from '../ui/comparison.js'
import { equipBlock, summarize, withEquipped } from '../ui/loadout.js'
import { buildingHeader, tabBar, confirmPanel } from '../ui/shell.js'
import { errorText, myItems, shopBuy, shopOffers, shopSell } from '../lib/api.js'
import { h, mount, nf, setScene } from '../ui/dom.js'
import { SLOT_NAME, itemCard, stackIcon, rarityName } from '../ui/items.js'

const GROUPS = [
  ['Silahlar ve Yan El', ['ana_silah', 'yan_el']],
  ['Zırhlar', ['baslik', 'govde', 'eldiven', 'cizme', 'pelerin']],
  ['Tılsım, Yüzük ve Kemer', ['yuzuk', 'tilsim', 'iksir_kemeri']],
]

export async function renderShop(root, { character, catalog, onMap }) {
  setScene(null)
  let tab = 'smith'
  let equipped = []
  let slot = ''
  let rarity = ''
  let affordable = false
  let data = null
  let bag = []
  let busy = false
  let note = null // { ok, text }
  const qtys = {}

  const body = h('div')
  const goldChip = () => h('span', { class: 'chip brass gold-chip' }, `${nf.format(data?.gold ?? character.gold)} altın`)

  async function refresh() {
    const [d, items] = await Promise.all([shopOffers(), myItems()])
    equipped = items.filter(i => i.equipped)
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
        stackIcon(catalog, o.def_id, 'item-ico lg'),
        h('div', { class: 'item-body' },
          h('div', { class: 'item-name' }, def.name),
          h('div', { class: 'item-sub' }, `${rarityName(catalog, o.rarity)} · Savaş iksiri`),
          h('div', { class: 'item-lines' }, h('li', null, def.description))),
        h('div', { class: 'buy-box' }, qty, h('button', { class: 'primary small', disabled: busy || !!reason, title: reason, onclick: () => run(() => shopBuy(o.id, q), `${def.name} ×${q} alındı.`) }, `Satın Al · ${nf.format(total)}`), reason && h('div', { class: 'muted small' }, reason)))
    }
    const reason = o.sold ? 'Satıldı' : bagFull ? 'Çantan dolu.' : o.price > data.gold ? 'Yeterli altının yok.' : ''
    const item = { ...o, slot: catalog.baseById[o.base_id].slot, upgrade: 0 }
    const worn = equipped.find(i => i.slot === item.slot)
    const block = equipBlock(catalog, character, equipped, item)
    const comparison = block
      ? h('span', { class: 'small muted' }, 'Kuşanma engeli · ' + block)
      : h('details', { class: 'offer-compare' },
          h('summary', null, worn ? catalog.baseById[worn.base_id].name + ' ile karşılaştır' : 'Kuşanınca ne değişir?'),
          compareRows(summarize(catalog, character, equipped), summarize(catalog, character, withEquipped(catalog, equipped, item))))
    return itemCard(catalog, o, {
      className: o.sold ? 'sold' : '',
      footer: h('div', { class: 'buy-box' },
        !o.sold && comparison,
        h('button', { class: 'primary small', disabled: busy || !!reason, title: reason, onclick: () => run(() => shopBuy(o.id), `${catalog.baseById[o.base_id].name} çantana eklendi.`) }, o.sold ? 'Satıldı' : `Satın Al · ${nf.format(o.price)}`),
        reason && !o.sold && h('div', { class: 'muted small' }, reason)),
    })
  }

  function buyTab() {
    const slotOf = o => o.kind === 'potion' ? 'potion' : catalog.baseById[o.base_id].slot
    const stock = data.offers.filter(o => (o.kind === 'potion' || GROUPS[2][1].includes(slotOf(o))) === (tab === 'clock'))
    const offers = stock.filter(o => (!slot || slotOf(o) === slot) && (!rarity || o.rarity === rarity) && (!affordable || (!o.sold && o.price <= data.gold)))
    const filter = (label, ids, current, title, change) => h('label', null, label,
      h('select', { onchange: ev => { change(ev.target.value); draw() } },
        h('option', { value: '' }, 'Tümü'),
        [...new Set(ids)].map(id => h('option', { value: id, selected: current === id }, title(id)))))
    const controls = h('div', { class: 'shop-filters' },
      filter('Tür', stock.map(slotOf), slot, id => SLOT_NAME[id] || 'İksir', v => { slot = v }),
      filter('Nadirlik', stock.map(o => o.rarity), rarity, id => rarityName(catalog, id), v => { rarity = v }),
      h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: affordable, onchange: ev => { affordable = ev.target.checked; draw() } }), 'Altınımın yettikleri'),
      h('span', { class: 'chip brass' }, offers.length + ' teklif'))
    const sections = GROUPS.map(([title, slots]) => {
      const list = offers.filter((o) => o.kind === 'item' && slots.includes(catalog.baseById[o.base_id].slot))
      return list.length > 0 ? h('section', null, h('h3', null, title), h('div', { class: 'offer-grid' }, list.map(offerCard))) : null
    })
    const potions = offers.filter((o) => o.kind === 'potion')
    return h('div', { class: 'stack' },
      controls,
      !offers.length && h('p', { class: 'notice' }, stock.length ? 'Filtrelere uygun teklif yok.' : 'Bugün bu tezgâhta mal yok.'),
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
          h('button', { class: 'small', disabled: busy || price < 1, onclick: async () => {
            if (await confirmPanel('Eşyayı sat', `${catalog.baseById[it.base_id].name} ${nf.format(price)} altına satılsın mı?`, 'Sat')) run(() => shopSell(it.id), `${catalog.baseById[it.base_id].name} ${nf.format(price)} altına satıldı.`)
          } }, `Sat · ${nf.format(price)}`),
          it.bound_at && h('div', { class: 'muted small' }, 'Bağlı eşya')) })
      })) : h('p', { class: 'muted' }, 'Çantanda satılacak eşya yok.'))
  }

  function draw() {
    mount(
      body,
      buildingHeader('Demirci & Saatçi Çarşısı', onMap,
        [goldChip(), h('span', null, `Çanta ${data.bag_used} / ${data.bag_size}`)]),
      note && h('div', { class: note.ok ? 'notice' : 'alert', role: note.ok ? 'status' : 'alert' }, note.text),
      h('div', { class: 'frame' },
        tabBar([['smith', 'Demirci'], ['clock', 'Saatçi'], ['sell', 'Eşya Sat']], tab, id => {
          tab = id
          slot = rarity = ''
          note = null
          draw()
        }),
        tab === 'sell' ? sellTab() : buyTab()))
  }

  mount(root, h('div', { class: 'page wide venue shop-hall' }, body))
  mount(body, h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Tezgâh hazırlanıyor…')))
  try {
    await refresh()
    draw()
  } catch (e) {
    mount(body, h('div', { class: 'frame' }, h('h2', null, 'Çarşıya ulaşılamadı'), h('div', { class: 'alert' }, errorText(e)), h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => renderShop(root, { character, catalog, onMap }) }, 'Tekrar dene'), h('button', { onclick: onMap }, 'Şehir Haritası'))))
  }
}
