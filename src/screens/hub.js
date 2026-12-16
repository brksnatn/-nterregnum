// Kuzgun Hanı (mühürlü kontrat fermanları · Gece Nöbeti · Kelle Ödülü Panosu) ve Karakter Odası
// (Kuşanım kâğıt bebeği · Statlar · Taktik Planı). Zar, ödül ve kurallar sunucuda; burada yalnızca gösterim.
import { battle, errorText, myGambit, myItems, nightWatchClaim, nightWatchStart, saveGambit, setPortrait, statAllocate } from '../lib/api.js'
import { h, mount, nf, setScene, signed, STAT_LABEL, STAT_NAME, STATS, statMod } from '../ui/dom.js'
import { countdown } from '../ui/hud.js'
import { summarize } from '../ui/loadout.js'
import { renderInventory } from './inventory.js'
import { renderDungeon } from './dungeon.js'
import { PORTRAITS_PER_CLASS, portrait, portraitLabel, portraitPath } from '../ui/parts.js'
import { portraitKey } from './create.js'

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX']
const roman = (n) => ROMAN[n - 1] || String(n)

function tabBar(tabs, current, onPick) {
  return h('div', { class: 'tabs', role: 'tablist' }, tabs.map(([id, label]) =>
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(current === id), class: current === id ? 'on' : '', onclick: () => current !== id && onPick(id) }, label)))
}

/** Sınıfın 2 portresi: seçim character_profile_update RPC'siyle sunucu kaydına yazılır. */
function portraitPicker({ user, c, cls, onSaved }) {
  const box = h('div', { class: 'frame' })
  const status = h('div', { class: 'small muted', role: 'status' })
  let busy = false
  const current = () => c.portrait_path || localStorage.getItem(portraitKey(user.id))
  const draw = () => {
    mount(
      box,
      h('h2', null, 'Portre'),
      h('div', { class: 'gallery' },
        Array.from({ length: PORTRAITS_PER_CLASS }, (_, i) => i + 1).map((n) => {
          const path = portraitPath(c.class_id, n)
          const on = current() === path
          return h('button', {
            type: 'button', class: `pick${on ? ' on' : ''}`, disabled: busy, 'aria-pressed': String(on), 'aria-label': `Portre: ${portraitLabel(path)}`,
            onclick: async () => {
              if (on || busy) return
              busy = true
              status.textContent = 'Kaydediliyor…'
              draw()
              try {
                await setPortrait(path)
                c.portrait_path = path
                localStorage.setItem(portraitKey(user.id), path)
                status.textContent = 'Portre kaydedildi.'
                onSaved()
              } catch (e) {
                status.textContent = errorText(e)
              }
              busy = false
              draw()
            },
          }, portrait({ path, label: cls.name, n }), h('div', { class: 'pick-label small' }, portraitLabel(path)))
        })),
      status)
  }
  draw()
  return box
}

