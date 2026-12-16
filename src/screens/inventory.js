// Karakter Odası · Kuşanım: ortada büyük portre, iki yanda simetrik 10 ekipman yuvası (kâğıt bebek), altında çanta.
// Çantadaki eşyanın üzerine gelince karşılaştırma kartı (AC / hasar / stat farkı yeşil-kırmızı) açılır.
// Kuşanma kuralları (seviye, gereksinim, zırh ağırlığı, çift elli, bağlanma) sunucuda (game.equip / game.unequip).
import { beltSet, equipItem, errorText, myBelt, myItems, myStacks, unequipSlot } from '../lib/api.js'
import { STAT_LABEL, STATS, h, mount, signed } from '../ui/dom.js'
import { SLOT_NAME, itemCard, itemIcon, rarityName } from '../ui/items.js'
import { equipBlock, summarize, withEquipped } from '../ui/loadout.js'
import { portrait } from '../ui/parts.js'

// Simetrik yerleşim: sol = silah ve zırh, sağ = yan el ve takılar.
const LEFT = ['ana_silah', 'baslik', 'govde', 'eldiven', 'cizme']
const RIGHT = ['yan_el', 'pelerin', 'yuzuk', 'tilsim', 'iksir_kemeri']

const delta = (n) => (n === 0 ? null : h('span', { class: `delta ${n > 0 ? 'up' : 'down'}` }, ` ${n > 0 ? '▲' : '▼'}${Math.abs(n)}`))
const dmgText = (s) => [s.weapon, ...s.extra].join(' + ') + (s.dmgFlat ? ` ${signed(s.dmgFlat)}` : '')

/** Karşılaştırma satırları: yalnızca değişen değerler (yoksa "fark yok"). */
function compareRows(cur, next) {
  const rows = []
  const add = (k, a, b, fmt = (x) => x) => { if (a !== b) rows.push(h('span', { class: 'k' }, k), h('span', { class: 'v' }, fmt(b)), delta(b - a) || h('span')) }
  add('Zırh Sınıfı', cur.ac, next.ac)
  add('Azami can', cur.hp, next.hp)
  add('İsabet', cur.hit, next.hit, signed)
  add('İnisiyatif', cur.init, next.init, signed)
  add('Kurtarma', cur.save, next.save, signed)
  add('Zırh delme', cur.pierce, next.pierce)
  for (const k of STATS) add(STAT_LABEL[k], cur.stats[k], next.stats[k])
  if (dmgText(cur) !== dmgText(next)) rows.push(h('span', { class: 'k' }, 'Hasar'), h('span', { class: 'v' }, dmgText(next)), h('span', { class: 'muted small' }, `önce ${dmgText(cur)}`))
  return rows.length ? h('div', { class: 'cmp-rows' }, rows) : h('div', { class: 'muted small' }, 'Savaş değerlerinde fark yok.')
}

