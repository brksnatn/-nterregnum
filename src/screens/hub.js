// Kuzgun Hanı · Kontratlar, Gece Nöbeti ve Kelle Ödülü Panosu.
import { buildingHeader, tabBar } from '../ui/shell.js'
import { battle, errorText, nightWatchClaim, nightWatchStart } from '../lib/api.js'
import { h, mount, nf, setScene, STAT_LABEL } from '../ui/dom.js'
import { countdown } from '../ui/hud.js'
import { renderDungeon } from './dungeon.js'

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX']
const roman = (n) => ROMAN[n - 1] || String(n)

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
      buildingHeader('Kuzgun Hanı', onMap, `Enerji ${state.resources?.energy ?? '—'} · ${nf.format(state.character.gold)} altın`,
        [h('button', { class: 'small', onclick: onRoom }, 'Karakter Odası'),
          h('button', { class: 'ghost small', onclick: onReload }, 'Yenile')]),
      msg, tabs, body),
  )
  show(current)
}