// --- Karakter Odası · Statlar -------------------------------------------------------------------------------
async function statsTab(box, { user, state, catalog, onChanged }) {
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
        h('span', { class: 'gear' }, gear ? `kuşanım ${signed(gear)}` : ''),
        c.stat_points > 0 && h('div', { class: 'step' },
          h('button', { type: 'button', class: 'small', disabled: busy || pending[k] <= 0, 'aria-label': `${STAT_NAME[k]} azalt`, onclick: () => { pending[k]--; draw() } }, '−'),
          h('button', { type: 'button', class: 'small', disabled: busy || left <= 0, 'aria-label': `${STAT_NAME[k]} artır`, onclick: () => { pending[k]++; draw() } }, '+')))
    })
    const kv = (k, v) => h('div', { class: 'kv' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v))
    mount(box,
      h('div', { class: 'room-grid' },
        h('div', { class: 'stack' },
          h('div', { class: 'frame' },
            h('h2', null, 'Altı Stat'),
            c.stat_points > 0 && h('div', { class: 'notice row between' },
              h('span', null, `Dağıtılacak puan: `, h('strong', { class: 'mono' }, left)),
              h('span', { class: 'row' },
                h('button', { type: 'button', class: 'ghost small', disabled: busy || used === 0, onclick: () => { for (const k of STATS) pending[k] = 0; draw() } }, 'Sıfırla'),
                h('button', { type: 'button', class: 'primary small', disabled: busy || used === 0, onclick: async () => {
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
            h('p', { class: 'muted small', style: { marginTop: '.5rem' } }, 'Önizlemedir; savaştaki değerler sunucuda aynı formülle hesaplanır.')),
          portraitPicker({ user, c, cls, onSaved: () => onChanged?.() }))))
  }
  draw()
}

const ROOM_TABS = [['kusanim', 'Kuşanım'], ['statlar', 'Statlar'], ['gambit', 'Taktik Planı']]
let roomTab = 'kusanim'

export function renderRoom(root, { user, state, catalog, onMap, onHan }) {
  setScene('tavern')
  const c = state.character
  const cls = catalog.classById[c.class_id]
  const pPath = () => c.portrait_path || localStorage.getItem(portraitKey(user.id)) || null
  // Sunucu kaydında portre yoksa yerel seçimi yeniden yazmayı dene.
  if (!c.portrait_path && pPath()) setPortrait(pPath()).catch(() => {})
  const body = h('div')
  const tabs = h('div')
  const fail = (e) => mount(body, h('div', { class: 'alert' }, errorText(e)))
  const show = (id) => {
    roomTab = id
    mount(tabs, tabBar(ROOM_TABS, roomTab, show))
    if (id === 'kusanim') renderInventory(body, { state, catalog, portraitPath: pPath() }).catch(fail)
    else if (id === 'statlar') statsTab(body, { user, state, catalog, onChanged: () => document.dispatchEvent(new CustomEvent('ig:state-dirty')) }).catch(fail)
    else {
      const box = h('div', { class: 'frame' }, h('h2', null, 'Taktik Planı (Gambit)'), h('div', { class: 'muted small' }, 'Yükleniyor…'))
      mount(body, box)
      fillGambit(box, c, catalog).catch((e) => mount(box, h('h2', null, 'Taktik Planı (Gambit)'), h('div', { class: 'alert' }, errorText(e))))
    }
  }
  mount(
    root,
    h('div', { class: 'page wide' },
      h('div', { class: 'topbar' },
        h('div', { class: 'brand' }, 'Karakter Odası', h('small', null, `${c.name} · ${cls.name} · Seviye ${c.level}`)),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: onHan }, 'Kuzgun Hanı'), h('button', { class: 'small ghost', onclick: onMap }, 'Şehir Haritası'))),
      tabs, body),
  )
  show(roomTab)
}

// --- Kuzgun Hanı ------------------------------------------------------------------------------------------
const HAN_TABS = [['kontrat', 'Kontrat Fermanları'], ['nobet', 'Gece Nöbeti'], ['kelle', 'Kelle Ödülü Panosu']]
const DIFF = [['kolay', 'Kolay'], ['dengeli', 'Dengeli'], ['zorlu', 'Zorlu'], ['olumcul', 'Ölümcül']]

/** Zorluk yalnızca bir göstergedir: düşmanın seviyesi ve türü karakter seviyesine göre. */
function difficulty(enemy, level) {
  if (!enemy) return DIFF[1]
  let d = enemy.level - level
  if (enemy.kind === 'elit') d += 1
  if (enemy.kind === 'boss' || enemy.kind === 'dunya_bossu') d += 4
  return d <= -2 ? DIFF[0] : d <= 0 ? DIFF[1] : d <= 2 ? DIFF[2] : DIFF[3]
}

