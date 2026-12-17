// Kara Borsa (Oyuncu Müzayede Evi): Pazar Tezgâhı, İlan Ver, İlanlarım & Tekliflerim.
// İlan, teklif, emanet/iade, Hemen Al, vergi ve süre sonu çözümleme sunucuda çözülür
// (market_browse / market_mine / market_list / market_list_stack / market_bid / market_buyout / market_cancel);
// ekran yalnızca sunucunun verdiği değerleri gösterir, vergi önizlemesi sunucunun kural değerinden hesaplanır.
import { buildingHeader, tabBar, confirmPanel, artwork } from '../ui/shell.js'
import { errorText, marketBid, marketBrowse, marketBuyout, marketCancel, marketList, marketListStack, marketMine, myItems, myStacks } from '../lib/api.js'
import { h, mount, nf, setScene } from '../ui/dom.js'
import { SLOTS, SLOT_NAME, affixText, baseLines, itemIcon, rarityName } from '../ui/items.js'
import { until } from './dungeon.js'

export const TABS = [
  ['tezgah', 'Pazar'],
  ['benim', 'İlanlarım & Tekliflerim'],
  ['ilanver', 'Yeni İlan Ver'],
]
const RARITIES = ['siradan', 'islenmis', 'nadir', 'kadim', 'yadigar']
const PAGE = 12
const STATUS_TR = { acik: 'Açık', satildi: 'Satıldı', iptal: 'İptal edildi', suresi_doldu: 'Süresi doldu' }
const OUTCOME = { onde: ['good', 'Teklif sende (önde)'], geride: ['bad', 'Geçildin'], kazandin: ['good', 'Kazandın'], kaybettin: ['bad', 'Kaybettin'], bitti: ['', 'Bitti'] }

