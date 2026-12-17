import { buildingHeader, openPanel, confirmPanel, statusPanel, tabBar } from '../ui/shell.js'
import { errorText, myGambit, myItems, saveGambit, setPortrait, statAllocate } from '../lib/api.js'
import { h, mount, nf, setScene, signed, STAT_LABEL, STAT_NAME, STATS, statMod } from '../ui/dom.js'
import { summarize } from '../ui/loadout.js'
import { renderInventory } from './inventory.js'
import { PORTRAITS_PER_CLASS, portrait, portraitLabel, portraitPath, statusName } from '../ui/parts.js'
import { portraitKey } from './create.js'

function changePortrait(user, c, cls, current, onSaved) {
  const message = h('div', { role: 'status', class: 'small' })
  const gallery = h('div', { class: 'gallery' })
  const panel = openPanel('Portre Değiştir', h('div', { class: 'stack' }, gallery, message))
  for (let n = 1; n <= PORTRAITS_PER_CLASS; n++) {
    const path = portraitPath(c.class_id, n)
    const active = path === current
    gallery.append(h('button', {
      type: 'button', class: active ? 'pick on' : 'pick', 'aria-pressed': String(active),
      onclick: async () => {
        if (active) return
        for (const button of gallery.children) button.disabled = true
        message.textContent = 'Portre kaydediliyor…'
        try {
          await setPortrait(path)
          c.portrait_path = path
          localStorage.setItem(portraitKey(user.id), path)
          panel.close()
          onSaved()
        } catch (e) {
          for (const button of gallery.children) button.disabled = false
          mount(message, statusPanel(errorText(e), { kind: 'error' }))
        }
      },
    }, portrait({ path, label: cls.name, n }), h('div', { class: 'pick-label' }, active ? 'Seçili · ' : '', portraitLabel(path))))
  }
}

const ROOM_TABS = [['bag', 'Envanter'], ['stats', 'Statlar'], ['plan', 'Taktik Planı']]

export function renderRoom(root, { user, state, catalog, onMap, onHan }) {
  setScene('tavern')
  const c = state.character
  const cls = catalog.classById[c.class_id]
  const path = () => c.portrait_path || localStorage.getItem(portraitKey(user.id))
  if (!c.portrait_path && path()) setPortrait(path()).catch(() => {})

  const doll = h('section', { class: 'room-doll frame' })
  const tabs = h('div')
  const body = h('div', { role: 'tabpanel' })
  const bag = h('div', { class: 'stack' })
  let plan
  let inventory
  const fail = (target, e, retry) => mount(target, statusPanel(errorText(e), {
    kind: 'error', action: 'Tekrar dene', onAction: retry,
  }))

  function show(id) {
    mount(tabs, tabBar(ROOM_TABS, id, show))
    if (id === 'bag') return mount(body, bag)
    if (id === 'plan') {
      // Oda içinde sekme değişince kaydedilmemiş kuralları koru.
      if (!plan) {
        const panel = h('div', { class: 'frame' }, statusPanel('Taktik planı okunuyor…'))
        plan = panel
        fillGambit(panel, c, catalog).catch(e => fail(panel, e, () => { plan = null; show(id) }))
      }
      return mount(body, plan)
    }
    // Her isteğin kendi kapsayıcısı var. Geç yanıtlar diğer sekmeleri değiştiremez.
    const stats = h('div')
    mount(body, stats)
    statsTab(stats, { state, catalog, onChanged: () => inventory?.draw() }).catch(e => fail(stats, e, () => show(id)))
  }

  async function loadBag() {
    try {
      inventory = await renderInventory(bag, {
        state, catalog, doll, portraitPath: path, onInspect: () => show('bag'),
        onPortrait: () => changePortrait(user, c, cls, path(), () => inventory?.draw()),
      })
    } catch (e) {
      fail(doll, e, loadBag)
      mount(bag)
    }
  }

  mount(root, h('div', { class: 'page wide chamber' },
    buildingHeader('Karakter Odası', onMap, `${c.name} · ${cls.name} · Seviye ${c.level}`,
      h('button', { class: 'small', onclick: onHan }, 'Kuzgun Hanı')),
    h('div', { class: 'room-layout' }, doll, h('section', { class: 'room-book' }, tabs, body))))
  show('bag')
  loadBag()
}

