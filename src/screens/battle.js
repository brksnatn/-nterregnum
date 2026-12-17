// 4 · Savaş ekranı: sinematik düello düzeni, canlı sıra tabanlı hamle seçimi ya da "Gambit ile Hızlı Çöz".
// Zarlar, hasar, can ve ödüller yalnızca sunucudan (Edge Function `battle`) gelir; burada hiçbir hesap yapılmaz.
import { battle, errorText, itemsByIds } from '../lib/api.js'
import { artwork, confirmPanel } from '../ui/shell.js'
import { h, mount, nf, setScene, signed, sleep } from '../ui/dom.js'
import { itemIcon, rarityName, stackIcon } from '../ui/items.js'
import { logLine, statusTags } from '../ui/parts.js'

const KIND_TR = { kontrat: 'Kontrat', zindan: 'Zindan', arena: 'Arena', boss: 'Dünya Boss\'u', kelle: 'Kelle İlanı', baskin: 'Cemiyet Baskını' }
const RESULT = {
  zafer: { cls: 'win', title: 'ZAFER', sub: 'Düşman yere serildi.' },
  yenilgi: { cls: 'lose', title: 'YENİLGİ', sub: 'Yere düştün. Hanın yatağında kendine gelirsin.' },
  beraberlik: { cls: '', title: 'BERABERLİK', sub: 'Tur sınırı doldu. Sis iki tarafı da yuttu.' },
}
const ARENA_SUB = {
  zafer: { sub: 'Rakibini meydanda yere serdin.' },
  yenilgi: { sub: 'Düelloyu kaybettin.' },
  beraberlik: { sub: 'Sis iki savaşçıyı da yuttu. Kimse üstün çıkamadı.' },
}
const MIST_TURN = 15 // Kanlı Sis bu turdan itibaren hasarı büyütür (sunucu kuralı; burada yalnızca uyarı)
const D20_EVENTS = new Set(['saldiri', 'kontra', 'kurtarma', 'yetenek_zari', 'yetenek_zari_tekrar'])

/** d20 olayının doğal zarı (avantaj/dezavantajda seçilen). */
function naturalOf(e) {
  if (!D20_EVENTS.has(e.olay) || !Array.isArray(e.zar) || typeof e.zar[0] !== 'number') return null
  if (typeof e.secilen === 'number') return e.secilen
  if (e.zar.length === 2 && e.kenar === 'avantaj') return Math.max(...e.zar)
  if (e.zar.length === 2 && e.kenar === 'dezavantaj') return Math.min(...e.zar)
  return e.zar[0]
}

/** "[d20: 18 + 4 = 22 vs AC 16]" rozeti; Nat 20 altın, Nat 1 çatlak kırmızı. */
function rollBadge(e, nat) {
  const vs = e.ac != null ? `AC ${e.ac}` : e.dc != null ? `ZZ ${e.dc}` : null
  const b = Number(e.bonus || 0)
  const text = `${nat === 20 || nat === 1 ? 'Nat' : 'd20'} ${nat} ${b >= 0 ? '+' : '−'} ${Math.abs(b)} = ${e.toplam}${vs ? ` vs ${vs}` : ''}`
  const miss = e.sonuc === 'iska' || e.sonuc === 'kesin_iska'
  const cls = nat === 20 ? 'nat20' : nat === 1 ? 'nat1' : miss ? 'miss' : 'hit'
  return h('span', { class: `roll-badge ${cls}`, title: e.zar.length === 2 ? `Zarlar: ${e.zar.join(', ')} (${e.kenar})` : 'd20' }, text)
}

// Rozetle zaten gösterilen "d20 [..] +b = t / AC a" parçası metinden çıkarılır.
const stripRoll = (msg) => String(msg || '').replace(/:?\s*d20 \[[^\]]*\][^=]*=\s*-?\d+\s*\/\s*(AC|ZZ)\s*\d+/, '')

function timelineLine(e) {
  const nat = naturalOf(e)
  if (nat == null) return logLine(e)
  const el = logLine({ ...e, msg: stripRoll(e.msg) })
  el.querySelector('.dice')?.remove()
  el.classList.add('rolled')
  el.prepend(rollBadge(e, nat))
  if (nat === 20) el.classList.add('nat20')
  else if (nat === 1) el.classList.add('nat1')
  return el
}

