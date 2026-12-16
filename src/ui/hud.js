// Sabit üst HUD: portre · ad · seviye · sınıf · cemiyet etiketi | can · enerji (+geri sayım) · XP · biletler | altın · harita · çıkış.
// Değerler character_state'ten gelir; mutasyon yapan her RPC / savaş hamlesinden sonra (ig:state-dirty) yeniden okunur.
import { characterState, guildTag, myItems } from '../lib/api.js'
import { assetUrl } from '../lib/supabase.js'
import { h, mount, nf } from './dom.js'
import { summarize } from './loadout.js'

const FORUM_URL = 'https://malikaneforum.tr/'

/** "mm:ss" ya da "Ss Dd" geri sayım; eleman DOM'dan kalkınca durur. Süre dolunca `onDone` bir kez çağrılır. */
export function countdown(iso, { onDone, done = '—' } = {}) {
  const span = h('span', { class: 'mono' })
  let fired = false
  const paint = () => {
    let s = Math.round((new Date(iso).getTime() - Date.now()) / 1000)
    if (s <= 0) {
      span.textContent = done
      if (!fired && onDone) { fired = true; onDone() }
      return
    }
    const hh = Math.floor(s / 3600); s -= hh * 3600
    const m = Math.floor(s / 60)
    span.textContent = hh > 0 ? `${hh}s ${String(m).padStart(2, '0')}dk` : `${m}:${String(s - m * 60).padStart(2, '0')}`
  }
  paint()
  const timer = setInterval(() => (span.isConnected ? paint() : clearInterval(timer)), 1000)
  return span
}

function meter(kind, label, value, max, extra) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0
  return h('div', { class: `hud-meter ${kind}${pct <= 25 && kind === 'hp' ? ' low' : ''}` },
    h('div', { class: 'hud-meter-top' }, h('span', { class: 'hud-meter-lbl' }, label), h('span', { class: 'hud-meter-val mono' }, `${nf.format(value)} / ${nf.format(max)}`), extra),
    h('div', { class: `bar ${kind}`, role: 'progressbar', 'aria-label': label, 'aria-valuenow': value, 'aria-valuemax': max }, h('i', { style: { width: `${pct}%` } })))
}

/** Seviye ilerlemesi: xp_table[level-1] → xp_table[level] (birikimli tablo). */
export function xpProgress(xpTable, level, xp) {
  const lo = Number(xpTable?.[level - 1] ?? 0)
  const hi = Number(xpTable?.[level] ?? 0)
  if (!hi || hi <= lo) return { pct: 100, into: 0, need: 0, max: true }
  return { pct: Math.max(0, Math.min(100, ((xp - lo) / (hi - lo)) * 100)), into: xp - lo, need: hi - lo, max: false }
}

/**
 * HUD'u `host` içine çizer. `getView()` geçerli ekranın adını verir (harita düğmesini vurgulamak için).
 * Dönen nesne: { update(state), destroy() }.
 */