export async function renderMarket(root, { character, catalog, tab = 'tezgah', onMap }) {
  setScene(null)
  let current = tab
  let browse = null
  let mine = null
  let rules = {}
  let gold = character?.gold ?? 0
  let busy = false
  let note = null // { ok, text }
  const f = { query: '', kind: '', slot: '', rarity: '', max_price: '', sort: 'bitis', offset: 0 }
  const bidInputs = {}
  // İlan formu
  const form = { type: 'item', item: null, stack: null, qty: 1, start: '', buyout: '', hours: 24 }
  let bag = null // { items, stacks }

  const body = h('div')
  const flash = (ok, text) => { note = { ok, text } }
  const taxOf = (p) => Math.floor(p * rules.tax_rate)
  const pct = (r) => `%${+(r * 100).toFixed(1)}`

  async function act(fn, after) {
    if (busy) return
    busy = true
    note = null
    draw()
    try { await fn() } catch (e) { flash(false, errorText(e)) }
    try { if (after) await after() } catch (e) { flash(false, errorText(e)) }
    busy = false
    draw()
  }

  async function loadBrowse() {
    const r = await marketBrowse({
      query: f.query || null, kind: f.kind || null, slot: f.slot || null, rarity: f.rarity || null,
      maxPrice: f.max_price ? Number(f.max_price) : null, sort: f.sort, limit: PAGE, offset: f.offset,
    })
    browse = r
    rules = r.rules
    if (!rules.durations.includes(form.hours)) form.hours = rules.durations[0]
    gold = r.gold
  }
  async function loadMine() {
    const r = await marketMine()
    mine = r
    gold = r.gold
    rules = { ...rules, max_listings: r.max_listings }
  }
  async function loadBag() {
    const [items, stacks] = await Promise.all([myItems(), myStacks()])
    bag = {
      items: items.filter((i) => !i.equipped && !i.listed && !i.bound_at),
      stacks: stacks.filter((s) => ['materyal', 'run'].includes(catalog.stackById[s.def_id]?.kind)),
    }
  }

  // ---- Ortak: ilan kartı ----------------------------------------------------------------------------------
  function listingCard(a) {
    const it = a.item
    if (a.kind === 'stack') {
      return h('div', { class: `item-card rar-${a.rarity}` },
        stackIcon(it),
        h('div', { class: 'item-body' },
          h('div', { class: 'item-name' }, `${it.name} ×${nf.format(it.qty)}`),
          h('div', { class: 'item-sub' }, `${rarityName(catalog, a.rarity)} · ${it.stack_kind === 'run' ? 'Rün / Mühür' : 'Zanaat Materyali'}`)))
    }
    const base = catalog.baseById[it.base_id]
    const lines = [...(base ? baseLines(base) : []), ...(it.affixes || []).map((x) => affixText(catalog, x))]
    if (it.upgrade) lines.push(`Yükseltme: +${it.upgrade}`)
    if (it.socket) lines.push(`Soket: ${catalog.stackById[it.socket]?.name || it.socket}`)
    if (it.legendary?.name) lines.push(`${it.legendary.name}: ${it.legendary.description}`)
    return h('div', { class: `item-card rar-${a.rarity}` },
      itemIcon(catalog, it.base_id, 'item-ico lg'),
      h('div', { class: 'item-body' },
        h('div', { class: 'item-name' }, it.name, it.upgrade ? ` +${it.upgrade}` : ''),
        h('div', { class: 'item-sub' }, `${rarityName(catalog, a.rarity)} · ${SLOT_NAME[a.slot] || ''} · Eşya sv. ${a.item_level}`),
        h('ul', { class: 'item-lines' }, lines.map((l, i) => h('li', { class: i >= (base ? baseLines(base).length : 0) ? 'aff' : '' }, l)))))
  }
  function stackIcon(it) {
    const d = catalog.stackById[it.def_id]
    const box = h('span', { class: 'item-ico lg ph-ico', 'aria-hidden': 'true' })
    if (d?.icon_path) box.append(artwork(d.icon_path, { loading: 'lazy' }))
    return box
  }

  // ---- Sekme 1: Pazar Tezgâhı ----------------------------------------------------------------------------
  function tezgahTab() {
    const sel = (key, label, opts) => h('label', { class: 'mk-f' }, h('span', { class: 'muted small' }, label),
      h('select', { onchange: (ev) => { f[key] = ev.target.value; f.offset = 0; reload() } },
        opts.map(([v, l]) => h('option', { value: v, selected: f[key] === v }, l))))
    const qInput = h('input', { type: 'search', placeholder: 'Eşya ya da materyal adı…', value: f.query, maxlength: 40,
      onkeydown: (ev) => { if (ev.key === 'Enter') { f.query = qInput.value; f.offset = 0; reload() } } })
    const pInput = h('input', { type: 'number', min: 1, placeholder: 'Azami fiyat', value: f.max_price, style: { width: '8rem' },
      onkeydown: (ev) => { if (ev.key === 'Enter') { f.max_price = pInput.value; f.offset = 0; reload() } } })
    const filters = h('div', { class: 'frame mk-filters' },
      h('label', { class: 'mk-f grow' }, h('span', { class: 'muted small' }, 'Ara'), qInput),
      sel('kind', 'Tür', [['', 'Hepsi'], ['item', 'Eşya'], ['stack', 'Materyal / Rün']]),
      sel('slot', 'Slot', [['', 'Hepsi'], ...SLOTS]),
      sel('rarity', 'Nadirlik', [['', 'Hepsi'], ...RARITIES.map((r) => [r, rarityName(catalog, r)])]),
      h('label', { class: 'mk-f' }, h('span', { class: 'muted small' }, 'Fiyat ≤'), pInput),
      sel('sort', 'Sırala', [['bitis', 'Bitişe yakın'], ['fiyat', 'Fiyat (artan)'], ['fiyat_azalan', 'Fiyat (azalan)'], ['yeni', 'En yeni'], ['seviye', 'Seviye']]),
      h('button', { class: 'primary small', onclick: () => { f.query = qInput.value; f.max_price = pInput.value; f.offset = 0; reload() } }, 'Ara'))
    if (!browse) return h('div', null, filters, loading('Tezgâh açılıyor…'))
    const rows = browse.rows
    return h('div', { class: 'stack' },
      h('details', { class: 'rules' }, h('summary', null, 'Teklif, süre ve vergi kuralları'),
        h('p', { class: 'muted serif' }, `Kara Borsa'da her şey pazarlığa açık: teklif ver ya da "Hemen Al" ile hemen kap. Teklif altının emanete alınır, geçilirsen anında iade edilir. Son ${Math.round(rules.antisnipe_seconds / 60) || 5} dakikada gelen teklif süreyi uzatır. Satıcıdan ${pct(rules.tax_rate)} vergi kesilir.`)),
      filters,
      h('div', { class: 'muted small' }, `${nf.format(browse.total)} ilan`),
      rows.length === 0 ? h('p', { class: 'muted' }, 'Bu filtreyle ilan yok.') : h('div', { class: 'mk-grid' }, rows.map(tezgahRow)),
      browse.total > PAGE && h('div', { class: 'row' },
        h('button', { class: 'small', disabled: f.offset === 0 || busy, onclick: () => { f.offset = Math.max(0, f.offset - PAGE); reload() } }, '‹ Önceki'),
        h('span', { class: 'muted small' }, `${f.offset + 1}–${Math.min(browse.total, f.offset + PAGE)} / ${browse.total}`),
        h('button', { class: 'small', disabled: f.offset + PAGE >= browse.total || busy, onclick: () => { f.offset += PAGE; reload() } }, 'Sonraki ›')))
  }

  function tezgahRow(a) {
    const price = a.current_bid ?? a.start_price
    const inp = bidInputs[a.id] || (bidInputs[a.id] = h('input', { type: 'number', min: a.min_bid, value: a.min_bid, style: { width: '7rem' } }))
    inp.min = a.min_bid
    if (!inp.value || Number(inp.value) < a.min_bid) inp.value = a.min_bid
    const afford = gold >= a.min_bid
    const bid = () => act(async () => {
      await marketBid(a.id, Number(inp.value))
      flash(true, `${nf.format(Number(inp.value))} altın teklif verdin; altının emanete alındı.`)
    }, loadBrowse)
    const buy = async () => {
      if (!await confirmPanel('Hemen Al', `${nf.format(a.buyout_price)} altına hemen satın alınsın mı?`, 'Satın al')) return
      return act(async () => {
        await marketBuyout(a.id)
        flash(true, `Satın alındı: ${a.item.name}${a.kind === 'stack' ? ` ×${nf.format(a.item.qty)}` : ''}. ${a.kind === 'stack' ? 'Materyal envanterine eklendi.' : 'Eşya çantanda.'}`)
      }, loadBrowse)
    }
    return h('div', { class: 'frame mk-row' },
      listingCard(a),
      h('div', { class: 'mk-side' },
        h('div', { class: 'row between small' }, h('span', { class: 'muted' }, `Satıcı: ${a.seller || '—'}`), h('span', null, 'Kalan: ', until(a.ends_at, 'doldu'))),
        h('div', { class: 'chips' },
          a.current_bid != null ? h('span', { class: 'chip brass' }, `Güncel teklif ${nf.format(a.current_bid)}`) : h('span', { class: 'chip' }, `Başlangıç ${nf.format(a.start_price)}`),
          a.buyout_price != null && h('span', { class: 'chip brass' }, `Hemen Al ${nf.format(a.buyout_price)}`),
          a.bid_count > 0 && h('span', { class: 'chip' }, `${a.bid_count} teklif`),
          a.leading && h('span', { class: 'chip good' }, 'Teklif sende'),
          a.mine && h('span', { class: 'chip' }, 'Senin ilanın')),
        a.mine ? h('p', { class: 'muted small' }, 'Kendi ilanına teklif veremezsin. İptal için "İlanlarım" sekmesine bak.')
          : h('div', { class: 'row' },
            inp,
            h('button', { class: 'primary small', disabled: busy || !afford, title: afford ? '' : 'Altının yetmiyor', onclick: bid }, a.leading ? 'Teklifi Artır' : 'Teklif Ver'),
            a.buyout_price != null && h('button', { class: 'small', disabled: busy || gold < a.buyout_price, title: gold < a.buyout_price ? 'Altının yetmiyor' : '', onclick: buy }, 'Hemen Al')),
        !a.mine && (!afford || gold < a.buyout_price) && h('span', { class: 'bad small' }, !afford ? 'Teklif için altının yetersiz.' : 'Hemen almak için altının yetersiz.'),
        !a.mine && h('div', { class: 'muted small' }, `En az ${nf.format(a.min_bid)} altın (en az %${Math.round(rules.min_increment * 100)} artış).`)))
  }

  // ---- Sekme 2: İlan Ver -------------------------------------------------------------------------------
  function ilanverTab() {
    if (!bag || !mine || !browse) return loading('Çantan açılıyor…')
    const typeBtns = h('div', { class: 'tabs', role: 'tablist' }, [['item', 'Eşya'], ['stack', 'Materyal / Rün']].map(([id, l]) =>
      h('button', { role: 'tab', 'aria-selected': String(form.type === id), class: form.type === id ? 'on' : '', onclick: () => { form.type = id; draw() } }, l)))
    const picker = form.type === 'item'
      ? (bag.items.length ? h('div', { class: 'ws-picker' }, bag.items.map((it) =>
        h('button', { type: 'button', class: `ws-item rar-${it.rarity}${form.item === it.id ? ' on' : ''}`, 'aria-pressed': String(form.item === it.id), onclick: () => { form.item = it.id; draw() } },
          itemIcon(catalog, it.base_id, 'item-ico'),
          h('span', { class: 'ws-name' }, `${catalog.baseById[it.base_id]?.name || it.base_id}${it.upgrade ? ` +${it.upgrade}` : ''}`),
          h('span', { class: 'muted small' }, `${rarityName(catalog, it.rarity)} · sv. ${it.item_level}`))))
        : h('p', { class: 'muted' }, 'Satılabilir eşyan yok. Yalnızca çantadaki, hiç kuşanılmamış (karaktere bağlanmamış) eşyalar satılabilir.'))
      : (bag.stacks.length ? h('div', { class: 'ws-picker' }, bag.stacks.map((s) =>
        h('button', { type: 'button', class: `ws-item${form.stack === s.def_id ? ' on' : ''}`, 'aria-pressed': String(form.stack === s.def_id), onclick: () => { form.stack = s.def_id; form.qty = Math.min(form.qty || 1, s.qty) || 1; draw() } },
          h('span', { class: 'ws-name' }, catalog.stackById[s.def_id]?.name || s.def_id),
          h('span', { class: 'muted small' }, `elinde ${nf.format(s.qty)}`))))
        : h('p', { class: 'muted' }, 'Satılabilir materyalin ya da rünün yok.'))

    const chosen = form.type === 'item' ? bag.items.find((i) => i.id === form.item) : bag.stacks.find((s) => s.def_id === form.stack)
    const slots = mine ? mine.listings.filter((l) => l.status === 'acik').length : null
    const full = slots != null && slots >= rules.max_listings
    const preview = (label, price) => h('div', { class: 'kv' }, h('span', { class: 'k' }, label),
      h('span', { class: 'v' }, `${nf.format(price)} − vergi ${nf.format(taxOf(price))} = ${nf.format(price - taxOf(price))} altın`))

    const startIn = h('input', { type: 'number', min: 1, value: form.start, placeholder: 'ör. 150', oninput: () => { form.start = startIn.value; drawPreview() } })
    const buyIn = h('input', { type: 'number', min: 1, value: form.buyout, placeholder: 'isteğe bağlı', oninput: () => { form.buyout = buyIn.value; drawPreview() } })
    const qtyIn = h('input', { type: 'number', min: 1, max: chosen?.qty || 1, value: form.qty, oninput: () => { form.qty = Number(qtyIn.value) || 1 } })
    const previewBox = h('div')
    const submitBtn = h('button', { class: 'primary', onclick: () => submit() },
      busy ? [h('span', { class: 'spinner' }), 'Konuluyor…'] : 'İlana Koy')
    const drawPreview = () => {
      const s = Number(startIn.value) || 0
      const b = buyIn.value === '' ? null : Number(buyIn.value)
      submitBtn.disabled = busy || !chosen || s < 1 || (b != null && b < s) || full
      mount(previewBox,
        !chosen && h('p', { class: 'small muted' }, 'Önce ilana koyacağın malı seç.'),
        chosen && s < 1 && h('p', { class: 'small muted' }, 'Başlangıç fiyatı en az 1 altın olmalı.'),
        s > 0 && preview('Başlangıç fiyatıyla satılırsa', s),
        b != null && b >= s && preview('"Hemen Al" ile satılırsa', b),
        b != null && b < s && h('div', { class: 'alert' }, 'Hemen Al fiyatı başlangıç fiyatından düşük olamaz.'))
    }
    drawPreview()

    const submit = () => act(async () => {
      const start = Number(startIn.value)
      const buyout = buyIn.value === '' ? null : Number(buyIn.value)
      if (form.type === 'item') {
        await marketList(form.item, start, buyout, Number(form.hours))
        flash(true, 'Eşya ilana konuldu; ilan süresince envanterde kilitli kalır.')
        form.item = null
      } else {
        await marketListStack(form.stack, Number(qtyIn.value) || 1, start, buyout, Number(form.hours))
        flash(true, 'Materyal ilana konuldu; miktar ilan süresince emanette tutulur.')
        form.stack = null
      }
      form.start = ''; form.buyout = ''
    }, async () => { await Promise.all([loadBag(), loadMine()]) })

    return h('div', { class: 'stack' },
      h('details', { class: 'rules' }, h('summary', null, 'Satış kuralları ve ilan sınırı'),
        h('p', { class: 'muted serif' }, `Yalnızca çantadaki, hiç kuşanılmamış eşyalar ile zanaat materyalleri/rünler satılabilir. İlan süresince eşya kilitlenir; teklifsiz biterse sana döner. Satışta ${pct(rules.tax_rate)} vergi kesilir ve yakılır. En çok ${rules.max_listings} açık ilanın olabilir${slots != null ? ` (şu an ${slots})` : ''}.`)),
      typeBtns,
      h('div', { class: 'two-col' },
        h('div', { class: 'frame' }, h('h3', null, form.type === 'item' ? 'Eşya seç' : 'Materyal / rün seç'), picker),
        h('div', { class: 'frame mk-form' },
          h('h3', null, 'İlan bilgileri'),
          form.type === 'item' && h('span', { class: 'chip brass' }, 'Kuşanınca bağlanır · Bağlı eşya satılamaz'),
          chosen ? h('p', null, h('strong', null, form.type === 'item' ? (catalog.baseById[chosen.base_id]?.name || '') : (catalog.stackById[chosen.def_id]?.name || ''))) : h('p', { class: 'muted' }, 'Soldan bir seçim yap.'),
          form.type === 'stack' && chosen && h('label', { class: 'mk-f' }, h('span', { class: 'muted small' }, `Miktar (en çok ${nf.format(chosen.qty)})`), qtyIn),
          h('label', { class: 'mk-f' }, h('span', { class: 'muted small' }, 'Başlangıç fiyatı (altın)'), startIn),
          h('label', { class: 'mk-f' }, h('span', { class: 'muted small' }, 'Hemen Al fiyatı (isteğe bağlı)'), buyIn),
          h('label', { class: 'mk-f' }, h('span', { class: 'muted small' }, 'Süre'),
            h('select', { onchange: (ev) => { form.hours = Number(ev.target.value) } },
              rules.durations.map((d) => h('option', { value: d, selected: d === form.hours }, `${d} saat`)))),
          previewBox,
          submitBtn,
          full && h('div', { class: 'muted small' }, 'Açık ilan sınırına ulaştın.'))))
  }

  // ---- Sekme 3: İlanlarım & Tekliflerim ---------------------------------------------------------------------
  function benimTab() {
    if (!mine) return loading('Kayıtlar açılıyor…')
    const cancel = (l) => act(async () => { await marketCancel(l.id); flash(true, 'İlan iptal edildi; eşya/materyal sana döndü.') }, async () => { await Promise.all([loadMine(), loadBag()]) })
    const itemName = (a) => (a.kind === 'stack' ? `${a.item.name} ×${nf.format(a.item.qty)}` : `${a.item.name}${a.item.upgrade ? ` +${a.item.upgrade}` : ''}`)
    return h('div', { class: 'stack' },
      h('section', null,
        h('h3', null, `İlanlarım (${mine.listings.filter((l) => l.status === 'acik').length} / ${mine.max_listings} açık)`),
        mine.listings.length === 0 ? h('p', { class: 'muted' }, 'Henüz ilanın yok.') : mine.listings.map((l) => h('div', { class: 'frame mk-mine' },
          h('div', { class: 'row between' },
            h('div', null, h('strong', null, itemName(l)), h('span', { class: 'muted small' }, ` · ${rarityName(catalog, l.item.rarity)}`)),
            h('div', { class: 'chips' },
              h('span', { class: `chip ${l.status === 'satildi' ? 'good' : l.status === 'acik' ? 'brass' : ''}` }, STATUS_TR[l.status] || l.status),
              l.status === 'acik' && h('span', { class: 'chip' }, 'Kalan: ', until(l.ends_at, 'doldu')))),
          h('div', { class: 'chips' },
            h('span', { class: 'chip' }, `Başlangıç ${nf.format(l.start_price)}`),
            l.buyout_price != null && h('span', { class: 'chip' }, `Hemen Al ${nf.format(l.buyout_price)}`),
            l.current_bid != null && l.status === 'acik' && h('span', { class: 'chip brass' }, `Güncel teklif ${nf.format(l.current_bid)}`),
            l.bid_count > 0 && h('span', { class: 'chip' }, `${l.bid_count} teklif`),
            l.status === 'satildi' && h('span', { class: 'chip good' }, `Satış ${nf.format(l.sold_price)} → eline ${nf.format(l.net)} (vergi ${pct(l.tax_rate)})`)),
          l.status === 'acik' && h('div', { class: 'row' },
            h('button', { class: 'small', disabled: busy || !l.can_cancel, title: l.can_cancel ? '' : 'Teklif almış ilan iptal edilemez', onclick: () => cancel(l) }, 'İlanı İptal Et'),
            !l.can_cancel && h('span', { class: 'muted small' }, 'Teklif geldi; ilan süre sonunda en yüksek teklife satılır.')),
          l.status === 'suresi_doldu' && h('div', { class: 'muted small' }, 'Teklif gelmedi; eşya/materyal sana geri verildi.')))),
      h('section', null,
        h('h3', null, 'Tekliflerim'),
        mine.bids.length === 0 ? h('p', { class: 'muted' }, 'Henüz teklif vermedin.') : mine.bids.map((b) => {
          const [cls, label] = OUTCOME[b.outcome] || ['', b.outcome]
          return h('div', { class: 'frame mk-mine' },
            h('div', { class: 'row between' },
              h('div', null, h('strong', null, itemName(b)), h('span', { class: 'muted small' }, ` · ${rarityName(catalog, b.item.rarity)}`)),
              h('div', { class: 'chips' }, h('span', { class: `chip ${cls}` }, label), b.status === 'acik' && h('span', { class: 'chip' }, 'Kalan: ', until(b.ends_at, 'doldu')))),
            h('div', { class: 'chips' },
              h('span', { class: 'chip' }, `En yüksek teklifin ${nf.format(b.my_best)}`),
              b.status === 'acik' && b.current_bid != null && h('span', { class: 'chip brass' }, `Güncel teklif ${nf.format(b.current_bid)}`),
              b.outcome === 'geride' && b.buyout_price != null && h('span', { class: 'chip' }, `Hemen Al ${nf.format(b.buyout_price)}`)),
            b.outcome === 'geride' && h('div', { class: 'muted small' }, 'Altının iade edildi. "Pazar Tezgâhı"ndan yeni teklif verebilirsin.'),
            b.outcome === 'kaybettin' && h('div', { class: 'muted small' }, 'Altının iade edildi.'),
            b.outcome === 'kazandin' && h('div', { class: 'muted small' }, b.kind === 'stack' ? 'Materyal envanterine eklendi.' : 'Eşya çantana eklendi.'))
        })))
  }

  const loading = (t) => h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), t))

  async function reload() {
    browse = null
    draw()
    try { await loadBrowse() } catch (e) { flash(false, errorText(e)); browse = null }
    draw()
  }

  function draw() {
    const tabs = tabBar(TABS, current, select)
    const missing = current === 'tezgah' ? !browse : current === 'benim' ? !mine : !bag || !mine || !browse
    const panel = missing && note && !note.ok
      ? h('button', { onclick: () => select(current) }, 'Tekrar dene')
      : { tezgah: tezgahTab, ilanver: ilanverTab, benim: benimTab }[current]()
    mount(body,
      buildingHeader('Kara Borsa', onMap, `${nf.format(gold)} altın`),
      note && h('div', { class: note.ok ? 'notice' : 'alert', role: note.ok ? 'status' : 'alert' }, note.text),
      h('div', { class: 'frame' }, tabs, panel))
  }

  async function select(id) {
    current = id
    note = null
    draw()
    try {
      if (id === 'tezgah') await loadBrowse()
      if (id === 'ilanver') await Promise.all([loadBag(), loadMine(), browse ? null : loadBrowse()])
      if (id === 'benim') await loadMine()
    } catch (e) { flash(false, errorText(e)) }
    draw()
  }

  mount(root, h('div', { class: 'page wide venue market-hall' }, body))
  await select(current)
}
