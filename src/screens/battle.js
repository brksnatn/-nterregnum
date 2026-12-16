// 4 · Savaş ekranı: canlı sıra tabanlı hamle seçimi ya da "Gambit ile Hızlı Çöz".
// Zarlar, hasar, can ve ödüller yalnızca sunucudan (Edge Function `battle`) gelir.
import { battle, errorText, itemsByIds } from '../lib/api.js'
import { h, mount, nf, setScene, signed, sleep } from '../ui/dom.js'
import { logLine, statusTags } from '../ui/parts.js'

const KIND_TR = { kontrat: 'Kontrat', zindan: 'Zindan', arena: 'Arena', boss: 'Dünya Boss\'u', kelle: 'Kelle İlanı' }
const RESULT = {
  zafer: { cls: 'win', title: 'ZAFER', sub: 'Düşman yere serildi.' },
  yenilgi: { cls: 'lose', title: 'YENİLGİ', sub: 'Yere düştün. Hanın yatağında kendine gelirsin.' },
  beraberlik: { cls: '', title: 'BERABERLİK', sub: 'Sis iki tarafı da yuttu; tur sınırı doldu.' },
}

const ARENA_SUB = {
  zafer: { sub: 'Rakibini meydanda yere serdin.' },
  yenilgi: { sub: 'Meydan bu kez seni yendi; Şeref kaybettin.' },
  beraberlik: { sub: 'Sis iki savaşçıyı da yuttu; kimse üstün çıkamadı.' },
}

export function renderBattle(root, { resp, title, catalog, onHome, homeLabel = 'Hana dön' }) {
  setScene(resp.kind === 'arena' ? 'arena' : 'battle') // sahne: Dış Sur (kontrat) ya da Darağacı Meydanı (PvP)
  let view = resp.view
  let status = resp.status
  let result = resp.result
  let rewards = resp.rewards
  let busy = false
  let skip = false

  const logBox = h('div', { class: 'log', role: 'log', 'aria-live': 'polite' })
  const arena = h('div', { class: 'arena' })
  const actions = h('div', { class: 'frame actions' })
  const bannerBox = h('div')
  const errBox = h('div', { class: 'alert hidden', role: 'alert' })

  function fighterPanel(f, side) {
    const pct = f.max_can > 0 ? Math.max(0, Math.round((f.can / f.max_can) * 100)) : 0
    return h('div', { class: `frame fighter${side === 'D' ? ' foe' : ''}` },
      h('div', { class: 'name' }, f.ad),
      h('div', { class: 'sub' }, [f.tip === 'dusman' ? 'Düşman' : catalog.classById[f.sinif]?.name, `Sv. ${f.seviye}`].filter(Boolean).join(' · ')),
      h('div', { class: 'nums' }, h('span', null, `Can ${f.can} / ${f.max_can}`), h('span', null, `AC ${f.ac}`)),
      h('div', { class: `bar hp${pct <= 25 ? ' low' : ''}`, role: 'progressbar', 'aria-valuenow': f.can, 'aria-valuemax': f.max_can }, h('i', { style: { width: `${pct}%` } })),
      h('div', { class: 'status-tags', style: { marginTop: '.5rem' } }, statusTags(f)),
    )
  }

  function drawArena() {
    const wave = view.dalga ? h('div', { class: 'muted small center', style: { gridColumn: '1 / -1' } }, `Dalga ${view.dalga.no} / ${view.dalga.toplam}`) : null
    const mist = view.kanli_sis ? h('div', { class: 'chip bad', style: { gridColumn: '1 / -1', justifySelf: 'center' } }, `Kanlı Sis: hasar ×${view.kanli_sis.toFixed(1)}`) : null
    mount(arena, wave, mist, fighterPanel(view.A, 'A'), fighterPanel(view.D, 'D'))
  }

  async function act(body, btn) {
    if (busy) return
    busy = true
    errBox.classList.add('hidden')
    drawActions()
    try {
      const r = await battle({ battle_id: resp.battle_id, ...body })
      resp = { ...resp, ...r }
      await reveal(r.log, r.status === 'bitti' || r.log.length > 20)
      view = r.view
      status = r.status
      result = r.result
      rewards = r.rewards
      drawArena()
      await drawBanner()
    } catch (e) {
      errBox.textContent = errorText(e)
      errBox.classList.remove('hidden')
    } finally {
      busy = false
      drawActions()
    }
  }

  // Günlüğü sırayla gösterir (akış okunabilsin diye); "Atla" hepsini hemen açar.
  async function reveal(entries, fast) {
    skip = false
    const delay = entries.length > 24 ? 70 : fast ? 160 : 320
    for (const e of entries) {
      logBox.append(logLine(e))
      logBox.scrollTop = logBox.scrollHeight
      if (!skip) await sleep(delay)
    }
  }

  async function drawBanner() {
    if (status !== 'bitti') return mount(bannerBox)
    const r = { ...(RESULT[result] || RESULT.beraberlik), ...(resp.kind === 'arena' ? ARENA_SUB[result] : null) }
    const body = await rewardLines(rewards, catalog)
    mount(
      bannerBox,
      h('div', { class: `banner ${r.cls}` },
        h('h2', null, r.title), h('div', { class: 'muted' }, r.sub),
        body.length ? h('div', { class: 'rewards' }, body) : null,
        h('div', { style: { marginTop: '.9rem' } }, h('button', { class: 'primary', onclick: onHome }, homeLabel))),
    )
  }

  function drawActions() {
    if (status === 'bitti') {
      return mount(actions, h('h2', null, 'Savaş bitti'), h('p', { class: 'muted small' }, 'Günlüğü kaydırarak savaşı baştan okuyabilirsin.'), h('button', { class: 'primary', onclick: onHome }, homeLabel))
    }
    const A = view.A
    const mine = catalog.abilities.filter((a) => a.class_id === A.sinif).sort((a, b) => a.unlock_level - b.unlock_level)
    const next = view.tur + 1
    const potionCap = view.iksir.icilen >= view.iksir.sinir
    const live = resp.mode === 'canli'

    const btn = (label, sub, body, disabled, title) =>
      h('button', { type: 'button', disabled: busy || disabled, title: title || '', onclick: () => act({ action: 'turn', act: body }) }, h('span', null, label), sub && h('span', { class: 'sub' }, sub))

    const abilityButtons = mine.map((a) => {
      const st = A.yetenekler.find((x) => x.id === a.id)
      if (!st) return btn(a.name, `Sv. ${a.unlock_level}'de açılır`, null, true, a.description)
      const wait = st.hazir_tur - next
      const sil = A.durumlar.some((d) => d.id === 'susturma')
      return btn(a.name, sil ? 'Susturuldun' : wait > 0 ? `${wait} tur sonra` : `bekleme ${a.cooldown}`, { k: 'yetenek', v: a.id }, wait > 0 || sil, a.description)
    })
    const potionButtons = A.kemer.length
      ? A.kemer.map((b) => btn(catalog.names[b.id] || b.id, `kemer ${b.pos} · ${b.kalan} kaldı`, { k: 'iksir', v: b.pos }, b.kalan <= 0 || potionCap))
      : [h('div', { class: 'muted small' }, 'Kemerinde iksir yok.')]

    mount(
      actions,
      h('h2', null, live ? `${next}. tur · hamlen` : 'Savaş yarım kaldı'),
      live && [
        h('h3', null, 'Saldırı'),
        btn('Temel Saldırı', 'silahınla', { k: 'temel_saldiri' }, false),
        h('h3', null, 'Yetenekler'),
        abilityButtons,
        h('h3', null, `İksirler (${view.iksir.icilen}/${view.iksir.sinir})`),
        potionButtons,
        h('hr', { class: 'rule' }),
      ],
      h('button', { class: 'primary', type: 'button', disabled: busy, onclick: () => act({ action: 'resolve' }) },
        busy ? [h('span', { class: 'spinner' }), 'Çözülüyor…'] : 'Gambit ile Hızlı Çöz'),
      h('p', { class: 'muted small', style: { marginTop: '.5rem' } }, 'Savaşın kalanı Taktik Planınla sunucuda çözülür.'),
      busy && h('button', { class: 'ghost small', type: 'button', onclick: () => { skip = true } }, 'Animasyonu atla'),
    )
  }

  mount(
    root,
    h('div', { class: 'page' },
      h('div', { class: 'topbar' },
        h('div', { class: 'brand' }, title || KIND_TR[resp.kind] || 'Savaş', h('small', null, `${KIND_TR[resp.kind] || 'Savaş'} · ${resp.mode === 'canli' ? 'Canlı' : 'Gambit'}`)),
        h('button', { class: 'ghost small', onclick: onHome, disabled: false }, homeLabel)),
      errBox, bannerBox, arena,
      h('div', { class: 'battle-main' },
        h('div', { class: 'frame' }, h('h2', null, 'Savaş günlüğü'), logBox),
        actions),
    ),
  )
  drawArena()
  busy = true
  drawActions()
  ;(async () => {
    await reveal(resp.log, resp.log.length > 12)
    busy = false
    await drawBanner()
    drawActions()
  })()
}

