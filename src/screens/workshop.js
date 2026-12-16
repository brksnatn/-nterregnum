// Simyacı & Zırhçı Atölyesi: yükseltme (+1..+5), tek affix yenileme, rün / mühür soketi ve parçalama.
// Şanslar, bedeller ve sonuçlar sunucudan gelir (workshop_overview, item_upgrade, item_reroll, item_socket,
// rune_craft, item_salvage); istemci yalnızca önizleme gösterir. Başarısız yükseltmede eşya kırılmaz.
import { errorText, itemReroll, itemSalvage, itemSocket, itemUpgrade, myItems, runeCraft, workshopOverview } from '../lib/api.js'
import { h, mount, nf, setScene } from '../ui/dom.js'
import { SLOT_NAME, affixText, itemCard, itemIcon, mainMat, rarityName, upgradeAffixes, upgradeText } from '../ui/items.js'

const TABS = [['upgrade', 'Yükseltme'], ['reroll', 'Özellik Yenileme'], ['socket', 'Mühür / Rün Soketi'], ['salvage', 'Parçalama']]

export async function renderWorkshop(root, { character, catalog, onMap, onRoom, onLogout }) {
  setScene(null)
  let tab = 'upgrade'
  let ov = null
  let items = []
  let sel = null // seçili eşya kimliği
  let rerollIdx = 0
  let rune = null
  let picks = new Set() // parçalama seçimi
  let busy = false
  let note = null // { ok, text }

  const body = h('div')
  const have = (id) => ov.materials.find((m) => m.id === id)?.qty ?? 0
  const runeQty = (id) => ov.runes.find((m) => m.id === id)?.qty ?? 0
  const matName = (id) => catalog.stackById[id]?.name || id
  const baseOf = (it) => catalog.baseById[it.base_id]
  const itemName = (it) => `${baseOf(it).name}${it.upgrade ? ` +${it.upgrade}` : ''}`
  const selected = () => items.find((i) => i.id === sel) || null

  async function refresh() {
    const [o, list] = await Promise.all([workshopOverview(), myItems()])
    ov = o
    items = list.filter((i) => !i.listed)
    if (sel && !items.some((i) => i.id === sel)) sel = null
    picks = new Set([...picks].filter((id) => items.some((i) => i.id === id && !i.equipped)))
  }

  async function run(fn) {
    if (busy) return
    busy = true
    note = null
    draw()
    try { note = await fn() } catch (e) { note = { ok: false, text: errorText(e) } }
    try { await refresh() } catch (e) { note = { ok: false, text: errorText(e) } }
    busy = false
    draw()
  }

  // ---- bedel göstergesi: "Demir Parçası 3/14" (yetmeyen kırmızı) --------------------------------------------
  const costChips = (gold, mats) => h('div', { class: 'chips' },
    h('span', { class: `chip ${ov.gold >= gold ? 'brass' : 'bad'}` }, `${nf.format(gold)} altın`),
    Object.entries(mats || {}).map(([id, q]) => h('span', { class: `chip ${have(id) >= q ? 'good' : 'bad'}`, title: `Elinde ${have(id)}` }, `${matName(id)} ${have(id)}/${q}`)))
  const resolveMats = (mats, slot) => Object.fromEntries(Object.entries(mats || {}).map(([k, v]) => [k === 'main' ? mainMat(slot) : k, v]))
  const canPay = (gold, mats) => ov.gold >= gold && Object.entries(mats || {}).every(([id, q]) => have(id) >= q)

  // ---- eşya seçici ------------------------------------------------------------------------------------------
  function picker(filter = () => true, onPick = (it) => { sel = it.id; draw() }) {
    const list = items.filter(filter)
    return h('div', { class: 'ws-picker' }, list.length ? list.map((it) =>
      h('button', { type: 'button', class: `ws-item rar-${it.rarity}${it.id === sel ? ' on' : ''}`, 'aria-pressed': String(it.id === sel), onclick: () => onPick(it) },
        itemIcon(catalog, it.base_id, 'item-ico'),
        h('span', { class: 'ws-name' }, itemName(it)),
        h('span', { class: 'muted small' }, `${rarityName(catalog, it.rarity)}${it.equipped ? ' · Kuşanılı' : ''}`))) : h('p', { class: 'muted' }, 'Uygun eşya yok.'))
  }

  // ---- Yükseltme --------------------------------------------------------------------------------------------
  function upgradeTab() {
    const it = selected()
    let panel = h('p', { class: 'muted' }, 'Soldan bir eşya seç.')
    if (it) {
      const b = baseOf(it)
      const to = it.upgrade + 1
      const row = ov.upgrade_table[String(to)]
      const mult = Number(ov.upgrade_gold_mult[it.rarity] ?? 1)
      const cur = upgradeAffixes(it.slot, b.is_shield, it.upgrade)
      const nxt = upgradeAffixes(it.slot, b.is_shield, to)
      if (!row) {
        panel = h('div', { class: 'stack-sm' }, itemCard(catalog, it), h('div', { class: 'notice' }, 'Bu eşya azami seviyede (+5).'))
      } else {
        const gold = Math.ceil(row.gold * mult)
        const mats = resolveMats(row.mats, it.slot)
        const ok = canPay(gold, mats)
        const pctCls = (p) => (p >= 70 ? 'hi' : p >= 55 ? 'mid' : 'lo')
        const ladder = [1, 2, 3, 4, 5].map((lv) => {
          const r = ov.upgrade_table[String(lv)]
          return h('div', { class: `rung${lv <= it.upgrade ? ' done' : ''}${lv === to ? ' next' : ''}` },
            h('span', { class: 'lv' }, `+${lv}`),
            r ? h('span', { class: `pct ${pctCls(r.chance)}` }, `%${r.chance}`) : h('span', { class: 'pct' }, '—'))
        })
        panel = h('div', { class: 'stack-sm' },
          itemCard(catalog, it),
          h('div', { class: 'anvil' },
            h('h3', null, 'Örs / Simya Masası'),
            h('div', { class: 'anvil-ladder', 'aria-label': 'Yükseltme basamakları ve başarı şansları' }, ladder),
            h('div', { class: 'anvil-gauge' },
              h('span', { class: 'big' }, `%${row.chance}`),
              h('div', null,
                h('div', { class: 'anvil-k' }, `+${it.upgrade} → +${to} başarı şansı`),
                h('div', { class: 'bar', role: 'progressbar', 'aria-valuenow': row.chance, 'aria-valuemax': 100 }, h('i', { style: { width: `${row.chance}%` } })))),
            h('div', { class: 'ws-diff' }, 'Savaş bonusu: ',
              h('span', { class: 'muted' }, cur.length ? cur.map(upgradeText).join(', ') : 'yok'), ' → ',
              h('strong', null, nxt.map(upgradeText).join(', '))),
            h('div', null, h('div', { class: 'anvil-k' }, 'Harcanacak altın ve materyal'), costChips(gold, mats)),
            h('p', { class: 'muted small', style: { margin: 0 } }, 'Başarısız olursa eşya kırılmaz ya da silinmez; yalnızca harcanan altın ve materyal gider.'),
            h('button', { class: 'primary', disabled: busy || !ok, title: ok ? '' : 'Altın ya da materyal yetersiz.', onclick: () => run(async () => {
              const r = await itemUpgrade(it.id)
              return r.success ? { ok: true, text: `${b.name} +${r.upgrade} oldu! (şans %${r.chance})` } : { ok: false, text: `Yükseltme tutmadı (şans %${r.chance}). ${b.name} yerinde, +${r.upgrade}; yalnızca altın ve materyal harcandı.`, soft: true }
            }) }, 'Örse vur · Yükselt')))
      }
    }
    return h('div', { class: 'ws-cols' }, picker(), panel)
  }

  // ---- Yenileme ---------------------------------------------------------------------------------------------
  function rerollTab() {
    const it = selected()
    let panel = h('p', { class: 'muted' }, 'Affix’i olan bir eşya seç (Sıradan eşyalarda özellik yoktur).')
    if (it && it.affixes.length > 0) {
      const idx = Math.min(rerollIdx, it.affixes.length - 1)
      const cost = ov.reroll_cost[it.rarity]
      const ok = canPay(cost.gold, cost.mats)
      panel = h('div', { class: 'stack-sm' },
        itemCard(catalog, it),
        h('div', { class: 'frame ws-box' },
          h('h3', null, 'Yenilenecek özellik'),
          h('div', { class: 'ws-radios', role: 'radiogroup' }, it.affixes.map((a, i) =>
            h('label', { class: `ws-radio${i === idx ? ' on' : ''}` },
              h('input', { type: 'radio', name: 'aff', checked: i === idx, onchange: () => { rerollIdx = i; draw() } }), affixText(catalog, a)))),
          costChips(cost.gold, cost.mats),
          h('p', { class: 'muted small' }, 'Yalnızca seçtiğin özellik havuzdan yeniden zarlanır; diğer özellikler aynı kalır. Yeni özellik eskisinden kötü de olabilir.'),
          h('button', { class: 'primary', disabled: busy || !ok, onclick: () => run(async () => {
            const r = await itemReroll(it.id, idx)
            return { ok: true, text: `${affixText(catalog, r.old)} → ${affixText(catalog, r.new)}` }
          }) }, 'Seçili özelliği yenile')))
    } else if (it) {
      panel = h('div', { class: 'stack-sm' }, itemCard(catalog, it), h('div', { class: 'notice' }, 'Bu eşyada yenilenecek özellik yok.'))
    }
    return h('div', { class: 'ws-cols' }, picker((i) => i.affixes.length > 0), panel)
  }

  // ---- Soket ------------------------------------------------------------------------------------------------
  function socketTab() {
    const it = selected()
    const eligible = (i) => ['kadim', 'yadigar'].includes(i.rarity)
    const runes = Object.keys(catalog.stackById).filter((id) => catalog.stackById[id].kind === 'run')
    const owned = runes.filter((r) => runeQty(r) > 0)
    if (!rune || runeQty(rune) === 0) rune = owned[0] || null
    let panel = h('p', { class: 'muted' }, 'Soldan bir Kadim ya da Yadigâr eşya seç.')
    if (it && eligible(it)) {
      const c = ov.socket_cost
      const ok = rune && canPay(c.gold, c.mats)
      panel = h('div', { class: 'stack-sm' },
        itemCard(catalog, it),
        h('div', { class: 'frame ws-box' },
          h('h3', null, 'Rün / mühür tak'),
          it.socket_id && h('div', { class: 'notice' }, `Takılı: ${matName(it.socket_id)} — yenisi takılırsa eskisi yok olur.`),
          owned.length ? h('div', { class: 'ws-radios' }, owned.map((r) =>
            h('label', { class: `ws-radio${r === rune ? ' on' : ''}` },
              h('input', { type: 'radio', name: 'rune', checked: r === rune, onchange: () => { rune = r; draw() } }),
              `${matName(r)} ×${runeQty(r)} — ${catalog.stackById[r].description}`))) : h('p', { class: 'muted' }, 'Hiç rünün yok; aşağıdan üretebilirsin.'),
          costChips(c.gold, c.mats),
          h('button', { class: 'primary', disabled: busy || !ok, onclick: () => run(async () => {
            const r = await itemSocket(it.id, rune)
            return { ok: true, text: `${matName(r.socket)} soketlendi${r.replaced ? `; eski ${matName(r.replaced)} yok oldu` : ''}.` }
          }) }, 'Soketle')))
    } else if (it) {
      panel = h('div', { class: 'stack-sm' }, itemCard(catalog, it), h('div', { class: 'notice' }, 'Yalnızca Kadim ve Yadigâr eşyalarda soket bulunur.'))
    }
    const craft = h('div', { class: 'frame ws-box' },
      h('h3', null, 'Rün Üretimi'),
      h('div', { class: 'offer-grid' }, Object.entries(ov.rune_recipes).map(([id, r]) => {
        const ok = canPay(r.gold, r.mats)
        return h('div', { class: 'item-card rar-nadir' },
          h('span', { class: 'item-ico lg ph-ico potion' }, h('span', { class: 'flask' }, '✦')),
          h('div', { class: 'item-body' }, h('div', { class: 'item-name' }, matName(id)), h('div', { class: 'item-sub' }, `Elinde ×${runeQty(id)}`),
            h('ul', { class: 'item-lines' }, h('li', null, catalog.stackById[id]?.description || ''))),
          h('div', { class: 'buy-box' }, costChips(r.gold, r.mats),
            h('button', { class: 'small', disabled: busy || !ok, onclick: () => run(async () => { await runeCraft(id); return { ok: true, text: `${matName(id)} üretildi.` } }) }, 'Üret')))
      })))
    return h('div', { class: 'stack' }, h('div', { class: 'ws-cols' }, picker((i) => eligible(i)), panel), craft)
  }

  // ---- Parçalama --------------------------------------------------------------------------------------------
  function salvageTab() {
    const bag = items.filter((i) => !i.equipped)
    const chosen = bag.filter((i) => picks.has(i.id))
    const sum = {}
    for (const it of chosen) {
      for (const [k, [lo, hi]] of Object.entries(ov.salvage_yield[it.rarity] || {})) {
        const id = k === 'main' ? mainMat(it.slot) : k
        sum[id] ||= [0, 0]
        sum[id][0] += lo; sum[id][1] += hi
      }
      if (it.upgrade) { const id = mainMat(it.slot); sum[id] ||= [0, 0]; sum[id][0] += it.upgrade; sum[id][1] += it.upgrade }
      if (it.socket_id) { sum[it.socket_id] ||= [0, 0]; sum[it.socket_id][0] += 1; sum[it.socket_id][1] += 1 }
    }
    const precious = chosen.some((i) => ['kadim', 'yadigar'].includes(i.rarity) || i.upgrade > 0 || i.socket_id)
    const toggle = (id) => { picks.has(id) ? picks.delete(id) : picks.size < ov.salvage_max_batch && picks.add(id); draw() }
    return h('div', { class: 'stack' },
      h('p', { class: 'muted serif' }, `Kuşanılmamış eşyaları parçalayıp materyale çevir (tek seferde en çok ${ov.salvage_max_batch}). Yükseltilmiş eşyalar ek materyal, soketli eşyalar rünlerini geri verir.`),
      h('div', { class: 'row' },
        h('button', { class: 'small', onclick: () => { picks = new Set(bag.filter((i) => ['siradan', 'islenmis'].includes(i.rarity) && !i.upgrade).slice(0, ov.salvage_max_batch).map((i) => i.id)); draw() } }, 'Sıradan + İşlenmiş seç'),
        h('button', { class: 'ghost small', onclick: () => { picks = new Set(); draw() } }, 'Seçimi temizle')),
      h('div', { class: 'offer-grid' }, bag.length ? bag.map((it) =>
        itemCard(catalog, it, { className: picks.has(it.id) ? 'picked' : '', footer: h('div', { class: 'buy-box' },
          h('label', { class: 'ws-radio' }, h('input', { type: 'checkbox', checked: picks.has(it.id), onchange: () => toggle(it.id) }), picks.has(it.id) ? 'Seçildi' : 'Parçalamak için seç'))
        })) : h('p', { class: 'muted' }, 'Çantanda parçalanacak eşya yok.')),
      h('div', { class: 'frame ws-box' },
        h('h3', null, `Seçilen: ${chosen.length} eşya`),
        h('div', { class: 'chips' }, Object.entries(sum).length ? Object.entries(sum).map(([id, [lo, hi]]) => h('span', { class: 'chip good' }, `${matName(id)} ${lo === hi ? lo : `${lo}–${hi}`}`)) : h('span', { class: 'muted small' }, 'Tahmini kazanç burada görünür.')),
        h('button', { class: 'primary', disabled: busy || chosen.length === 0, onclick: () => {
          if (precious && !confirm('Seçimde Kadim/Yadigâr, yükseltilmiş ya da soketli eşya var. Parçalama geri alınamaz. Devam edilsin mi?')) return
          run(async () => {
            const r = await itemSalvage(chosen.map((i) => i.id))
            picks = new Set()
            return { ok: true, text: `${r.salvaged} eşya parçalandı: ${r.gained.map((g) => `${matName(g.id)} +${g.qty}`).join(', ')}` }
          })
        } }, `Seçilenleri Parçala (${chosen.length})`)))
  }

  function draw() {
    const panel = { upgrade: upgradeTab, reroll: rerollTab, socket: socketTab, salvage: salvageTab }[tab]()
    mount(body,
      h('div', { class: 'topbar' },
        h('div', { class: 'brand' }, 'Simyacı & Zırhçı Atölyesi', h('small', null, 'Interregnum')),
        h('div', { class: 'row' },
          h('button', { class: 'small', onclick: onMap }, 'Şehir Haritası'),
          h('button', { class: 'small', onclick: onRoom }, 'Karakter Odası'),
          h('button', { class: 'ghost small', onclick: onLogout }, 'Çıkış'))),
      h('div', { class: 'frame ws-bank' },
        h('span', { class: 'chip brass gold-chip' }, `${nf.format(ov.gold)} altın`),
        ['demir_parcasi', 'deri_parcasi', 'kemik_tozu', 'okult_tozu', 'pirinc_disli'].map((id) => h('span', { class: 'chip', title: catalog.stackById[id]?.description }, `${matName(id)} ${nf.format(have(id))}`)),
        ov.runes.map((r) => h('span', { class: 'chip good' }, `${matName(r.id)} ×${r.qty}`))),
      note && h('div', { class: note.ok ? 'notice' : note.soft ? 'notice warn' : 'alert', role: note.ok ? 'status' : 'alert' }, note.text),
      h('div', { class: 'frame' },
        h('div', { class: 'tabs', role: 'tablist' }, TABS.map(([id, label]) =>
          h('button', { role: 'tab', 'aria-selected': String(tab === id), class: tab === id ? 'on' : '', onclick: () => { tab = id; note = null; draw() } }, label))),
        panel))
  }

  mount(root, h('div', { class: 'page wide' }, body))
  mount(body, h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Kazanlar ısınıyor…')))
  try {
    await refresh()
    draw()
  } catch (e) {
    mount(body, h('div', { class: 'frame' }, h('h2', null, 'Atölyeye ulaşılamadı'), h('div', { class: 'alert' }, errorText(e)),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => renderWorkshop(root, { character, catalog, onMap, onRoom, onLogout }) }, 'Tekrar dene'), h('button', { onclick: onMap }, 'Şehir Haritası'))))
  }
}