export function renderBattle(root, { resp, title, catalog, onHome, homeLabel = 'Hana dön', portraitPath = null, onHealth }) {
  setScene(resp.kind === 'arena' ? 'arena' : 'battle')
  let view = resp.view
  let status = resp.status
  let result = resp.result
  let rewards = resp.rewards
  let busy = false
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let skip = reduced.matches
  let lastRoll = null // { nat, e }

  const logBox = h('div', { class: 'log', role: 'log', 'aria-label': 'Savaş olayları', tabindex: '0' })
  const noEntries = h('p', { class: 'muted small', role: 'status' })
  const diceOnly = h('button', { type: 'button', class: 'small', 'aria-pressed': 'false', onclick: () => {
    const filter = logBox.classList.toggle('only-rolls')
    diceOnly.setAttribute('aria-pressed', String(filter))
    updateLog()
  } }, 'Yalnızca d20')
  const expand = h('button', { type: 'button', class: 'small ghost', 'aria-expanded': 'false', onclick: () => {
    const open = logBox.classList.toggle('extended')
    expand.setAttribute('aria-expanded', String(open))
    expand.textContent = open ? 'Daralt' : 'Genişlet'
  } }, 'Genişlet')
  function updateLog() {
    const filtered = logBox.classList.contains('only-rolls')
    noEntries.hidden = filtered ? !!logBox.querySelector('.rolled') : !!logBox.childElementCount
    noEntries.textContent = filtered ? 'Henüz d20 atılmadı.' : 'Savaş başladığında hamleler burada görünecek.'
    logBox.hidden = !noEntries.hidden
    logBox.scrollTop = logBox.scrollHeight
  }
  const duelBox = h('div', { class: 'bt-duel' })
  const actionBar = h('div', { class: 'action-bar' })
  const bannerBox = h('div', { class: 'bt-banner' })
  const errBox = h('div', { class: 'alert hidden', role: 'alert' })
  const cards = { A: null, D: null }
  const center = h('div', { class: 'bt-center' })

  // Düşman portresi: kontrat kataloğunda adı eşleşen düşmanın görseli (varsa).
  const foePortrait = (f) => {
    if (f.tip !== 'dusman') return null
    return catalog.contracts.find((k) => k.enemy?.name === f.ad && k.enemy.portrait_path)?.enemy.portrait_path || null
  }

  function combatant(f, side) {
    const pct = f.max_can > 0 ? Math.max(0, Math.min(100, (f.can / f.max_can) * 100)) : 0
    const path = side === 'A' ? portraitPath : foePortrait(f)
    const pic = h('div', { class: 'cb-portrait' })
    const fallback = () => mount(pic, h('div', { class: 'silhouette', 'aria-hidden': 'true' },
      h('span', null, (f.ad || '?').slice(0, 1))))
    if (path) pic.append(artwork(path, { onMissing: fallback }))
    else fallback()
    const tags = statusTags(f)
    const sub = [f.tip === 'dusman' ? 'Düşman' : catalog.classById[f.sinif]?.name, `Sv. ${f.seviye}`].filter(Boolean).join(' · ')
    const el = h('div', { class: `combatant ${side === 'D' ? 'foe' : 'me'}` },
      pic,
      h('div', { class: 'cb-info' },
        h('div', { class: 'cb-sub' }, side === 'A' ? 'Sen · ' : '', sub),
        h('h2', { class: 'cb-name' }, f.ad),
        h('div', { class: 'cb-row' }, h('span', { class: 'ac-badge', title: 'Zırh Sınıfı' }, h('small', null, 'AC'), f.ac)),
        h('div', { class: `cb-hp${pct <= 25 ? ' low' : ''}` },
          h('div', { class: `bar hp${pct <= 25 ? ' low' : ''}`, role: 'progressbar', 'aria-label': `${f.ad} can`, 'aria-valuenow': Math.max(0, f.can), 'aria-valuemax': f.max_can }, h('i', { style: { width: `${pct}%` } })),
          h('div', { class: 'cb-hp-num' }, `HP  ${nf.format(Math.max(0, f.can))} / ${nf.format(f.max_can)}`)),
        h('div', { class: 'status-tags' }, tags.length ? tags : h('span', { class: 'muted small' }, 'Durum etkisi yok'))))
    cards[side] = el
    return el
  }

  function drawCenter() {
    // view.tur biten tur, kanli_sis bir sonraki hamlenin hasar çarpanı.
    const turn = status === 'bitti' ? view.tur : view.tur + 1
    const mistOn = status !== 'bitti' && !!view.kanli_sis
    const mistSoon = !mistOn && turn >= MIST_TURN - 3 && turn < MIST_TURN && status !== 'bitti'
    duelBox.classList.toggle('mist-active', mistOn)
    const nat = lastRoll?.nat
    const die = h('div', { class: `big-die${nat === 20 ? ' nat20' : nat === 1 ? ' nat1' : ''}${nat == null ? ' empty' : ''}${lastRoll?.fresh ? ' roll' : ''}`, 'aria-label': nat == null ? 'Henüz zar atılmadı' : `Son d20: ${nat}` },
      h('span', null, nat == null ? 'd20' : nat))
    if (lastRoll) lastRoll.fresh = false
    const cap = lastRoll ? `${lastRoll.e.kim === 'D' ? view.D.ad : view.A.ad} · ${lastRoll.e.toplam}${lastRoll.e.ac != null ? ` / AC ${lastRoll.e.ac}` : lastRoll.e.dc != null ? ` / ZZ ${lastRoll.e.dc}` : ''}` : 'Son d20 burada görünür'
    mount(center,
      h('div', { class: 'bt-turn' }, 'Tur ', h('b', null, turn),
        view.dalga && h('div', { class: 'bt-wave' }, `Dalga ${view.dalga.no} / ${view.dalga.toplam}`)),
      die,
      h('div', { class: 'bt-die-cap' }, cap),
      mistOn && h('div', { class: 'bt-mist', role: 'status' }, `Kanlı Sis · hasar ×${nf.format(view.kanli_sis)}`),
      mistSoon && h('div', { class: 'bt-mist soon' }, `Kanlı Sis ${MIST_TURN}. turda çöker`))
  }

  function drawDuel() {
    if (!duelBox.isConnected) return
    onHealth?.(view.A.can, view.A.max_can)
    drawCenter()
    mount(duelBox, combatant(view.A, 'A'), center, combatant(view.D, 'D'))
  }

  function flash(side) {
    const el = cards[side]
    if (!el) return
    el.classList.remove('hit')
    void el.offsetWidth
    el.classList.add('hit')
  }

  async function act(body) {
    if (busy) return
    busy = true
    skip = reduced.matches
    errBox.classList.add('hidden')
    drawActions()
    try {
      const r = await battle({ battle_id: resp.battle_id, ...body })
      if (!duelBox.isConnected) return
      resp = { ...resp, ...r }
      await reveal(r.log, r.status === 'bitti' || r.log.length > 20)
      if (!duelBox.isConnected) return
      view = r.view
      status = r.status
      result = r.result
      rewards = r.rewards
      drawDuel()
      await drawBanner()
    } catch (e) {
      errBox.textContent = errorText(e)
      errBox.classList.remove('hidden')
    } finally {
      busy = false
      drawActions()
    }
  }

  // Günlüğü sırayla gösterir; "Animasyonu atla" hepsini hemen açar.
  async function reveal(entries, fast) {
    const delay = entries.length > 24 ? 70 : fast ? 160 : 320
    for (const e of entries) {
      if (!logBox.isConnected) return
      logBox.append(timelineLine(e))
      if (!skip) updateLog()
      const nat = naturalOf(e)
      if (nat != null) {
        lastRoll = { nat, e, fresh: !skip }
        if (!skip) drawCenter()
        if ((e.olay === 'saldiri' || e.olay === 'kontra') && e.sonuc !== 'iska' && e.sonuc !== 'kesin_iska' && !skip) flash(e.hedef || (e.kim === 'A' ? 'D' : 'A'))
      }
      if (!skip) await sleep(delay)
    }
    updateLog()
    drawCenter()
  }

  async function drawBanner() {
    if (!bannerBox.isConnected || status !== 'bitti') return mount(bannerBox)
    mount(actionBar)
    const r = { ...(RESULT[result] || RESULT.beraberlik), ...(resp.kind === 'arena' ? ARENA_SUB[result] : null) }
    mount(bannerBox, await lootChest(r, rewards, catalog, h('button', { class: 'primary', onclick: onHome }, homeLabel)))
    bannerBox.scrollIntoView({ behavior: reduced.matches ? 'instant' : 'smooth', block: 'center' })
  }

  function drawActions() {
    if (status === 'bitti' && !busy) return mount(actionBar)
    if (busy) {
      return mount(actionBar, h('div', { class: 'action-pending row between' },
        h('span', { role: 'status' }, h('span', { class: 'spinner' }), 'Hamleler işleniyor…'),
        !reduced.matches && h('button', { class: 'ghost small', type: 'button', onclick: () => { skip = true } }, 'Animasyonu atla')))
    }
    const A = view.A
    const mine = catalog.abilities.filter((a) => a.class_id === A.sinif).sort((a, b) => a.unlock_level - b.unlock_level)
    const next = view.tur + 1
    const potionCap = view.iksir.icilen >= view.iksir.sinir
    const live = resp.mode === 'canli'
    const has = id => A.durumlar.some(d => d.id === id)
    const stunned = has('sersem')
    const healingBlock = effect => effect?.kind === 'heal' && has('lanet') ? 'Lanet iyileşmeyi engelliyor' : ''
    const send = actBody => () => act({ action: 'turn', act: actBody })
    const card = (className, name, hint, reason, action, icon, title) =>
      h('button', { type: 'button', class: className, disabled: !!reason, onclick: send(action), title },
        icon, h('span', { class: 'ab-name' }, name),
        h('span', { class: 'ab-sub' }, reason || hint))

    const abilityCards = mine.map(a => {
      const skill = A.yetenekler.find(x => x.id === a.id)
      const reason = !skill ? `Seviye ${a.unlock_level} gerekir`
        : has('susturma') ? 'Susturuldun'
        : skill.hazir_tur > next ? `${skill.hazir_tur - next} tur sonra hazır`
        : healingBlock(a.effect)
      const hint = [a.effect?.dice, `${a.cooldown} tur bekleme`].filter(Boolean).join(' · ')
      return card('ab-card', a.name, hint, reason, { k: 'yetenek', v: a.id }, null, a.description)
    })

    function potionSlot(pos) {
      const potion = A.kemer.find(x => x.pos === pos)
      if (!potion) return h('div', { class: 'ab-pot empty' }, `Yuva ${pos} boş`)
      const def = catalog.stackById[potion.id]
      const reason = potion.kalan <= 0 ? 'İksir tükendi' : potionCap ? 'İksir sınırına ulaştın' : healingBlock(def?.effect)
      return card('ab-pot', def?.name || potion.id, `×${potion.kalan}`, reason,
        { k: 'iksir', v: pos }, stackIcon(catalog, potion.id), def?.description)
    }

    const resolve = async () => {
      if (live && !await confirmPanel('Gambit ile Hızlı Çöz',
        'Kalan turlarda hamleleri Taktik Planın seçer. Savaş bitene kadar müdahale edemezsin.', 'Savaşı çöz')) return
      await act({ action: 'resolve' })
    }
    mount(actionBar,
      live && h('div', { class: 'ab-group' },
        h('span', { class: 'ab-label' }, `${next}. tur · Hamleni seç`),
        h('div', { class: 'ab-cards' },
          card('ab-card basic', stunned ? 'Turu geçir' : 'Temel Saldırı', stunned ? 'Sersemledin' : 'Bekleme yok', '', { k: 'temel_saldiri' }),
          !stunned && abilityCards)),
      live && !stunned && h('div', { class: 'ab-group' },
        h('span', { class: 'ab-label' }, `İksir kullanımı · ${view.iksir.icilen}/${view.iksir.sinir}`),
        h('div', { class: 'ab-pots' }, potionSlot(1), potionSlot(2))),
      h('div', { class: 'ab-resolve' },
        h('button', { class: 'primary', type: 'button', onclick: resolve }, 'Gambit ile Hızlı Çöz'),
        h('span', { class: 'muted small' }, live ? 'Kalan turları Taktik Planın oynar.' : 'Yarım kalan savaşı planınla tamamla.')))

  }

  mount(
    root,
    h('div', { class: 'bt' },
      h('div', { class: 'bt-frame' },
        h('div', { class: 'bt-title' },
          h('div', { class: 'brand' }, title || KIND_TR[resp.kind] || 'Savaş', h('small', null, `${KIND_TR[resp.kind] || 'Savaş'} · ${resp.mode === 'canli' ? 'Canlı savaş' : 'Gambit çözümü'}`)),
          h('button', { class: 'ghost small', onclick: onHome }, homeLabel)),
        errBox,
        duelBox,
        bannerBox,
        actionBar),
      h('div', { class: 'frame bt-log' },
        h('div', { class: 'row between' }, h('h2', null, 'Savaş Günlüğü'),
          h('div', { class: 'row' }, diceOnly, expand)), noEntries, logBox)),
  )
  window.scrollTo(0, 0)
  updateLog()
  drawDuel()
  busy = true
  drawActions()
  ;(async () => {
    await reveal(resp.log, resp.log.length > 12)
    if (!duelBox.isConnected) return
    busy = false
    await drawBanner()
    drawActions()
  })()
}

