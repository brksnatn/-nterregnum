// Darağacı Meydanı (PvP Arena): Şeref Puanı, Şeref Ligleri, rakip kartları, liderlik tablosu ve düello geçmişi.
// Elo, lig, bilet, rakip seçimi ve savaş sunucuda çözülür (arena_* RPC'leri + Edge Function "battle");
// ekran yalnızca sunucunun verdiği değerleri gösterir.
import { buildingHeader, tabBar } from '../ui/shell.js'
import { arenaDuel, arenaHistory, arenaLeaderboard, arenaOpponents, arenaOverview, battle, errorText } from '../lib/api.js'
import { h, mount, nf, setScene, signed } from '../ui/dom.js'
import { logLine } from '../ui/parts.js'
import { until } from './dungeon.js'

export const TABS = [
  ['rakipler', 'Rakipler'],
  ['liderlik', 'Liderlik Tablosu'],
  ['gecmis', 'Düello Geçmişi'],
]

const RESULT_TR = { zafer: 'Zafer', yenilgi: 'Yenilgi', beraberlik: 'Beraberlik' }
const RESULT_CLS = { zafer: 'good', yenilgi: 'bad', beraberlik: '' }
const LEAGUE_CLS = { serseri: '', avci: 'brass', muhafiz: 'brass', yargic: 'good', lord: 'good' }

