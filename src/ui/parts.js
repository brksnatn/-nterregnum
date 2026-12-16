// Ortak arayüz parçaları: portre, durum etiketleri, savaş günlüğü satırı.
import { h } from './dom.js'
import { assetUrl } from '../lib/supabase.js'

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI']

// Sınıf kimliği (veritabanı) → görsel dosya öneki (manifest.json). Her sınıfın 2 portresi var.
export const PORTRAIT_PREFIX = {
  sovalye: 'knight', silahsor: 'gunslinger', simyaci: 'alchemist', ruhban: 'cleric', haydut: 'rogue', buyucu: 'mage',
}
export const PORTRAITS_PER_CLASS = 2
export const PORTRAIT_LABELS = {
  knight_01: 'Şövalye (Kadın)', knight_02: 'Şövalye (Erkek)',
  gunslinger_01: 'Silahşör (Erkek)', gunslinger_02: 'Silahşör (Kadın)',
  alchemist_01: 'Simyacı (Gözlüklü)', alchemist_02: 'Simyacı (Veba Maskeli)',
  cleric_01: 'Ruhban (Erkek)', cleric_02: 'Ruhban (Kadın)',
  rogue_01: 'Haydut (Kadın)', rogue_02: 'Haydut (Erkek)',
  mage_01: 'Büyücü (Kadın)', mage_02: 'Büyücü (Erkek)',
}
export const portraitPath = (classId, n) => `portraits/${PORTRAIT_PREFIX[classId] || classId}_${String(n).padStart(2, '0')}.webp`
export const portraitLabel = (path) => PORTRAIT_LABELS[/portraits\/(\w+)\.webp$/.exec(path || '')?.[1]] || ''

/**
 * Yağlı boya portre. Görsel game-assets/portraits/ altında henüz yoksa CSS ile çizilmiş
 * gotik yer tutucu görünür (SVG ya da çizgi film çizimi yok).
 */
export function portrait({ path, label = '', n = 1, className = '' }) {
  const box = h('div', { class: `portrait ${className}` })
  const ph = h(
    'div',
    { class: 'ph' },
    h('div', { class: 'numeral' }, ROMAN[(n - 1) % ROMAN.length]),
    h('div', { class: 'cls' }, label),
    h('div', { class: 'soon' }, 'portre yükleniyor'),
  )
  box.append(ph)
  if (path) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async' })
    img.addEventListener('load', () => ph.remove())
    img.addEventListener('error', () => img.remove())
    img.src = assetUrl(path)
    box.prepend(img)
  }
  return box
}

const STATUS_TR = {
  zehir: 'Zehir', kanama: 'Kanama', sersem: 'Sersem', susturma: 'Susturma',
  lanet: 'Lanet', yaniyor: 'Yanıyor', isaretli: 'İşaretli',
}
export const statusName = (id) => STATUS_TR[id] || id

export function statusTags(view) {
  const tags = []
  for (const s of view.durumlar || []) tags.push(h('span', { class: 'chip bad' }, `${statusName(s.id)} · ${s.tur}`))
  for (const m of view.etkiler || []) {
    const txt = Object.entries(m.mods || {})
      .map(([k, v]) => (k === 'disadvantage' ? 'Dezavantaj' : `${k.toUpperCase()} ${v > 0 ? '+' : ''}${v}`))
      .join(' ')
    tags.push(h('span', { class: 'chip good' }, `${txt} · ${m.tur}`))
  }
  if (view.sonraki_hasar_carpani) tags.push(h('span', { class: 'chip brass' }, `Sonraki hasar ×${view.sonraki_hasar_carpani}`))
  return tags
}

// --- savaş günlüğü ---------------------------------------------------------------------------
const D20_EVENTS = new Set(['saldiri', 'kontra', 'kurtarma', 'yetenek_zari'])

function diceChips(e) {
  if (!Array.isArray(e.zar) || e.zar.length === 0 || typeof e.zar[0] !== 'number') return null
  const d20 = D20_EVENTS.has(e.olay)
  const chosen = typeof e.secilen === 'number' ? e.secilen : null
  const dropped = d20 && e.zar.length === 2 && chosen !== null
  let usedChosen = false
  const chips = e.zar.map((v) => {
    let cls = 'die'
    if (d20) {
      if (v === 20) cls += ' nat20'
      else if (v === 1) cls += ' nat1'
      if (dropped && v === chosen && !usedChosen) usedChosen = true
      else if (dropped) cls += ' dim'
    }
    return h('span', { class: cls }, v)
  })
  return h('span', { class: 'dice', title: d20 ? 'd20' : 'hasar zarları' }, chips)
}

/** Günlük satırı → DOM. `sideA` oyuncunun tarafıdır (A). */
export function logLine(e) {
  const o = e.olay
  let cls = 'ln'
  if (o === 'tur') cls += e.sis ? ' tur mist' : ' tur'
  else if (o === 'bitis') cls += ' end'
  else if (['basla', 'inisiyatif', 'yetenek_zari', 'taktik', 'dalga', 'durum_bitti', 'eylem_gecersiz'].includes(o)) cls += ' sys'
  else if (o === 'kanli_sis') cls += ' mist'
  else {
    cls += e.kim === 'D' ? ' foe' : ' me'
    if (o === 'iyilesme' || o === 'iksir' || o === 'arinma') cls += ' heal'
    if (e.sonuc === 'kritik') cls += ' crit'
    if (e.sonuc === 'iska' || e.sonuc === 'kesin_iska') cls += ' miss'
  }
  const chips = D20_EVENTS.has(o) || o === 'durum_hasari' || o === 'hasar' ? diceChips(e) : null
  return h('div', { class: cls, dataset: { olay: o } }, chips, e.msg)
}