/** Sonuç: ganimet sandığı kartı (XP, altın ve nadirlik çerçeveli eşya simgeleri). Değerler sunucudan; hesap yok. */
async function lootChest(r, rw, catalog, homeBtn) {
  const nums = []
  const num = (cls, k, v) => nums.push(h('div', { class: `chest-num ${cls}` }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)))
  const extra = []
  const line = (k, v) => extra.push(h('div', { class: 'kv' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v)))
  const loot = []
  if (rw && typeof rw === 'object') {
    if (rw.xp) num('xp', 'Tecrübe', `+${nf.format(rw.xp)}`)
    if (rw.gold) num('gold', 'Altın', `+${nf.format(rw.gold)}`)
    if (rw.level?.level_up > 0) num('lvl', 'Seviye atladın', `Sv. ${rw.level.level}`)
    if (rw.honor_delta != null) num('', 'Şeref', `${signed(rw.honor_delta)}`)
    if (rw.honor_delta != null && rw.honor != null) line('Toplam Şeref', nf.format(rw.honor))
    if (rw.applied != null && rw.boss_hp != null) {
      line('Boss\'a verilen hasar', nf.format(rw.applied))
      line('Boss\'un kalan canı', rw.defeated ? 'Düştü!' : nf.format(rw.boss_hp))
    }
    const l = rw.loot
    if (l?.items?.length) {
      try {
        for (const it of await itemsByIds(l.items)) {
          loot.push(h('div', { class: `loot-item rar-${it.rarity}`, title: `${catalog.names[it.base_id] || it.base_id} · ${rarityName(catalog, it.rarity)}` },
            itemIcon(catalog, it.base_id), h('span', { class: 'loot-name' }, catalog.names[it.base_id] || it.base_id)))
        }
      } catch { line('Eşya', `${l.items.length} adet`) }
    }
    for (const s of l?.stacks || rw.stacks || []) {
      loot.push(h('div', { class: 'loot-item rar-siradan', title: catalog.names[s.id] || s.id },
        stackIcon(catalog, s.id), h('span', { class: 'loot-name' }, `${catalog.names[s.id] || s.id} ×${s.qty}`)))
    }
    if (l?.lost > 0) line('Çanta dolu', `${l.lost} eşya çantaya sığmadı`)
  }
  return h('div', { class: `chest ${r.cls}` },
    h('div', { class: 'chest-title' }, r.title),
    h('div', { class: 'chest-sub' }, r.sub),
    nums.length ? h('div', { class: 'chest-nums' }, nums) : null,
    loot.length ? h('div', null, h('h3', null, 'Ganimet'), h('div', { class: 'chest-loot' }, loot)) : null,
    !loot.length && !nums.length && !extra.length && h('p', { class: 'muted small' }, 'Bu savaştan ganimet çıkmadı.'),
    extra.length ? h('div', { class: 'chest-extra' }, extra) : null,
    homeBtn)
}
