// 3 · Kuzgun Hanı: karakter özeti, kuşanım, Taktik Planı ve kontratlar.
import { battle, equippedItems, errorText, myGambit, saveGambit, setPortrait } from '../lib/api.js'
import { h, mount, nf, setScene, signed, STAT_LABEL, STAT_NAME, STATS, statMod } from '../ui/dom.js'
import { assetUrl } from '../lib/supabase.js'
import { PORTRAITS_PER_CLASS, portrait, portraitLabel, portraitPath } from '../ui/parts.js'
import { portraitKey } from './create.js'

const SLOT_TR = {
  ana_silah: 'Ana el', yan_el: 'Yan el', govde: 'Gövde', baslik: 'Başlık', eldiven: 'Eldiven', cizme: 'Çizme',
  pelerin: 'Pelerin', yuzuk: 'Yüzük', kolye: 'Kolye', iksir_kemeri: 'Kemer',
}
const RARITY_TR = { siradan: '', nadir: 'nadir', essiz: 'eşsiz', efsanevi: 'efsanevi', yadigar: 'yadigâr' }

// Savaşta kullanılan maksimum can formülünün yalnızca ÖNİZLEMESİ (kuşanım hariç); gerçeği sunucuda.
function hpPreview(hitDie, level, con) {
  const m = statMod(con)
  let hp = Math.max(1, hitDie + m)
  for (let l = 2; l <= level; l++) hp += Math.max(1, Math.floor(hitDie / 2) + 1 + m)
  return hp
}

function countdown(iso) {
  const span = h('span', { class: 'mono' })
  const paint = () => {
    const s = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 1000))
    span.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
  }
  paint()
  const timer = setInterval(() => (span.isConnected ? paint() : clearInterval(timer)), 1000)
  return span
}

/** Karakter kartı + statlar + kuşanım (Karakter Odası ekranının gövdesi). */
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

function characterColumn({ user, state, catalog }) {
  const c = state.character
  const res = state.resources
  const cls = catalog.classById[c.class_id]
  const portraitPathNow = c.portrait_path || localStorage.getItem(portraitKey(user.id)) || null
  // Sunucu kaydında portre yoksa yerel seçimi yeniden yazmayı dene (dosya game-assets'e yüklendiyse kabul edilir).
  if (!c.portrait_path && portraitPathNow) setPortrait(portraitPathNow).catch(() => {})

  // --- Karakter kartı ---
  const energyPct = Math.round((res.energy / res.energy_max) * 100)
  const portraitBox = h('div')
  const drawPortrait = () => {
    const path = c.portrait_path || portraitPathNow
    mount(portraitBox, portrait({ className: 'hub-portrait', path, label: cls.name, n: Number(/_(\d+)\./.exec(path || '')?.[1] || 1) }))
  }
  drawPortrait()
  const picker = portraitPicker({ user, c, cls, onSaved: () => { drawPortrait() } })
  const left = h(
    'div',
    { class: 'stack' },
    h(
      'div',
      { class: 'frame' },
      portraitBox,
      h('h2', { style: { margin: '.9rem 0 0', color: 'var(--parchment)', fontSize: '1.6rem' } }, c.name),
      h('div', { class: 'muted serif' }, `${cls.name} · Seviye ${c.level}`),
      h('hr', { class: 'rule' }),
      h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Can (taban, kuşanım hariç)'), h('span', { class: 'v' }, `≈ ${hpPreview(cls.hit_die, c.level, c.con)}`)),
      h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Altın'), h('span', { class: 'v' }, nf.format(c.gold))),
      h('div', { class: 'kv' }, h('span', { class: 'k' }, 'Tecrübe (XP)'), h('span', { class: 'v' }, nf.format(c.xp))),
      c.stat_points > 0 && h('div', { class: 'notice small' }, `${c.stat_points} dağıtılmamış stat puanın var.`),
      h('div', { class: 'kv', style: { marginTop: '.5rem' } }, h('span', { class: 'k' }, 'Enerji'), h('span', { class: 'v' }, `${res.energy} / ${res.energy_max}`)),
      h('div', { class: 'bar en', role: 'progressbar', 'aria-valuenow': res.energy, 'aria-valuemax': res.energy_max }, h('i', { style: { width: `${energyPct}%` } })),
      res.energy_next_at && h('div', { class: 'muted small' }, 'Sonraki enerji: ', countdown(res.energy_next_at)),
    ),
    picker,
    h(
      'div',
      { class: 'frame' },
      h('h2', null, 'Statlar'),
      h('div', { class: 'stat-table' },
        STATS.map((k) =>
          h('div', { class: 'stat-row', style: { gridTemplateColumns: '4.2rem 1fr auto' } },
            h('span', { class: 'lbl' }, STAT_LABEL[k]),
            h('span', { class: 'muted small' }, STAT_NAME[k]),
            h('span', { class: 'val', style: { minWidth: '5rem' } }, c[k], h('span', { class: 'mod' }, signed(statMod(c[k]))))),
        ),
      ),
      h('hr', { class: 'rule' }),
      h('div', { class: 'small' }, h('strong', { class: 'serif' }, `${cls.passive_name}: `), cls.passive_text),
    ),
    h('div', { class: 'frame', id: 'gear' }, h('h2', null, 'Kuşanım'), h('div', { class: 'muted small' }, 'Yükleniyor…')),
  )

  fillGear(left.querySelector('#gear'), catalog).catch((e) => mount(left.querySelector('#gear'), h('h2', null, 'Kuşanım'), h('div', { class: 'alert' }, errorText(e))))
  return left
}