function contractsTab({ state, catalog, onBattle, onResume, showError }) {
  const c = state.character
  const res = state.resources
  const open = state.open_battle
  const onWatch = !!state.night_watch
  const cards = catalog.contracts.map((k) => {
    const lvlNeeded = Math.max(k.min_level, k.region?.unlock_level || 1)
    const locked = !k.region?.is_open || c.level < lvlNeeded
    const noEnergy = res.energy < k.energy_cost
    const blockReason = open ? 'Önce açık savaşını bitir.' : onWatch ? 'Gece Nöbetindeyken savaşa çıkılamaz.' : locked ? `Seviye ${lvlNeeded} gerekir.` : noEnergy ? 'Enerjin yetmiyor.' : ''
    const startBtn = (mode, label, primary) =>
      h('button', {
        class: primary ? 'primary' : '', disabled: !!blockReason, title: blockReason,
        onclick: async (ev) => {
          const btn = ev.currentTarget
          btn.disabled = true
          btn.replaceChildren(h('span', { class: 'spinner' }), 'Hazırlanıyor…')
          try {
            onBattle(await battle({ action: 'start', kind: 'kontrat', ref: k.id, mode }), k.name)
          } catch (e) {
            showError(e)
            btn.disabled = false
            btn.replaceChildren(label)
          }
        },
      }, label)
    const [dId, dName] = difficulty(k.enemy, c.level)
    const e = k.enemy
    const gold = e && (e.gold_max > e.gold_min ? `${nf.format(e.gold_min)}–${nf.format(e.gold_max)}` : nf.format(e.gold_min || 0))
    const sc = k.skill_check
    return h('article', { class: `ferman${locked ? ' locked' : ''}` },
      h('div', { class: 'seal', 'aria-hidden': 'true' }, roman(lvlNeeded)),
      h('div', { class: 'ferman-era' }, k.region?.name || 'Başkent'),
      h('h3', null, k.name),
      h('p', { class: 'intro' }, k.intro),
      h('div', { class: 'ferman-meta' },
        h('div', { class: 'fm' }, h('span', { class: 'fm-k' }, 'Zorluk'), h('span', { class: `fm-v diff-${dId}` }, dName)),
        h('div', { class: 'fm' }, h('span', { class: 'fm-k' }, 'Enerji'), h('span', { class: 'fm-v' }, k.energy_cost)),
        h('div', { class: 'fm' }, h('span', { class: 'fm-k' }, 'Ödül'), h('span', { class: 'fm-v', title: 'Beklenen ödül: tecrübe ve altın aralığı' }, e ? `${nf.format(e.xp)} XP` : '—'), gold && h('span', { class: 'fm-v small' }, `${gold} altın`))),
      e && h('div', { class: 'foe' }, h('strong', null, e.name), ` · Sv. ${e.level} · ${nf.format(e.hp)} can · AC ${e.ac}`),
      sc && h('div', { class: 'chips' }, h('span', { class: 'chip', title: 'Savaştan önce atılan yetenek zarı' }, `Yetenek zarı: ${STAT_LABEL[sc.stat]} ZZ ${sc.dc}`), h('span', { class: 'chip' }, `Sv. ${lvlNeeded}+`)),
      h('div', { class: 'ferman-actions' }, startBtn('canli', 'Canlı Savaş', true), startBtn('gambit', 'Gambit ile Hızlı Çöz', false)),
      blockReason && h('div', { class: 'ferman-block' }, blockReason))
  })
  return h('div', { class: 'stack' },
    open && h('div', { class: 'frame', style: { borderColor: 'var(--amber)' } },
      h('h2', null, 'Yarım kalmış bir savaşın var'),
      h('p', { class: 'muted' }, 'Açık savaşı bitirmeden yeni kontrata çıkamazsın.'),
      h('button', { class: 'primary', onclick: async (ev) => {
        const b = ev.currentTarget
        b.disabled = true
        try { await onResume() } catch (e) { showError(e); b.disabled = false }
      } }, 'Savaşa dön')),
    h('p', { class: 'muted serif' }, 'Duvardaki fermanlardan birini seç. Zarlar sunucuda atılır; sonuç ve ganimet sunucudan gelir.'),
    cards.length ? h('div', { class: 'ferman-grid' }, cards) : h('p', { class: 'muted' }, 'Şu an açık kontrat yok.'))
}