// --- Karakter Odası · Statlar -------------------------------------------------------------------------------
async function statsTab(box, { state, catalog, onChanged }) {
  const c = state.character
  const cls = catalog.classById[c.class_id]
  mount(box, h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Statlar okunuyor…')))
  const eq = (await myItems()).filter((i) => i.equipped)
  const pending = Object.fromEntries(STATS.map((k) => [k, 0]))
  let msg = null
  let busy = false
  const draw = () => {
    const used = STATS.reduce((a, k) => a + pending[k], 0)
    const left = c.stat_points - used
    const preview = { ...c }
    for (const k of STATS) preview[k] = c[k] + pending[k]
    const s = summarize(catalog, preview, eq)
    const tiles = STATS.map((k) => {
      const base = preview[k]
      const gear = s.stats[k] - base
      return h('div', { class: `stat-tile${pending[k] ? ' added' : ''}` },
        h('span', { class: 'abbr' }, STAT_LABEL[k]),
        h('span', { class: 'name' }, STAT_NAME[k]),
        h('span', { class: 'num' }, s.stats[k]),
        h('span', { class: 'mod' }, signed(statMod(s.stats[k]))),
        h('span', { class: 'gear' }, [gear && `Kuşanım ${signed(gear)}`, pending[k] && `Seçilen +${pending[k]}`].filter(Boolean).join(' · ')),
        c.stat_points > 0 && h('div', { class: 'step' },
          h('button', { type: 'button', class: 'small', disabled: busy || pending[k] <= 0, 'aria-label': `${STAT_NAME[k]} azalt`, onclick: () => { pending[k]--; draw() } }, '−'),
          h('button', { type: 'button', class: 'small', disabled: busy || left <= 0, 'aria-label': `${STAT_NAME[k]} artır`, onclick: () => { pending[k]++; draw() } }, '+')))
    })
    const kv = (k, v) => h('div', { class: 'kv' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v))
    mount(box,
      h('div', { class: 'stat-panels stack' },
        h('div', { class: 'stack' },
          h('div', { class: 'frame' },
            h('h2', null, 'Nitelikler'),
            !c.stat_points && h('p', { class: 'muted small' }, 'Dağıtılacak puanın yok.'),
            c.stat_points > 0 && h('div', { class: 'notice row between' },
              h('span', null, `Dağıtılacak puan: `, h('strong', { class: 'mono' }, left)),
              h('span', { class: 'row' },
                h('button', { type: 'button', class: 'ghost small', disabled: busy || used === 0, onclick: () => { for (const k of STATS) pending[k] = 0; draw() } }, 'Sıfırla'),
                h('button', { type: 'button', class: 'primary small', disabled: busy || used === 0, onclick: async () => {
                  if (!await confirmPanel('Puan dağılımı', STATS.filter(k => pending[k]).map(k => STAT_NAME[k] + ' +' + pending[k]).join(' · ') + '. Bu seçim kalıcıdır.', 'Onayla')) return
                  busy = true; msg = null; draw()
                  try {
                    const points = Object.fromEntries(STATS.filter((k) => pending[k] > 0).map((k) => [k, pending[k]]))
                    const st = await statAllocate(points)
                    Object.assign(c, st.character)
                    for (const k of STATS) pending[k] = 0
                    msg = { ok: true, text: 'Puanlar dağıtıldı.' }
                    onChanged?.()
                  } catch (e) { msg = { ok: false, text: errorText(e) } }
                  busy = false; draw()
                } }, 'Puanları onayla'))),
            c.stat_points > 0 && h('p', { class: 'small muted' }, busy ? 'Puanlar kaydediliyor…' : !used ? 'Puan eklemek için + düğmesini kullan.' : left ? 'Yalnızca eklediğin puanları geri alabilirsin.' : 'Puan kalmadı. − ile seçimini geri alabilirsin.'),
            msg && h('div', { class: msg.ok ? 'notice' : 'alert', role: msg.ok ? 'status' : 'alert' }, msg.text),
            h('div', { class: 'stat-grid' }, tiles),
            h('hr', { class: 'rule' }),
            h('p', { class: 'serif', style: { margin: 0 } }, h('strong', null, `${cls.passive_name}: `), cls.passive_text))),
        h('div', { class: 'stack' },
          h('div', { class: 'frame' },
            h('h2', null, 'Savaş Değerleri'),
            kv('Zırh Sınıfı (AC)', s.ac), kv('Azami can', s.hp), kv('İsabet', signed(s.hit)),
            kv('Hasar', [s.weapon, ...s.extra].join(' + ') + (s.dmgFlat ? ` ${signed(s.dmgFlat)}` : '')),
            kv('İnisiyatif', signed(s.init)), kv('Kurtarma zarı', signed(s.save)), kv('Zırh delme', s.pierce),
            h('hr', { class: 'rule' }),
            kv('Seviye', c.level), kv('Tecrübe', nf.format(c.xp)), kv('Altın', nf.format(c.gold)),
            used > 0 && h('p', { class: 'muted small' }, 'Seçilen puanlarla önizleme.')))))
  }
  draw()
}

// --- Taktik Planı düzenleyici (en fazla 5 satır: EĞER koşul İSE aksiyon) --------------------
const CONDS = [
  ['her_zaman', 'her zaman', null], ['can_alti', 'canım şu %’nin altında', 'yuzde'], ['rakip_can_alti', 'rakibin canı şu %’nin altında', 'yuzde'],
  ['tur_en_az', 'tur şundan büyük/eşit', 'tur'], ['tur_esit', 'tur tam şu', 'tur'], ['yetenek_hazir', 'şu yetenek hazır', 'yetenek'],
  ['rakip_durum', 'rakipte şu durum var', 'durum'], ['kendi_durum', 'bende şu durum var', 'durum'], ['iksir_var', 'iksirim var', null],
]
const ACTS = [['temel_saldiri', 'temel saldırı', null], ['yetenek', 'yetenek kullan', 'yetenek'], ['iksir', 'iksir iç', 'kemer']]
const STATUSES = ['zehir', 'kanama', 'sersem', 'susturma', 'lanet', 'yaniyor', 'isaretli']
function valueInput(type, value, abilities, label, onChange) {
  if (!type) return null
  if (type === 'yetenek' || type === 'durum' || type === 'kemer') {
    const opts = type === 'yetenek' ? abilities.map((a) => [a.id, a.name]) : type === 'durum' ? STATUSES.map((s) => [s, statusName(s)]) : [[1, 'Kemer 1'], [2, 'Kemer 2']]
    const sel = h('select', { 'aria-label': label, onchange: () => onChange(type === 'kemer' ? Number(sel.value) : sel.value) },
      opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)))
    return sel
  }
  const inp = h('input', { type: 'number', 'aria-label': label, required: true, min: 1, max: type === 'yuzde' ? 99 : 50, value: value ?? '', oninput: () => onChange(Number(inp.value)) })
  return inp
}

