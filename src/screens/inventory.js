// Karakter Odası · Kuşanım: ortada büyük portre, iki yanda simetrik 10 ekipman yuvası (kâğıt bebek), altında çanta.
// Çantadaki eşyanın üzerine gelince karşılaştırma kartı (AC / hasar / stat farkı yeşil-kırmızı) açılır.
// Kuşanma kuralları (seviye, gereksinim, zırh ağırlığı, çift elli, bağlanma) sunucuda (game.equip / game.unequip).
import { beltSet, equipItem, errorText, myBelt, myItems, myStacks, unequipSlot } from '../lib/api.js'
import { STAT_LABEL, STATS, h, mount, signed } from '../ui/dom.js'
import { SLOT_NAME, itemCard, itemIcon, rarityName } from '../ui/items.js'
import { equipBlock, summarize, withEquipped } from '../ui/loadout.js'
import { confirmPanel, statusPanel } from '../ui/shell.js'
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

export async function renderInventory(box, { state, catalog, doll, portraitPath, onPortrait, onInspect }) {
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
  const select = (id) => {
    if (busy) return
    selected = box.isConnected && selected === id ? null : id
    message = null
    onInspect()
    draw()
    const detail = box.querySelector('.inspection')
    if (detail) {
      detail.focus({ preventScroll: true })
      detail.scrollIntoView({ block: 'nearest' })
    }
  }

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
    if (busy || (ev.pointerType && ev.pointerType !== 'mouse')) return
    hidePop()
    const eq = equippedList()
    const cur = summarize(catalog, c, eq)
    let body
    if (it.equipped) {
      body = h('div', { class: 'cmp-title' }, 'Kuşanılı')
    } else {
      const block = it.listed ? 'Kara Borsa’da ilanda.' : equipBlock(catalog, c, eq, it)
      const worn = eq.find((e) => e.slot === it.slot)
      body = [
        h('div', { class: 'cmp-title' }, worn ? `Kuşanılı ${catalog.baseById[worn.base_id].name} yerine` : `${SLOT_NAME[it.slot]} boş · kuşanınca`),
        block ? h('div', { class: 'cmp-note' }, block) : compareRows(cur, summarize(catalog, c, withEquipped(catalog, eq, it))),
      ]
    }
    pop = h('div', { class: 'cmp-pop', role: 'tooltip' }, itemCard(catalog, it), body)
    doll.parentElement.append(pop)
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
  function detail(cur) {
    const it = items.find(i => i.id === selected)
    if (!it) return null
    const base = catalog.baseById[it.base_id]
    const eq = equippedList()
    let next = null
    let actions
    if (it.equipped) {
      next = summarize(catalog, c, eq.filter((e) => e.id !== it.id))
      actions = h('div', { class: 'buy-box' }, h('button', { class: 'small', disabled: busy, onclick: () => act(() => unequipSlot(it.slot)) }, 'Çıkar'))
    } else {
      const block = it.listed ? 'Kara Borsa’da ilanda.' : equipBlock(catalog, c, eq, it)
      if (!block) next = summarize(catalog, c, withEquipped(catalog, eq, it))
      actions = h('div', { class: 'stack-sm' },
        h('button', { class: 'primary small', disabled: busy || !!block, title: block, onclick: async () => {
          if (!it.bound_at && !await confirmPanel('Eşyayı kuşan', base.name + ' karakterine bağlanacak. Kara Borsa’da satamazsın.', 'Kuşan')) return
          await act(() => equipItem(it.id))
        } }, 'Kuşan'),
        block && h('div', { class: 'muted small' }, block),
        !block && !it.bound_at && h('div', { class: 'muted small' }, 'Kuşanınca karaktere bağlanır.'),
        !block && base.two_handed && eq.some((e) => e.slot === 'yan_el') && h('div', { class: 'muted small' }, 'Çift elli silah Yan El’i boşaltır.'))
    }
    const worn = eq.find(e => e.slot === it.slot)
    const title = it.equipped ? 'Çıkarınca' : worn ? catalog.baseById[worn.base_id].name + ' yerine' : 'Kuşanınca'
    return h('section', { class: 'inspection frame stack-sm', tabindex: '-1', 'aria-label': base.name },
      h('div', { class: 'row between' },
        h('h3', null, it.equipped ? 'Kuşanılı' : 'Eşya ayrıntısı'),
        h('button', { type: 'button', class: 'small ghost', onclick: () => select(it.id) }, 'Kapat')),
      itemCard(catalog, it),
      next && h('div', { class: 'stack-sm' }, h('strong', null, title), compareRows(cur, next)),
      actions)

  }

  function slotCell(slot) {
    const label = SLOT_NAME[slot]
    const it = equippedList().find((i) => i.slot === slot)
    const locked = slot === 'yan_el' && !it && equippedList().some((e) => e.slot === 'ana_silah' && catalog.baseById[e.base_id].two_handed)
    return h('button', {
      type: 'button', class: `slot${it ? ` filled rar-${it.rarity}` : ''}${locked ? ' locked' : ''}${it && it.id === selected ? ' sel' : ''}`,
      disabled: busy || !it, 'aria-pressed': it && String(selected === it.id), 'aria-label': it ? `${label}: ${catalog.baseById[it.base_id].name}` : `${label}: boş${locked ? ' (çift elli silah kilitledi)' : ''}`,
      onclick: () => it && select(it.id), ...(it ? hoverable(it) : {}),
    }, it ? itemIcon(catalog, it.base_id, 'item-ico') : h('span', { class: 'item-ico empty', 'aria-hidden': 'true' }, locked ? '×' : '◇'),
      h('span', { class: 'slot-label' }, label),
      h('span', { class: 'slot-name' }, it ? `${catalog.baseById[it.base_id].name}${it.upgrade ? ` +${it.upgrade}` : ''}` : locked ? 'Kilitli (çift elli)' : 'Boş'))
  }

  function bagCell(it) {
    return h('button', {
      type: 'button', class: `bag-cell rar-${it.rarity}${it.id === selected ? ' sel' : ''}`, disabled: busy, 'aria-pressed': String(selected === it.id), onclick: () => select(it.id), ...hoverable(it),
      'aria-label': `${catalog.baseById[it.base_id].name} (${rarityName(catalog, it.rarity)})`,
    }, itemIcon(catalog, it.base_id, 'item-ico'),
      it.upgrade > 0 && h('span', { class: 'tag up' }, `+${it.upgrade}`),
      it.listed && h('span', { class: 'tag' }, 'Borsa'),
      it.bound_at && !it.listed && h('span', { class: 'tag bound', title: 'Karaktere bağlı' }, 'Bağlı'))
  }

  function beltPanel() {
    const hasBelt = equippedList().some((i) => i.slot === 'iksir_kemeri')
    const potions = stacks.filter((s) => catalog.stackById[s.def_id]?.kind === 'iksir')
    const slotSel = (pos) => {
      const cur = belt.find((b) => b.pos === pos)?.def_id || ''
      const empty = !cur && !potions.length
      const sel = h('select', { disabled: busy || empty, onchange: () => act(() => beltSet(pos, sel.value || null)) },
        h('option', { value: '' }, empty ? 'İksir yok' : 'Boş'),
        cur && !potions.some(p => p.def_id === cur) && h('option', { value: cur, selected: true }, (catalog.names[cur] || cur) + ' · Tükendi'),
        potions.map((p) => h('option', { value: p.def_id, selected: p.def_id === cur }, `${catalog.stackById[p.def_id].name} ×${p.qty}`)))
      return h('label', { class: 'belt-slot' }, `Yuva ${pos}`, sel)
    }
    return h('div', { class: 'frame' },
      h('h2', null, 'İksir Kemeri'),
      h('div', { class: 'belt-picks' }, slotSel(1), slotSel(2)),
      h('p', { class: 'muted small', style: { marginTop: '.6rem' } }, hasBelt ? 'Taktik Planı’ndaki “iksir iç” hamlesi bu yuvalardaki iksirleri kullanır.' : 'Kemerdeki iksirler yalnızca bir İksir Kemeri kuşanılıysa savaşta kullanılır.'),
      potions.length === 0 && h('p', { class: 'muted small' }, 'Henüz iksirin yok. Demirci & Saatçi Çarşısı’ndan alabilirsin.'))
  }

  function draw() {
    hidePop()
    const cur = summarize(catalog, c, equippedList())
    const bag = bagList()
    const cells = [...bag.map(bagCell), ...Array.from({ length: Math.max(0, bagSize - bag.length) }, () => h('span', { class: 'bag-cell empty', 'aria-hidden': 'true' }))]
    const path = portraitPath()
    const n = Number(/_(\d+)\./.exec(path || '')?.[1] || 1)
    mount(doll,
      h('div', { class: 'row between' }, h('h2', null, 'Kuşanım'),
        h('span', { class: 'mono small muted' }, `${equippedList().length} / ${LEFT.length + RIGHT.length}`)),
      h('div', { class: 'doll' },
        h('div', { class: 'doll-col left' }, LEFT.map(slotCell)),
        h('div', { class: 'doll-center' },
          portrait({ path, label: cls.name, n }),
          h('button', { class: 'ghost small change-portrait', onclick: onPortrait }, 'Portre Değiştir'),
          h('div', { class: 'doll-name' }, c.name),
          h('div', { class: 'doll-sub' }, `${cls.name} · Seviye ${c.level}`),
          h('div', { class: 'doll-stats' },
            h('div', { class: 'doll-stat' }, h('span', { class: 'k' }, 'AC'), h('span', { class: 'v' }, cur.ac)),
            h('div', { class: 'doll-stat' }, h('span', { class: 'k' }, 'Can'), h('span', { class: 'v' }, cur.hp)),
            h('div', { class: 'doll-stat' }, h('span', { class: 'k' }, 'İsabet'), h('span', { class: 'v' }, signed(cur.hit))))),
        h('div', { class: 'doll-col right' }, RIGHT.map(slotCell))))
    mount(box,
      busy && h('div', { class: 'notice', role: 'status' }, 'Kuşanım güncelleniyor…'),
      message && statusPanel(message, { kind: 'error' }),
      detail(cur),
      h('div', { class: 'frame' },
        h('div', { class: 'row between' }, h('h2', null, 'Çanta'),
          h('span', { class: `mono small${bag.length >= bagSize ? ' over' : ' muted'}` }, `${bag.length} / ${bagSize}`)),
        h('p', { class: 'muted small' }, bag.length ? 'Kuşanımınla karşılaştırmak için bir eşya seç.' : 'Çantan boş. Kuşanılı bir eşyayı seçerek inceleyebilirsin.'),
        h('div', { class: 'bag-grid' }, cells)),
      beltPanel())
  }

  mount(doll, statusPanel('Kuşanım okunuyor…'))
  mount(box, statusPanel('Çanta açılıyor…'))
  await load()
  draw()
  return { draw }
}