function watchTab({ state, catalog, onReload }) {
  const c = state.character
  const w = state.night_watch
  const perHour = Number(catalog.config?.night_watch_gold_per_hour ?? 0) + c.level * Number(catalog.config?.night_watch_gold_per_level ?? 0)
  const box = h('div', { class: 'frame watch-card' })
  let hours = 4
  let busy = false
  let note = null
  const draw = () => {
    if (w) {
      const ends = new Date(w.ends_at).getTime()
      const done = Math.min(w.hours, Math.floor((Date.now() - new Date(w.started_at).getTime()) / 3600000))
      const finished = Date.now() >= ends
      return mount(box,
        h('h2', null, 'Gece Nöbeti sürüyor'),
        h('div', { class: 'watch-lamp' },
          h('span', { class: 'big' }, finished ? 'Şafak söktü' : countdown(w.ends_at, { done: 'Şafak söktü', onDone: draw })),
          h('span', { class: 'cap' }, `${w.hours} saatlik nöbet · tamamlanan ${done} saat`)),
        perHour > 0 && h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Şu ana kadarki tahmini kazanç'), h('span', { class: 'v' }, `${nf.format(done * perHour)} altın`)),
        h('p', { class: 'muted small' }, 'Nöbetteyken savaşa çıkamazsın. Erken bitirirsen yalnızca tamamlanan saatlerin ödülünü alırsın; ara sıra materyal de bulunur.'),
        note && h('div', { class: note.ok ? 'notice' : 'alert' }, note.text),
        h('div', { class: 'row' },
          h('button', { class: finished ? 'primary' : 'danger', disabled: busy, onclick: async () => {
            if (!finished && !confirm('Nöbet henüz bitmedi. Şimdi bitirirsen yalnızca tamamlanan saatlerin ödülü verilir. Devam edilsin mi?')) return
            busy = true; draw()
            try {
              const r = await nightWatchClaim()
              note = { ok: true, text: `${r.hours} saat nöbet tuttun: +${nf.format(r.gold)} altın${r.loot?.length ? `, ${r.loot.length} ganimet` : ''}.` }
              setTimeout(onReload, 1400)
            } catch (e) { note = { ok: false, text: errorText(e) } }
            busy = false; draw()
          } }, finished ? 'Ödülü al' : 'Nöbeti erken bitir')))
    }
    mount(box,
      h('h2', null, 'Gece Nöbeti'),
      h('p', { class: 'serif' }, 'Hancı, kapıyı sabaha kadar bekleyecek birini arıyor. Nöbet tuttuğun her saat için altın, şansın varsa mahzenden materyal kazanırsın.'),
      h('label', null, 'Nöbet süresi'),
      h('div', { class: 'watch-hours', role: 'radiogroup' }, Array.from({ length: 8 }, (_, i) => i + 1).map((n) =>
        h('button', { type: 'button', role: 'radio', 'aria-checked': String(n === hours), class: `small${n === hours ? ' on' : ''}`, onclick: () => { hours = n; draw() } }, `${n}s`))),
      perHour > 0 && h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Tahmini kazanç'), h('span', { class: 'v' }, `${nf.format(hours * perHour)} altın`)),
      h('p', { class: 'muted small' }, 'Nöbet boyunca kontrata, zindana ya da arenaya çıkamazsın.'),
      state.open_battle && h('div', { class: 'notice warn' }, 'Önce açık savaşını bitir.'),
      note && h('div', { class: note.ok ? 'notice' : 'alert' }, note.text),
      h('button', { class: 'primary', disabled: busy || !!state.open_battle, onclick: async () => {
        busy = true; note = null; draw()
        try { await nightWatchStart(hours); onReload() } catch (e) { note = { ok: false, text: errorText(e) }; busy = false; draw() }
      } }, `${hours} saatlik nöbete başla`))
  }
  draw()
  return box
}

export async function renderHub(root, { user, state, catalog, onBattle, onResume, onReload, onMap, onRoom, tab = 'kontrat', onTab }) {
  setScene('tavern')
  let current = tab
  const msg = h('div', { class: 'alert hidden', role: 'alert' })
  const showError = (e) => { msg.textContent = errorText(e); msg.classList.remove('hidden') }
  const tabs = h('div')
  const body = h('div')
  const show = (id) => {
    current = id
    onTab?.(id)
    msg.classList.add('hidden')
    mount(tabs, tabBar(HAN_TABS, current, show))
    if (id === 'kontrat') mount(body, contractsTab({ state, catalog, onBattle, onResume, showError }))
    else if (id === 'nobet') mount(body, watchTab({ state, catalog, onReload }))
    else renderDungeon(body, { state, character: state.character, catalog, tab: 'kelle', embedded: true, onBattle, onResume }).catch(showError)
  }
  mount(
    root,
    h('div', { class: 'page wide' },
      h('div', { class: 'topbar' },
        h('div', { class: 'brand' }, 'Kuzgun Hanı', h('small', null, 'Fermanlar, nöbetler ve kelle ilanları')),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: onRoom }, 'Karakter Odası'), h('button', { class: 'ghost small', onclick: onReload }, 'Yenile'), h('button', { class: 'ghost small', onclick: onMap }, 'Şehir Haritası'))),
      msg, tabs, body),
  )
  show(current)
}