const when = (iso) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export async function renderArena(root, { state, character, catalog, tab = 'rakipler', onBattle, onResume, onMap, onRoom }) {
  setScene('arena')
  let current = tab
  let ov = null
  let opponents = null
  let board = null
  let history = null
  let openDuel = null // { id, data }
  let busy = false
  let err = null
  const open = state?.open_battle
  const body = h('div')
  const className = (id) => catalog.classById[id]?.name || ''

  async function loadOverview() { ov = await arenaOverview() }

  async function challenge(o) {
    if (busy) return
    busy = true
    err = null
    draw()
    try {
      const started = await battle({ action: 'start', kind: 'arena', opponent: o.char_id, mode: 'gambit' })
      let resp = started
      try { // düello Taktik Planlarıyla hemen çözülür
        const r = await battle({ action: 'resolve', battle_id: started.battle_id })
        resp = { ...started, ...r, log: [...(started.log || []), ...(r.log || [])] }
      } catch { /* çözülemezse savaş ekranından "Gambit ile Hızlı Çöz" ile bitirilir */ }
      onBattle(resp, `Meydan Okuma · ${o.name}`)
    } catch (e) {
      err = errorText(e)
      busy = false
      try { await loadOverview() } catch { /* eski değerler kalsın */ }
      draw()
    }
  }

  // --- Üst şerit ------------------------------------------------------------------------------------------
  function header() {
    if (!ov && err) return null
    if (!ov) return h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Meydan hazırlanıyor…'))
    const lg = ov.leagues
    const cur = lg.findIndex((l) => l.id === ov.league)
    const floor = lg[cur].min
    const ceil = ov.next_league_at
    const pct = ceil ? Math.min(100, Math.max(0, ((ov.honor - floor) / (ceil - floor)) * 100)) : 100
    const stat = (k, v, sub) => h('div', null, h('div', { class: 'muted small' }, k), h('div', { class: 'big' }, v), sub)
    return h('div', { class: 'frame arena-now' },
      h('div', { class: 'row between' },
        stat('Şeref Puanı', nf.format(ov.honor)),
        stat('Lig', h('span', { class: `chip ${LEAGUE_CLS[ov.league] || ''}` }, ov.league_name), ov.is_lord && h('div', { class: 'muted small' }, 'Önceki sezonun Arena Lordu')),
        stat('Arena Bileti', `${ov.tickets} / ${ov.ticket_max}`, ov.next_ticket_at && h('div', { class: 'muted small' }, 'Sonraki bilet: ', until(ov.next_ticket_at))),
        stat('Sıra', ov.rank ? `#${ov.rank}` : '—', h('div', { class: 'muted small' }, `${ov.wins} G · ${ov.losses} M · ${ov.draws} B`)),
        stat('Sezon sonu', until(ov.season.ends_at, 'bitti'))),
      h('div', { class: 'bar en', role: 'progressbar', 'aria-label': 'Lig ilerlemesi · Şeref', 'aria-valuenow': ov.honor, 'aria-valuemax': ceil || ov.honor }, h('i', { style: { width: `${pct}%` } })),
      h('div', { class: 'muted small' }, ov.next_league
        ? `${ov.next_league_name} Ligi için ${nf.format(Math.max(0, ceil - ov.honor))} Şeref daha. `
        : 'Şeref Ligi\'nin zirvesindesin.'),
      h('div', { class: 'league-road' }, lg.map((l, i) =>
        h('div', { class: i === cur ? 'active' : i < cur ? 'passed' : '', 'aria-current': i === cur ? 'step' : null },
          h('strong', null, l.name), h('span', { class: 'mono' }, nf.format(l.min) + ' Şeref')))))
  }

  // --- Rakipler ------------------------------------------------------------------------------------------
  function rivalsTab() {
    const blocked = open ? 'Önce açık savaşını bitir.' : ov && ov.tickets < 1 ? 'Arena Biletin kalmadı.' : ''
    return h('div', { class: 'stack' },
      h('details', { class: 'rules' }, h('summary', null, 'Düello kuralları ve ödüller'),
        h('p', { class: 'muted serif' }, `Meydan Okuyacağın düello asenkrondur: rakip çevrimdışı olsa bile o anki kuşanımı ve Arena Taktik Planıyla savaşır. Her düello 1 Arena Bileti harcar; bilet 2 saatte bir yenilenir. Aynı rakibe ${ov?.repeat_hours || 24} saatte en çok ${ov?.repeat_limit || 3} kez saldırabilirsin. Galibiyet ${ov?.win_gold ?? 25} altın da getirir.`)),
      h('div', { class: 'row' },
        h('button', { disabled: busy, onclick: async () => { err = null; opponents = null; draw(); try { opponents = await arenaOpponents() } catch (e) { err = errorText(e); opponents = [] } draw() } }, 'Rakipleri Yenile'),
        h('button', { class: 'ghost small', onclick: onRoom }, 'Arena Taktik Planını düzenle')),
      opponents == null ? h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Meydanda rakip aranıyor…'))
        : opponents.length === 0 ? h('p', { class: 'muted' }, 'Şu an sana yakın rakip yok. Biraz sonra yenile.')
          : h('div', { class: 'rivals' }, opponents.map((o) => h('div', { class: 'frame rival' },
            h('span', { class: 'crest', 'aria-hidden': 'true' }, o.name.slice(0,1)), h('h3', null, o.name),
            h('div', { class: 'muted small' }, `${className(o.class)} · Sv. ${o.level}`),
            h('div', { class: 'chips' },
              h('span', { class: `chip ${LEAGUE_CLS[o.league_id] || ''}` }, o.league),
              h('span', { class: 'chip brass' }, `${nf.format(o.honor)} Şeref`),
              h('span', { class: 'chip' }, `${o.wins} G · ${o.losses} M`)),
            h('div', { class: 'chips' },
              h('span', { class: 'chip good', title: 'Kazanırsan alacağın Şeref' }, `Zafer ${signed(o.gain)}`),
              h('span', { class: 'chip bad', title: 'Kaybedersen yitireceğin Şeref' }, `Yenilgi ${signed(-o.loss)}`)),
            h('div', { class: 'muted small' }, `Bu rakibe kalan hak: ${o.hits_left}`),
            h('button', { class: 'primary', disabled: busy || !!blocked || o.hits_left === 0, title: blocked, onclick: () => challenge(o) },
              busy ? [h('span', { class: 'spinner' }), 'Düello…'] : 'Meydan Oku'),
            (blocked || o.hits_left === 0) && h('div', { class: 'muted small' }, blocked || 'Bu rakibe karşı düello hakkın kalmadı.')))))
  }

  // --- Liderlik ------------------------------------------------------------------------------------------
  function boardTab() {
    if (board == null) return h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Liste yükleniyor…'))
    return h('div', { class: 'stack' },
      h('p', { class: 'muted serif' }, `Şeref sıralaması bu sezona aittir. Sezon kapanınca zirvedeki savaşçı (en az ${ov?.lord_min_matches ?? 10} maç) Arena Lordu olur, Şehir Tellalı bunu forumda ilan eder; Şeref yarı yarıya sıfırlanır.`),
      board.length === 0 ? h('p', { class: 'muted' }, 'Meydanda henüz kimse savaşmadı. İlk düelloyu sen başlat.')
        : h('table', { class: 'lb' },
          h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Savaşçı'), h('th', null, 'Lig'), h('th', { class: 'num' }, 'Şeref'), h('th', { class: 'num' }, 'G / M'))),
          h('tbody', null, board.map((r) => h('tr', { class: r.char_id === character.id ? 'me' : '' },
            h('td', null, r.rank),
            h('td', null, r.name, h('span', { class: 'muted small' }, ` · ${className(r.class)} Sv. ${r.level}`)),
            h('td', null, r.league),
            h('td', { class: 'num' }, nf.format(r.honor)),
            h('td', { class: 'num' }, `${r.wins} / ${r.losses}`))))))
  }

  // --- Geçmiş ---------------------------------------------------------------------------------------------
  function historyTab() {
    if (history == null) return h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Geçmiş yükleniyor…'))
    return h('div', { class: 'stack' },
      h('p', { class: 'muted serif' }, 'Hem meydan okuduğun hem sana meydan okunan düellolar burada. Bir düelloyu açıp d20 zar günlüğünü tur tur okuyabilirsin.'),
      history.length === 0 ? h('p', { class: 'muted' }, 'Henüz düello yok.')
        : history.map((d) => {
          const isOpen = openDuel?.id === d.id
          return h('div', { class: `frame duel${isOpen ? ' open' : ''}` },
            h('div', { class: 'row between' },
              h('div', null,
                h('strong', null, d.role === 'saldiri' ? 'Saldırı' : 'Savunma'), ' · ', d.opponent.name,
                h('span', { class: 'muted small' }, ` · ${className(d.opponent.class)} Sv. ${d.opponent.level} · ${when(d.created_at)} · ${d.turns} tur`)),
              h('div', { class: 'chips' },
                h('span', { class: `chip ${RESULT_CLS[d.result] || ''}` }, RESULT_TR[d.result] || d.result),
                d.honor_delta != null && h('span', { class: `chip ${d.honor_delta >= 0 ? 'good' : 'bad'}` }, `${signed(d.honor_delta)} Şeref`),
                d.gold > 0 && h('span', { class: 'chip brass' }, `+${nf.format(d.gold)} altın`),
                h('button', { class: 'small', 'aria-expanded': String(isOpen), onclick: () => toggleDuel(d) }, isOpen ? 'Günlüğü kapat' : 'Günlüğü oku'))),
            isOpen && duelLog(d))
        }))
  }

  function duelLog(d) {
    if (!openDuel.data) return h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Günlük açılıyor…'))
    const x = openDuel.data
    const flip = x.role === 'savunma' // günlükte A = saldıran; savunan kendini "ben" olarak okur
    const entries = x.log.map((e) => (flip && e.kim ? { ...e, kim: e.kim === 'A' ? 'D' : e.kim === 'D' ? 'A' : e.kim } : e))
    const who = (p) => `${p.name} (${className(p.class)} Sv. ${p.level})`
    return h('div', null,
      h('div', { class: 'muted small', style: { margin: '.5rem 0' } }, `${who(x.attacker)} saldırdı, ${who(x.defender)} savundu. ${flip ? 'Günlükte sen "ben" tarafındasın.' : ''}`),
      h('div', { class: 'log', role: 'log' }, entries.map(logLine)))
  }

  async function toggleDuel(d) {
    if (openDuel?.id === d.id) { openDuel = null; return draw() }
    const request = { id: d.id, data: null }
    openDuel = request
    err = null
    draw()
    try { request.data = await arenaDuel(d.id) } catch (e) {
      if (openDuel !== request) return
      err = errorText(e)
      openDuel = null
    }
    draw()
  }

  // --- İskelet --------------------------------------------------------------------------------------------
  function draw() {
    const tabs = tabBar(TABS, current, select)
    const panel = { rakipler: rivalsTab, liderlik: boardTab, gecmis: historyTab }[current]()
    mount(body,
      buildingHeader('Darağacı Meydanı', onMap,
        ov ? `Şeref ${nf.format(ov.honor)} · Arena bileti ${ov.tickets} / ${ov.ticket_max}` : 'Arena bilgileri bekleniyor…'),
      open && h('div', { class: 'frame', style: { borderColor: 'var(--ember)' } },
        h('h2', null, 'Yarım kalmış bir savaşın var'),
        h('p', { class: 'muted' }, 'Açık savaşı bitirmeden yeni savaşa giremezsin.'),
        h('button', { class: 'primary', onclick: async (ev) => { ev.currentTarget.disabled = true; try { await onResume() } catch (e) { err = errorText(e); draw() } } }, 'Savaşa dön')),
      header(),
      err && h('div', { class: 'alert', role: 'alert' }, err),
      ov ? h('div', { class: 'frame' }, tabs, panel) : err && h('button', { onclick: init }, 'Tekrar dene'))
  }

  async function select(id) {
    current = id
    err = null
    draw()
    try {
      if (id === 'rakipler' && opponents == null) opponents = await arenaOpponents()
      if (id === 'liderlik') board = await arenaLeaderboard(50)
      if (id === 'gecmis') history = await arenaHistory(30)
    } catch (e) {
      err = errorText(e)
      if (id === 'rakipler') opponents = []
      if (id === 'liderlik') board = []
      if (id === 'gecmis') history = []
    }
    draw()
  }

  mount(root, h('div', { class: 'page wide venue arena-hall' }, body))
  async function init() {
    err = null
    draw()
    try { await loadOverview() } catch (e) { err = errorText(e); return draw() }
    await select(current)
  }
  await init()
}