export function renderRoom(root, { user, state, catalog, onMap, onHan, onLogout }) {
  setScene('tavern')
  const c = state.character
  const gambitBox = h('div', { class: 'frame' }, h('h2', null, 'Taktik Planı (Gambit)'), h('div', { class: 'muted small' }, 'Yükleniyor…'))
  mount(
    root,
    h('div', { class: 'page' },
      h('div', { class: 'topbar' },
        h('div', { class: 'brand' }, 'Karakter Odası', h('small', null, c.name)),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: onMap }, 'Şehir Haritası'), h('button', { class: 'small', onclick: onHan }, 'Kuzgun Hanı'), h('button', { class: 'ghost small', onclick: onLogout }, 'Çıkış'))),
      h('div', { class: 'grid-hub' }, characterColumn({ user, state, catalog }), h('div', { class: 'stack' }, gambitBox))),
  )
  fillGambit(gambitBox, c, catalog).catch((e) => mount(gambitBox, h('h2', null, 'Taktik Planı (Gambit)'), h('div', { class: 'alert' }, errorText(e))))
}

export async function renderHub(root, { user, state, catalog, onBattle, onResume, onReload, onLogout, onMap, onRoom }) {
  setScene('tavern')
  const c = state.character
  const res = state.resources
  const msg = h('div', { class: 'alert hidden', role: 'alert' })
  const showError = (e) => { msg.textContent = errorText(e); msg.classList.remove('hidden') }

  // --- Kontratlar ---
  const open = state.open_battle
  const contractCards = catalog.contracts.map((k) => {
    const lvlNeeded = Math.max(k.min_level, k.region?.unlock_level || 1)
    const locked = !k.region?.is_open || c.level < lvlNeeded
    const noEnergy = res.energy < k.energy_cost
    const blockReason = open ? 'Önce açık savaşını bitir.' : locked ? `Seviye ${lvlNeeded} gerekir.` : noEnergy ? 'Enerjin yetmiyor.' : ''
    const startBtn = (mode, label, primary) =>
      h('button', {
        class: primary ? 'primary' : '', disabled: !!blockReason, title: blockReason,
        onclick: async (ev) => {
          const btn = ev.currentTarget
          msg.classList.add('hidden')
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
    const sc = k.skill_check
    return h(
      'div',
      { class: 'contract' },
      h('div', { class: 'row between' },
        h('h3', null, k.name),
        h('div', { class: 'chips' },
          h('span', { class: 'chip brass' }, `Enerji ${k.energy_cost}`),
          h('span', { class: `chip${locked ? ' bad' : ''}` }, `Sv. ${lvlNeeded}+`),
          k.region && h('span', { class: 'chip' }, k.region.name))),
      h('div', { class: 'intro' }, k.intro),
      h('div', { class: 'chips' },
        k.enemy && h('span', { class: 'chip' }, `${k.enemy.name} · Sv.${k.enemy.level} · ${k.enemy.hp} can · AC ${k.enemy.ac}`),
        sc && h('span', { class: 'chip', title: 'Savaştan önce atılan yetenek zarı' }, `Yetenek zarı: ${STAT_LABEL[sc.stat]} ZZ ${sc.dc}`)),
      h('div', { class: 'row' },
        startBtn('canli', 'Canlı Savaş', true),
        startBtn('gambit', 'Gambit ile Hızlı Çöz', false),
        blockReason && h('span', { class: 'muted small' }, blockReason)),
    )
  })

  const resume = open && h(
    'div',
    { class: 'frame', style: { borderColor: 'var(--ember)' } },
    h('h2', null, 'Yarım kalmış bir savaşın var'),
    h('p', { class: 'muted' }, 'Açık savaşı bitirmeden yeni kontrata çıkamazsın.'),
    h('button', { class: 'primary', onclick: async (ev) => {
      const b = ev.currentTarget
      b.disabled = true
      try { await onResume() } catch (e) { showError(e); b.disabled = false }
    } }, 'Savaşa dön'),
  )


  const right = h(
    'div',
    { class: 'stack' },
    msg,
    resume,
    h('div', { class: 'frame' },
      h('h2', null, 'Kuzgun Hanı · Kontratlar'),
      h('p', { class: 'muted serif' }, 'Duvardaki fermanlardan birini seç. Zarlar sunucuda atılır; sonuç ve ganimet sunucudan gelir.'),
      contractCards.length ? contractCards : h('p', { class: 'muted' }, 'Şu an açık kontrat yok.')),
  )

  mount(
    root,
    h('div', { class: 'page' },
      h('div', { class: 'topbar' },
        h('div', { class: 'brand' }, 'Kuzgun Hanı', h('small', null, 'Interregnum')),
        h('div', { class: 'row' }, h('button', { class: 'small', onclick: onMap }, 'Şehir Haritası'), h('button', { class: 'small', onclick: onRoom }, 'Karakter Odası'), h('button', { class: 'ghost small', onclick: onReload }, 'Yenile'), h('button', { class: 'ghost small', onclick: onLogout }, 'Çıkış'))),
      right),
  )

  // Asenkron bölümler: hata verirse yalnızca kendi kutusunda gösterilir.
}

// Eşya simgesi: veritabanındaki item_bases.icon_path; dosya yoksa hiçbir şey gösterilmez.
function itemIcon(path) {
  if (!path) return null
  const img = h('img', { class: 'item-ico', alt: '', loading: 'lazy', decoding: 'async' })
  img.addEventListener('error', () => img.remove())
  img.src = assetUrl(path)
  return img
}

async function fillGear(box, catalog) {
  const items = await equippedItems()
  const rows = items.map((it) =>
    h('div', { class: 'kv' },
      h('span', { class: 'k' }, SLOT_TR[it.slot] || it.slot),
      h('span', { class: 'v', style: { fontFamily: 'var(--sans)', textAlign: 'right' } }, itemIcon(catalog.icons[it.base_id]), catalog.names[it.base_id] || it.base_id, RARITY_TR[it.rarity] ? ` (${RARITY_TR[it.rarity]})` : '')))
  mount(box, h('h2', null, 'Kuşanım'), rows.length ? rows : h('div', { class: 'muted small' }, 'Kuşanılmış eşya yok.'))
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
  let rules = await myGambit()
  const abilities = catalog.abilities.filter((a) => a.class_id === c.class_id && a.unlock_level <= c.level)
  const status = h('span', { class: 'muted small' })
  const draw = () => {
    const rows = rules.map((r, i) => {
      const cOpt = CONDS.find((x) => x[0] === r.if.k) || CONDS[0]
      const aOpt = ACTS.find((x) => x[0] === r.then.k) || ACTS[0]
      const cs = h('select', { onchange: () => { const o = CONDS.find((x) => x[0] === cs.value); r.if = { k: o[0], ...(o[2] ? { v: defaultVal(o[2], abilities) } : {}) }; draw() } },
        CONDS.map(([k, l]) => h('option', { value: k, selected: k === r.if.k }, l)))
      const as = h('select', { onchange: () => { const o = ACTS.find((x) => x[0] === as.value); r.then = { k: o[0], ...(o[2] ? { v: defaultVal(o[2], abilities) } : {}) }; draw() } },
        ACTS.map(([k, l]) => h('option', { value: k, selected: k === r.then.k }, l)))
      return h('div', { class: 'gambit-row' },
        h('span', { class: 'no' }, i + 1),
        cs, h('span', { class: 'v1' }, valueInput(cOpt[2], r.if.v, abilities, (v) => { r.if.v = v })),
        as, h('span', { class: 'v2' }, valueInput(aOpt[2], r.then.v, abilities, (v) => { r.then.v = v })))
    })
    mount(
      box,
      h('h2', null, 'Taktik Planı (Gambit)'),
      h('p', { class: 'muted small' }, 'Yukarıdan aşağıya ilk uygun satır çalışır; hiçbiri uymazsa temel saldırı yapılır. "Gambit ile Hızlı Çöz" bu planı kullanır. En fazla 5 satır.'),
      rules.length ? rows : h('p', { class: 'muted small' }, 'Plan boş: Gambit yalnızca temel saldırı yapar.'),
      h('div', { class: 'row', style: { marginTop: '.5rem' } },
        h('button', { class: 'small', disabled: rules.length >= 5, onclick: () => { rules.push({ if: { k: 'her_zaman' }, then: { k: 'temel_saldiri' } }); draw() } }, '+ Satır ekle'),
        h('button', { class: 'small ghost', disabled: rules.length === 0, onclick: () => { rules.pop(); draw() } }, 'Son satırı sil'),
        h('button', { class: 'small ghost', onclick: () => { rules = recommendedPlan(abilities, c); draw() } }, 'Önerilen plan'),
        h('button', { class: 'primary small', onclick: async (ev) => {
          ev.currentTarget.disabled = true
          status.textContent = 'Kaydediliyor…'
          try { rules = await saveGambit(rules); status.textContent = 'Kaydedildi.' } catch (e) { status.textContent = errorText(e) }
          draw()
        } }, 'Planı kaydet'),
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