// --- Taktik Planı düzenleyici (en fazla 5 satır: EĞER koşul İSE aksiyon) --------------------
const CONDS = [
  ['her_zaman', 'her zaman', null], ['can_alti', 'canım şu %’nin altında', 'yuzde'], ['rakip_can_alti', 'rakibin canı şu %’nin altında', 'yuzde'],
  ['tur_en_az', 'tur şundan büyük/eşit', 'tur'], ['tur_esit', 'tur tam şu', 'tur'], ['yetenek_hazir', 'şu yetenek hazır', 'yetenek'],
  ['rakip_durum', 'rakipte şu durum var', 'durum'], ['kendi_durum', 'bende şu durum var', 'durum'], ['iksir_var', 'iksirim var', null],
]
const ACTS = [['temel_saldiri', 'temel saldırı', null], ['yetenek', 'yetenek kullan', 'yetenek'], ['iksir', 'iksir iç', 'kemer']]
const STATUSES = ['zehir', 'kanama', 'sersem', 'susturma', 'lanet', 'yaniyor', 'isaretli']
const STATUS_TR = { zehir: 'Zehir', kanama: 'Kanama', sersem: 'Sersem', susturma: 'Susturma', lanet: 'Lanet', yaniyor: 'Yanıyor', isaretli: 'İşaretli' }