const defaultVal = (type, abilities) =>
  type === 'yuzde' ? 40 : type === 'tur' ? 1 : type === 'yetenek' ? abilities[0]?.id : type === 'durum' ? 'zehir' : type === 'kemer' ? 1 : undefined

async function fillGambit(box, c, catalog) {
  let ctx = 'pve'
  let rules = await myGambit(ctx)
  const abilities = catalog.abilities.filter((a) => a.class_id === c.class_id && a.unlock_level <= c.level)
  const status = h('span', { class: 'muted small', role: 'status' })
  let dragFrom = null
  let dirty = false
  function changed() {
    dirty = true
    status.textContent = 'Kaydedilmedi'
  }
  async function request(text, run) {
    box.inert = true
    box.setAttribute('aria-busy', 'true')
    status.textContent = text
    try {
      await run()
      dirty = false
    } catch (e) {
      mount(status, statusPanel(errorText(e), { kind: 'error' }))
    } finally {
      box.inert = false
      box.removeAttribute('aria-busy')
      draw()
    }
  }
  const move = (from, to) => {
    if (to < 0 || to >= rules.length || from === to) return
    const [r] = rules.splice(from, 1)
    rules.splice(to, 0, r)
    changed()
    draw()
  }
  const draw = () => {
    const cards = rules.map((r, i) => {
      const cOpt = CONDS.find((x) => x[0] === r.if.k) || CONDS[0]
      const aOpt = ACTS.find((x) => x[0] === r.then.k) || ACTS[0]
      const cs = h('select', { 'aria-label': `${i + 1}. satır koşulu`, onchange: () => { const o = CONDS.find((x) => x[0] === cs.value); r.if = { k: o[0], ...(o[2] ? { v: defaultVal(o[2], abilities) } : {}) }; changed(); draw() } },
        CONDS.map(([k, l]) => h('option', { value: k, selected: k === r.if.k }, l)))
      const as = h('select', { 'aria-label': `${i + 1}. satır aksiyonu`, onchange: () => { const o = ACTS.find((x) => x[0] === as.value); r.then = { k: o[0], ...(o[2] ? { v: defaultVal(o[2], abilities) } : {}) }; changed(); draw() } },
        ACTS.map(([k, l]) => h('option', { value: k, selected: k === r.then.k }, l)))
      const card = h('div', {
        class: 'gambit-card', draggable: 'true',
        ondragstart: (ev) => { dragFrom = i; card.classList.add('dragging'); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(i)) },
        ondragend: () => { dragFrom = null; draw() },
        ondragover: (ev) => {
          if (dragFrom == null) return
          ev.preventDefault()
          const after = ev.clientY - card.getBoundingClientRect().top > card.offsetHeight / 2
          card.classList.toggle('drop-after', after)
          card.classList.toggle('drop-before', !after)
        },
        ondragleave: () => card.classList.remove('drop-after', 'drop-before'),
        ondrop: (ev) => {
          ev.preventDefault()
          if (dragFrom == null) return
          const after = ev.clientY - card.getBoundingClientRect().top > card.offsetHeight / 2
          let to = i + (after ? 1 : 0)
          if (dragFrom < to) to -= 1
          const from = dragFrom
          dragFrom = null
          move(from, to)
        },
      },
      h('span', { class: 'gambit-grip', title: 'Sürükleyerek sırala', 'aria-hidden': 'true' }, '⋮⋮'),
      h('span', { class: 'gambit-no' }, i + 1),
      h('div', { class: 'gambit-body' },
        h('span', { class: 'gambit-kw' }, 'EĞER'), cs, h('span', { class: 'v1' }, valueInput(cOpt[2], r.if.v, abilities, `${i + 1}. koşul değeri`, (v) => { r.if.v = v; changed() })),
        h('span', { class: 'gambit-kw' }, 'İSE'), as, h('span', { class: 'v2' }, valueInput(aOpt[2], r.then.v, abilities, `${i + 1}. eylem değeri`, (v) => { r.then.v = v; changed() }))),
      h('div', { class: 'gambit-tools' },
        h('button', { type: 'button', class: 'small ghost', title: i === 0 ? 'İlk sırada' : 'Yukarı taşı', disabled: i === 0, 'aria-label': `${i + 1}. satırı yukarı taşı`, onclick: () => move(i, i - 1) }, '↑'),
        h('button', { type: 'button', class: 'small ghost', title: i === rules.length - 1 ? 'Son sırada' : 'Aşağı taşı', disabled: i === rules.length - 1, 'aria-label': `${i + 1}. satırı aşağı taşı`, onclick: () => move(i, i + 1) }, '↓'),
        h('button', { type: 'button', class: 'small danger', 'aria-label': `${i + 1}. satırı sil`, onclick: () => { rules.splice(i, 1); changed(); draw() } }, '×')))
      return card
    })
    mount(
      box,
      h('div', { class: 'row between' }, h('h2', null, 'Taktik Planı'), h('span', { class: 'mono small' }, `${rules.length} / 5`)),
      tabBar([['pve', 'Savaş (PvE)'], ['pvp', 'Arena (PvP)']], ctx, async (id) => {
        if (dirty && !await confirmPanel('Plan değiştir', 'Kaydetmediğin kurallar silinecek.', 'Devam et')) return
        await request('Plan okunuyor…', async () => {
          rules = await myGambit(id)
          ctx = id
          status.textContent = ''
        })
      }),
      h('p', { class: 'muted serif' }, ctx === 'pvp'
        ? 'Darağacı Meydanı’nda saldırırken ve savunurken bu plan kullanılır. Yukarıdan aşağıya ilk uygun satır çalışır.'
        : 'Gambit, yukarıdan aşağıya ilk uygun satırı uygular. Hiçbiri uymazsa temel saldırı yapar.'),
      rules.length ? h('div', { class: 'gambit-list' }, cards) : h('p', { class: 'muted' }, 'Plan boş. Gambit yalnızca temel saldırı yapar.'),
      h('div', { class: 'row', style: { marginTop: '.9rem' } },
        h('button', { class: 'small', disabled: rules.length >= 5, onclick: () => { rules.push({ if: { k: 'her_zaman' }, then: { k: 'temel_saldiri' } }); changed(); draw() } }, `+ Satır ekle (${rules.length}/5)`),
        h('button', { class: 'small ghost', onclick: () => { rules = recommendedPlan(abilities); changed(); draw() } }, 'Önerilen plan'),
        h('button', { class: 'primary small', onclick: async () => {
          const invalid = box.querySelector('input:invalid')
          if (invalid) return invalid.reportValidity()
          await request('Kaydediliyor…', async () => {
            rules = await saveGambit(rules, ctx)
            status.textContent = 'Plan kaydedildi.'
          })
        } }, 'Planı kaydet'),
        rules.length >= 5 && h('span', { class: 'chip brass' }, '5 satır sınırına ulaştın.'),
        status))
  }
  draw()
}

// Kullanıcı kuralı değil, yalnızca bir başlangıç önerisi: hazır yetenekleri sırayla kullan, can düşünce iksir iç.
function recommendedPlan(abilities) {
  const plan = [{ if: { k: 'can_alti', v: 40 }, then: { k: 'iksir', v: 1 } }]
  for (const a of abilities.filter((x) => x.effect?.kind !== 'heal' && x.effect?.kind !== 'buff').slice(0, 3)) {
    plan.push({ if: { k: 'yetenek_hazir', v: a.id }, then: { k: 'yetenek', v: a.id } })
  }
  plan.push({ if: { k: 'her_zaman' }, then: { k: 'temel_saldiri' } })
  return plan.slice(0, 5)
}