export async function renderInventory(box, { state, catalog, portraitPath, aside }) {
  const c = state.character
  const cls = catalog.classById[c.class_id]
  const bagSize = state.bag_size || 40
  let items = []
  let stacks = []
  let belt = []
  let selected = null // eşya kimliği
  let busy = false
  let message = null
  let pop = null

  const load = async () => { [items, stacks, belt] = await Promise.all([myItems(), myStacks(), myBelt()]) }
  const equippedList = () => items.filter((i) => i.equipped)
  const bagList = () => items.filter((i) => !i.equipped)
  const select = (id) => { selected = selected === id ? null : id; draw() }

  async function act(fn) {
    if (busy) return
    busy = true
    message = null
    draw()
    try { await fn(); await load() } catch (e) { message = errorText(e) }
    busy = false
    if (selected && !items.some((i) => i.id === selected)) selected = null
    draw()
  }

  // ---- üzerine gelince karşılaştırma kartı (yalnızca fare) ------------------------------------------------
  const hidePop = () => { pop?.remove(); pop = null }
  function showPop(ev, it) {
    if (ev.pointerType && ev.pointerType !== 'mouse') return
    hidePop()
    const eq = equippedList()
    const cur = summarize(catalog, c, eq)
    let body
    if (it.equipped) {
      body = h('div', { class: 'cmp-title' }, 'Kuşanılı')
    } else {
      const block = equipBlock(catalog, c, eq, it)
      const worn = eq.find((e) => e.slot === it.slot)
      body = [
        h('div', { class: 'cmp-title' }, worn ? `Kuşanılı ${catalog.baseById[worn.base_id].name} yerine` : `${SLOT_NAME[it.slot]} boş · kuşanınca`),
        block ? h('div', { class: 'cmp-note' }, block) : compareRows(cur, summarize(catalog, c, withEquipped(catalog, eq, it))),
      ]
    }
    pop = h('div', { class: 'cmp-pop', role: 'tooltip' }, itemCard(catalog, it), body)
    document.body.append(pop)
    const r = ev.currentTarget.getBoundingClientRect()
    const w = pop.offsetWidth
    const ht = pop.offsetHeight
    let left = r.right + 10
    if (left + w > window.innerWidth - 8) left = Math.max(8, r.left - w - 10)
    const top = Math.min(Math.max(8, r.top - 10), window.innerHeight - ht - 8)
    Object.assign(pop.style, { left: `${left}px`, top: `${Math.max(8, top)}px` })
  }
  const hoverable = (it) => ({ onpointerenter: (ev) => showPop(ev, it), onpointerleave: hidePop })

  // ---- seçili eşya ayrıntısı ---------------------------------------------------------------------------------
  function summaryPanel(cur, next) {
    const row = (label, a, b, fmt = (x) => x) => h('div', { class: 'kv' }, h('span', { class: 'k' }, label), h('span', { class: 'v' }, fmt(next ? b : a), next ? delta(b - a) : null))
    const n = next || cur
    return h('div', { class: 'summary' },
      h('h3', null, next ? 'Kuşanınca' : 'Savaş değerleri'),
      row('Zırh Sınıfı (AC)', cur.ac, n.ac),
      row('Azami can', cur.hp, n.hp),
      h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Hasar zarı'), h('span', { class: 'v' }, next && dmgText(cur) !== dmgText(n) ? `${dmgText(cur)} → ${dmgText(n)}` : dmgText(cur))),
      row('İsabet', cur.hit, n.hit, signed),
      row('İnisiyatif', cur.init, n.init, signed),
      h('hr', { class: 'rule' }),
      STATS.map((k) => row(STAT_LABEL[k], cur.stats[k], n.stats[k])))
  }

  function detail(cur) {
    const it = items.find((i) => i.id === selected)
    if (!it) return h('div', null, h('p', { class: 'muted serif' }, 'Bir eşyaya dokun: ayrıntısını gör, kuşan ya da çıkar. Fareyle üzerine gelince değişen değerler hemen görünür.'), summaryPanel(cur, null))
    const base = catalog.baseById[it.base_id]
    const eq = equippedList()
    let next = null
    let actions
    if (it.equipped) {
      next = summarize(catalog, c, eq.filter((e) => e.id !== it.id))
      actions = h('div', { class: 'buy-box' }, h('button', { class: 'small', disabled: busy, onclick: () => act(() => unequipSlot(it.slot)) }, 'Çıkar'))
    } else {
      const block = equipBlock(catalog, c, eq, it)
      if (!block) next = summarize(catalog, c, withEquipped(catalog, eq, it))
      actions = h('div', { class: 'stack-sm' },
        h('button', { class: 'primary small', disabled: busy || !!block, title: block, onclick: () => act(() => equipItem(it.id)) }, 'Kuşan'),
        block && h('div', { class: 'muted small' }, block),
        !block && !it.bound_at && h('div', { class: 'muted small' }, 'Kuşanınca karaktere bağlanır (bir daha satılamaz).'),
        !block && base.two_handed && eq.some((e) => e.slot === 'yan_el') && h('div', { class: 'muted small' }, 'Çift elli silah Yan El’i boşaltır.'),
        it.listed && h('div', { class: 'muted small' }, 'Bu eşya Kara Borsa’da.'))
    }
    return h('div', { class: 'stack-sm' }, itemCard(catalog, it, { footer: actions }), summaryPanel(cur, next))
  }

  function slotCell(slot) {
    const label = SLOT_NAME[slot]
    const it = equippedList().find((i) => i.slot === slot)
    const locked = slot === 'yan_el' && !it && equippedList().some((e) => e.slot === 'ana_silah' && catalog.baseById[e.base_id].two_handed)
    return h('button', {
      type: 'button', class: `slot${it ? ` filled rar-${it.rarity}` : ''}${locked ? ' locked' : ''}${it && it.id === selected ? ' sel' : ''}`,
      disabled: busy || !it, 'aria-label': it ? `${label}: ${catalog.baseById[it.base_id].name}` : `${label}: boş${locked ? ' (çift elli silah kilitledi)' : ''}`,
      onclick: () => it && select(it.id), ...(it ? hoverable(it) : {}),
    }, it ? itemIcon(catalog, it.base_id, 'item-ico') : h('span', { class: 'item-ico empty' }),
      h('span', { class: 'slot-label' }, label),
      h('span', { class: 'slot-name' }, it ? `${catalog.baseById[it.base_id].name}${it.upgrade ? ` +${it.upgrade}` : ''}` : locked ? 'Kilitli (çift elli)' : 'Boş'))
  }

  function bagCell(it) {
    return h('button', {
      type: 'button', class: `bag-cell rar-${it.rarity}${it.id === selected ? ' sel' : ''}`, onclick: () => select(it.id), ...hoverable(it),
      'aria-label': `${catalog.baseById[it.base_id].name} (${rarityName(catalog, it.rarity)})`,
    }, itemIcon(catalog, it.base_id, 'item-ico'),
      it.upgrade > 0 && h('span', { class: 'tag up' }, `+${it.upgrade}`),
      it.listed && h('span', { class: 'tag' }, 'Borsa'),
      it.bound_at && !it.listed && h('span', { class: 'tag bound', title: 'Karaktere bağlı' }, '⛓'))
  }

  function beltPanel() {
    const hasBelt = equippedList().some((i) => i.slot === 'iksir_kemeri')
    const potions = stacks.filter((s) => catalog.stackById[s.def_id]?.kind === 'iksir')
    const slotSel = (pos) => {
      const cur = belt.find((b) => b.pos === pos)?.def_id || ''
      const sel = h('select', { disabled: busy, onchange: () => act(() => beltSet(pos, sel.value || null)) },
        h('option', { value: '' }, '— boş —'),
        potions.map((p) => h('option', { value: p.def_id, selected: p.def_id === cur }, `${catalog.stackById[p.def_id].name} ×${p.qty}`)))
      return h('label', { class: 'belt-slot' }, `Yuva ${pos}`, sel)
    }
    return h('div', { class: 'frame' },
      h('h2', null, 'İksir Kemeri'),
      h('div', { class: 'two-col', style: { gridTemplateColumns: '1fr 1fr' } }, slotSel(1), slotSel(2)),
      h('p', { class: 'muted small', style: { marginTop: '.6rem' } }, hasBelt ? 'Savaşta kemerdeki iksirler kullanılır; Taktik Planı’ndaki “iksir iç” satırı bu yuvalara bakar.' : 'Kemerdeki iksirler yalnızca bir İksir Kemeri kuşanılıysa savaşta kullanılır.'),
      potions.length === 0 && h('p', { class: 'muted small' }, 'Henüz iksirin yok: Demirci & Saatçi Çarşısı’ndan alabilirsin.'))
  }

  function draw() {
    hidePop()
    const cur = summarize(catalog, c, equippedList())
    const bag = bagList()
    const cells = [...bag.map(bagCell), ...Array.from({ length: Math.max(0, bagSize - bag.length) }, () => h('span', { class: 'bag-cell empty', 'aria-hidden': 'true' }))]
    const n = Number(/_(\d+)\./.exec(portraitPath || '')?.[1] || 1)
    mount(
      box,
      h('div', { class: 'room-grid' },
        h('div', { class: 'stack' },
          h('div', { class: 'frame' },
            h('h2', null, 'Kuşanım'),
            message && h('div', { class: 'alert', role: 'alert' }, message),
            h('div', { class: 'doll' },
              h('div', { class: 'doll-col left' }, LEFT.map(slotCell)),
              h('div', { class: 'doll-center' },
                portrait({ path: portraitPath, label: cls.name, n }),
                h('div', { class: 'doll-name' }, c.name),
                h('div', { class: 'doll-sub' }, `${cls.name} · Seviye ${c.level}`),
                h('div', { class: 'doll-stats' },
                  h('div', { class: 'doll-stat' }, h('span', { class: 'k' }, 'AC'), h('span', { class: 'v' }, cur.ac)),
                  h('div', { class: 'doll-stat' }, h('span', { class: 'k' }, 'Can'), h('span', { class: 'v' }, cur.hp)),
                  h('div', { class: 'doll-stat' }, h('span', { class: 'k' }, 'İsabet'), h('span', { class: 'v' }, signed(cur.hit))))),
              h('div', { class: 'doll-col right' }, RIGHT.map(slotCell)))),
          h('div', { class: 'frame' },
            h('div', { class: 'row between' }, h('h2', { style: { margin: 0 } }, 'Çanta'), h('span', { class: `mono small${bag.length >= bagSize ? ' over' : ' muted'}` }, `${bag.length} / ${bagSize}`)),
            h('div', { class: 'bag-grid' }, cells))),
        h('div', { class: 'stack' },
          h('div', { class: 'frame' }, h('h2', null, selected ? 'Eşya' : 'Değerler'), detail(cur)),
          beltPanel(),
          aside)),
    )
  }

  mount(box, h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Sandık açılıyor…')))
  await load()
  draw()
  // Ekran değişince açık kalan karşılaştırma kartını temizle.
  const obs = new MutationObserver(() => { if (!box.isConnected) { hidePop(); obs.disconnect() } })
  obs.observe(document.body, { childList: true, subtree: true })
}