export function createHud(host, { catalog, portraitFallback, onMap, onRoom, onLogout }) {
  let state = null
  let tag = null
  let tagFor = null
  let timer = null
  let alive = true
  let maxHp = null

  const refresh = () => {
    clearTimeout(timer)
    timer = setTimeout(async () => {
      if (!alive) return
      try { draw(await characterState()) } catch { /* HUD sessizce eski değerde kalır */ }
    }, 450)
  }
  document.addEventListener('ig:state-dirty', refresh)

  async function loadTag() {
    const gid = state?.guild?.id || null
    if (gid === tagFor) return
    tagFor = gid
    tag = null
    if (!gid) return
    try { tag = await guildTag(gid) } catch { tag = null }
    if (alive && tagFor === gid) paint()
  }

  function paint() {
    if (!state?.character) return mount(host)
    const c = state.character
    const r = state.resources || {}
    const cls = catalog.classById[c.class_id]
    const portrait = c.portrait_path || portraitFallback?.() || null
    const xp = xpProgress(catalog.xpTable, c.level, c.xp)
    // Kalıcı can yok: her savaş tam canla başlar. Gösterilen değer, kuşanımla birlikte savaştaki azami candır.
    const hp = maxHp ? { can: maxHp, max: maxHp } : null

    const energyExtra = r.energy < r.energy_max && r.energy_next_at
      ? h('span', { class: 'hud-next', title: 'Sonraki enerji puanına kalan süre' }, '+1 ', countdown(r.energy_next_at, { onDone: refresh, done: 'şimdi' }))
      : null

    const ticket = (label, n, max, next, title) => h('span', { class: 'hud-ticket', title },
      h('span', { class: 'hud-ticket-lbl' }, label),
      h('span', { class: 'mono' }, `${n ?? 0}/${max ?? 0}`),
      n < max && next ? h('span', { class: 'hud-ticket-next' }, countdown(next, { onDone: refresh })) : null)

    mount(host,
      h('div', { class: 'hud-inner' },
        h('div', { class: 'hud-id' },
          h('button', { type: 'button', class: 'hud-portrait', onclick: onRoom, title: 'Karakter Odası', 'aria-label': 'Karakter Odası' },
            portrait ? h('img', { src: assetUrl(portrait), alt: '', decoding: 'async' }) : h('span', { class: 'hud-portrait-ph' }, (c.name || '?').slice(0, 1)),
            h('span', { class: 'hud-lvl mono', 'aria-label': `Seviye ${c.level}` }, c.level)),
          h('div', { class: 'hud-name' },
            h('div', { class: 'hud-name-top' }, h('span', { class: 'hud-char' }, c.name), tag && h('span', { class: 'hud-tag', title: tag.name }, `[${tag.tag}]`)),
            h('div', { class: 'hud-class' }, cls?.name || c.class_id, c.stat_points > 0 && h('span', { class: 'hud-points', title: 'Dağıtılmamış stat puanı' }, ` · +${c.stat_points} puan`)))),
        h('div', { class: 'hud-meters' },
          hp && meter('hp', 'Can', hp.can, hp.max),
          meter('en', 'Enerji', r.energy ?? 0, r.energy_max ?? 0, energyExtra),
          h('div', { class: 'hud-xp', title: xp.max ? 'Azami seviye' : `${nf.format(xp.into)} / ${nf.format(xp.need)} XP` },
            h('div', { class: 'bar xp thin' }, h('i', { style: { width: `${xp.pct}%` } })),
            h('span', { class: 'hud-xp-lbl mono' }, xp.max ? 'Azami seviye' : `XP ${nf.format(xp.into)} / ${nf.format(xp.need)}`)),
          h('div', { class: 'hud-tickets' },
            ticket('Zindan', r.dungeon_tickets, r.dungeon_ticket_max, r.dungeon_next_at, 'Zindan bileti'),
            ticket('Arena', r.arena_tickets, r.arena_ticket_max, r.arena_next_at, 'Arena bileti'),
            state.night_watch && h('span', { class: 'hud-ticket watch', title: 'Gece Nöbeti sürüyor' }, h('span', { class: 'hud-ticket-lbl' }, 'Nöbet'), countdown(state.night_watch.ends_at, { done: 'bitti' })))),
        h('div', { class: 'hud-right' },
          h('span', { class: 'hud-gold', title: 'Altın' }, h('span', { class: 'hud-coin', 'aria-hidden': 'true' }), h('span', { class: 'mono' }, nf.format(c.gold))),
          h('button', { type: 'button', class: 'small hud-map', onclick: onMap }, 'Şehir Haritası'),
          h('a', { class: 'hud-link', href: FORUM_URL, title: 'Malikane forumuna dön' }, 'Foruma dön'),
          h('button', { type: 'button', class: 'ghost small', onclick: onLogout }, 'Çıkış'))))
  }

  async function loadHp() {
    const c = state?.character
    if (!c) return
    try {
      const eq = (await myItems()).filter((i) => i.equipped)
      maxHp = summarize(catalog, c, eq).hp
    } catch { maxHp = null }
    if (alive) paint()
  }

  function draw(s) {
    state = s
    paint()
    loadTag()
    loadHp()
  }

  return {
    update: draw,
    refresh,
    destroy() {
      alive = false
      clearTimeout(timer)
      document.removeEventListener('ig:state-dirty', refresh)
      mount(host)
    },
  }
}