function valueInput(type, value, abilities, onChange) {
  if (!type) return h('span')
  if (type === 'yetenek' || type === 'durum' || type === 'kemer') {
    const opts = type === 'yetenek' ? abilities.map((a) => [a.id, a.name]) : type === 'durum' ? STATUSES.map((s) => [s, STATUS_TR[s]]) : [[1, 'Kemer 1'], [2, 'Kemer 2']]
    const sel = h('select', { onchange: () => onChange(type === 'kemer' ? Number(sel.value) : sel.value) },
      opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value) }, l)))
    return sel
  }
  const inp = h('input', { type: 'number', min: 1, max: type === 'yuzde' ? 99 : 50, value: value ?? '', onchange: () => onChange(Number(inp.value)) })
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
  const move = (from, to) => {
    if (to < 0 || to >= rules.length || from === to) return
    const [r] = rules.splice(from, 1)
    rules.splice(to, 0, r)
    dirty = true
    draw()
  }
  const draw = () => {
    const cards = rules.map((r, i) => {
      const cOpt = CONDS.find((x) => x[0] === r.if.k) || CONDS[0]
      const aOpt = ACTS.find((x) => x[0] === r.then.k) || ACTS[0]
      const cs = h('select', { 'aria-label': `${i + 1}. satır koşulu`, onchange: () => { const o = CONDS.find((x) => x[0] === cs.value); r.if = { k: o[0], ...(o[2] ? { v: defaultVal(o[2], abilities) } : {}) }; dirty = true; draw() } },
        CONDS.map(([k, l]) => h('option', { value: k, selected: k === r.if.k }, l)))
      const as = h('select', { 'aria-label': `${i + 1}. satır aksiyonu`, onchange: () => { const o = ACTS.find((x) => x[0] === as.value); r.then = { k: o[0], ...(o[2] ? { v: defaultVal(o[2], abilities) } : {}) }; dirty = true; draw() } },
        ACTS.map(([k, l]) => h('option', { value: k, selected: k === r.then.k }, l)))
      const card = h('div', {
        class: 'gambit-card', draggable: 'true',
        ondragstart: (ev) => { dragFrom = i; card.classList.add('dragging'); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', String(i)) },
        ondragend: () => { dragFrom = null; draw() },
        ondragover: (ev) => {
          if (dragFrom == null) return
          ev.preventDefault()
          const after = ev.offsetY > card.offsetHeight / 2
          card.classList.toggle('drop-after', after)
          card.classList.toggle('drop-before', !after)
        },
        ondragleave: () => card.classList.remove('drop-after', 'drop-before'),
        ondrop: (ev) => {
          ev.preventDefault()
          if (dragFrom == null) return
          const after = ev.offsetY > card.offsetHeight / 2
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
        h('span', { class: 'gambit-kw' }, 'EĞER'), cs, h('span', { class: 'v1' }, valueInput(cOpt[2], r.if.v, abilities, (v) => { r.if.v = v; dirty = true })),
        h('span', { class: 'gambit-kw' }, 'İSE'), as, h('span', { class: 'v2' }, valueInput(aOpt[2], r.then.v, abilities, (v) => { r.then.v = v; dirty = true }))),
      h('div', { class: 'gambit-tools' },
        h('button', { type: 'button', class: 'small ghost', disabled: i === 0, 'aria-label': `${i + 1}. satırı yukarı taşı`, onclick: () => move(i, i - 1) }, '↑'),
        h('button', { type: 'button', class: 'small ghost', disabled: i === rules.length - 1, 'aria-label': `${i + 1}. satırı aşağı taşı`, onclick: () => move(i, i + 1) }, '↓'),
        h('button', { type: 'button', class: 'small danger', 'aria-label': `${i + 1}. satırı sil`, onclick: () => { rules.splice(i, 1); dirty = true; draw() } }, '×')))
      return card
    })
    mount(
      box,
      h('h2', null, 'Taktik Planı (Gambit)'),
      tabBar([['pve', 'Savaş (PvE)'], ['pvp', 'Arena (PvP)']], ctx, async (id) => {
        if (dirty && !confirm('Kaydedilmemiş değişiklikler var. Yine de geçilsin mi?')) return
        ctx = id
        status.textContent = ''
        try { rules = await myGambit(ctx); dirty = false } catch (e) { status.textContent = errorText(e) }
        draw()
      }),
      h('p', { class: 'muted serif' }, ctx === 'pvp'
        ? 'Darağacı Meydanı düelloları bu planla çözülür: hem sen saldırırken hem de başkaları sana meydan okuyunca. Yukarıdan aşağıya ilk uygun satır çalışır.'
        : 'Yukarıdan aşağıya ilk uygun satır çalışır; hiçbiri uymazsa temel saldırı yapılır. "Gambit ile Hızlı Çöz" bu planı kullanır.'),
      rules.length ? h('div', { class: 'gambit-list' }, cards) : h('p', { class: 'muted' }, 'Plan boş: Gambit yalnızca temel saldırı yapar.'),
      h('div', { class: 'row', style: { marginTop: '.9rem' } },
        h('button', { class: 'small', disabled: rules.length >= 5, onclick: () => { rules.push({ if: { k: 'her_zaman' }, then: { k: 'temel_saldiri' } }); dirty = true; draw() } }, `+ Satır ekle (${rules.length}/5)`),
        h('button', { class: 'small ghost', onclick: () => { rules = recommendedPlan(abilities, c); dirty = true; draw() } }, 'Önerilen plan'),
        h('button', { class: 'primary small', onclick: async (ev) => {
          ev.currentTarget.disabled = true
          status.textContent = 'Kaydediliyor…'
          try { rules = await saveGambit(rules, ctx); dirty = false; status.textContent = 'Kaydedildi.' } catch (e) { status.textContent = errorText(e) }
          draw()
        } }, 'Planı kaydet'),
        dirty && h('span', { class: 'chip brass' }, 'Kaydedilmedi'),
        status))
  }
  draw()
}

// Kullanıcı kuralı değil, yalnızca bir başlangıç önerisi: hazır yetenekleri sırayla kullan, can düşünce iksir iç.
function recommendedPlan(abilities, c) {
  const plan = [{ if: { k: 'can_alti', v: 40 }, then: { k: 'iksir', v: 1 } }]
  for (const a of abilities.filter((x) => x.effect?.kind !== 'heal' && x.effect?.kind !== 'buff').slice(0, 3)) {
    plan.push({ if: { k: 'yetenek_hazir', v: a.id }, then: { k: 'yetenek', v: a.id } })
  }
  plan.push({ if: { k: 'her_zaman' }, then: { k: 'temel_saldiri' } })
  return plan.slice(0, 5)
}