// Ödül JSON'unu okunur satırlara çevirir (sunucunun verdiği değerler; hesap yok).
async function rewardLines(r, catalog) {
  if (!r || typeof r !== 'object') return []
  const lines = []
  const line = (k, v) => h('div', { class: 'kv' }, h('span', { class: 'k' }, k), h('span', { class: 'v' }, v))
  if (r.applied != null && r.boss_hp != null) {
    lines.push(line('Boss\'a verilen hasar', nf.format(r.applied)))
    lines.push(line('Boss\'un kalan canı', r.defeated ? 'Düştü!' : nf.format(r.boss_hp)))
  }
  if (r.honor_delta != null) {
    lines.push(line('Şeref', `${signed(r.honor_delta)} (toplam ${nf.format(r.honor)})`))
  }
  if (r.xp) lines.push(line('Tecrübe', `+${nf.format(r.xp)} XP`))
  if (r.gold) lines.push(line('Altın', `+${nf.format(r.gold)}`))
  if (r.level?.level_up > 0) lines.push(line('Seviye atladın!', `Sv. ${r.level.level}`))
  const loot = r.loot
  if (loot?.items?.length) {
    try {
      for (const it of await itemsByIds(loot.items)) lines.push(line('Eşya', `${catalog.names[it.base_id] || it.base_id}${it.rarity !== 'siradan' ? ` (${it.rarity})` : ''}`))
    } catch { lines.push(line('Eşya', `${loot.items.length} adet`)) }
  }
  for (const s of loot?.stacks || r.stacks || []) lines.push(line('Yığın', `${catalog.names[s.id] || s.id} ×${s.qty}`))
  if (loot?.lost > 0) lines.push(line('Çanta dolu', `${loot.lost} eşya çantaya sığmadı`))
  return lines
}
