// Karakter Odası · Envanter: 10 ekipman slotu, çanta, kuşan / çıkar ve değişen değerlerin anlık önizlemesi.
// Kuşanma kuralları (seviye, gereksinim, zırh ağırlığı, çift elli, bağlanma) sunucuda (game.equip / game.unequip).
import { beltSet, equipItem, errorText, myBelt, myItems, myStacks, unequipSlot } from '../lib/api.js'
import { STAT_LABEL, STATS, h, mount, signed } from '../ui/dom.js'
import { SLOTS, SLOT_NAME, itemCard, itemIcon, rarityName } from '../ui/items.js'
import { equipBlock, summarize, withEquipped } from '../ui/loadout.js'

const delta = (n) => (n === 0 ? null : h('span', { class: `delta ${n > 0 ? 'up' : 'down'}` }, ` ${n > 0 ? '▲' : '▼'}${Math.abs(n)}`))

export async function renderInventory(box, { state, catalog }) {
  const c = state.character
  const bagSize = state.bag_size || 40
  let items = []
  let stacks = []
  let belt = []
  let selected = null // eşya kimliği
  let busy = false
  let message = null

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

  function summaryPanel(cur, next) {
    const row = (label, a, b, fmt = (x) => x) => h('div', { class: 'kv' }, h('span', { class: 'k' }, label), h('span', { class: 'v' }, fmt(a), next && typeof a === 'number' ? delta(b - a) : null))
    const dmg = (s) => [s.weapon, ...s.extra].join(' + ') + (s.dmgFlat ? ` ${signed(s.dmgFlat)}` : '')
    const n = next || cur
    return h('div', { class: 'summary' },
      h('h3', null, next ? 'Kuşanınca' : 'Savaş değerleri'),
      row('Zırh Sınıfı (AC)', cur.ac, n.ac),
      row('Azami can', cur.hp, n.hp),
      h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Hasar zarı'), h('span', { class: 'v' }, next && dmg(cur) !== dmg(n) ? `${dmg(cur)} → ${dmg(n)}` : dmg(cur))),
      row('İsabet', cur.hit, n.hit, (x) => signed(x)),
      row('İnisiyatif', cur.init, n.init, (x) => signed(x)),
      h('hr', { class: 'rule' }),
      STATS.map((k) => row(STAT_LABEL[k], cur.stats[k], n.stats[k])))
  }

  function detail(cur) {
    const it = items.find((i) => i.id === selected)
    if (!it) return h('p', { class: 'muted small' }, 'Bir eşyaya tıkla: ayrıntılarını, değişen AC / hasar / stat değerlerini gör ve kuşan.')
    const base = catalog.baseById[it.base_id]
    const eq = equippedList()
    let next = null
    let actions
    if (it.equipped) {
      next = summarize(catalog, c, eq.filter((e) => e.id !== it.id))
      actions = h('button', { class: 'small', disabled: busy, onclick: () => act(() => unequipSlot(it.slot)) }, 'Çıkar')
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
    return h('div', { class: 'detail' }, itemCard(catalog, it, { footer: actions }), summaryPanel(cur, next))
  }

  function slotCell([slot, label]) {
    const it = equippedList().find((i) => i.slot === slot)
    const locked = slot === 'yan_el' && !it && equippedList().some((e) => e.slot === 'ana_silah' && catalog.baseById[e.base_id].two_handed)
    return h('button', {
      type: 'button', class: `slot${it ? ` filled rar-${it.rarity}` : ''}${locked ? ' locked' : ''}${it && it.id === selected ? ' sel' : ''}`,
      disabled: busy || !it, 'aria-label': it ? `${label}: ${catalog.baseById[it.base_id].name}` : `${label}: boş${locked ? ' (çift elli silah kilitledi)' : ''}`,
      onclick: () => it && select(it.id),
    }, it ? itemIcon(catalog, it.base_id, 'item-ico') : h('span', { class: 'item-ico empty' }),
      h('span', { class: 'slot-label' }, label),
      h('span', { class: 'slot-name' }, it ? catalog.baseById[it.base_id].name : locked ? 'Kilitli (çift elli)' : 'Boş'))
  }

  function bagCell(it) {
    return h('button', {
      type: 'button', class: `bag-cell rar-${it.rarity}${it.id === selected ? ' sel' : ''}`, onclick: () => select(it.id),
      title: `${catalog.baseById[it.base_id].name} · ${rarityName(catalog, it.rarity)}`, 'aria-label': `${catalog.baseById[it.base_id].name} (${rarityName(catalog, it.rarity)})`,
    }, itemIcon(catalog, it.base_id, 'item-ico'), it.listed && h('span', { class: 'tag' }, 'Borsa'), it.bound_at && !it.listed && h('span', { class: 'tag bound' }, '⛓'))
  }

  function beltPanel() {
    const hasBelt = equippedList().some((i) => i.slot === 'iksir_kemeri')
    const potions = stacks.filter((s) => catalog.stackById[s.def_id]?.kind === 'iksir')
    const slotSel = (pos) => {
      const cur = belt.find((b) => b.pos === pos)?.def_id || ''
      const sel = h('select', { disabled: busy, onchange: () => act(() => beltSet(pos, sel.value || null)) },
        h('option', { value: '' }, '— boş —'),
        potions.map((p) => h('option', { value: p.def_id, selected: p.def_id === cur }, `${catalog.stackById[p.def_id].name} ×${p.qty}`)))
      return h('label', { class: 'belt-slot' }, h('span', { class: 'small muted' }, `Yuva ${pos}`), sel)
    }
    return h('div', null,
      h('h3', null, 'İksir Kemeri'),
      h('div', { class: 'row' }, slotSel(1), slotSel(2)),
      h('div', { class: 'muted small' }, hasBelt ? 'Savaşta kemerdeki iksirler kullanılır; Taktik Planı’ndaki “iksir iç” satırı bu yuvalara bakar.' : 'Kemerdeki iksirler yalnızca bir İksir Kemeri kuşanılıysa savaşta kullanılır.'),
      potions.length === 0 && h('div', { class: 'muted small' }, 'Henüz iksirin yok: Demirci & Saatçi Çarşısı’ndan alabilirsin.'))
  }

  function draw() {
    const cur = summarize(catalog, c, equippedList())
    const bag = bagList()
    const cells = [...bag.map(bagCell), ...Array.from({ length: Math.max(0, bagSize - bag.length) }, () => h('span', { class: 'bag-cell empty', 'aria-hidden': 'true' }))]
    mount(
      box,
      h('h2', null, 'Envanter'),
      message && h('div', { class: 'alert', role: 'alert' }, message),
      h('div', { class: 'equip-grid' }, SLOTS.map(slotCell)),
      h('div', { class: 'row between', style: { marginTop: '1rem' } }, h('h3', { style: { margin: 0 } }, 'Çanta'), h('span', { class: `muted small${bag.length >= bagSize ? ' over' : ''}` }, `${bag.length} / ${bagSize}`)),
      h('div', { class: 'bag-grid' }, cells),
      h('hr', { class: 'rule' }),
      detail(cur),
      !selected && summaryPanel(cur, null),
      h('hr', { class: 'rule' }),
      beltPanel(),
    )
  }

  mount(box, h('h2', null, 'Envanter'), h('div', { class: 'muted small' }, 'Yükleniyor…'))
  await load()
  draw()
}
