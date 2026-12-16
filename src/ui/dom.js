// Küçük DOM yardımcısı: h('div', { class: 'x', onclick }, 'metin', çocuk…)
// Metin her zaman textContent olarak eklenir (innerHTML kullanılmaz → XSS yok).
export function h(tag, attrs, ...children) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue
    if (k === 'class') el.className = v
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v)
    else if (k === 'dataset') Object.assign(el.dataset, v)
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v)
    else if (v === true) el.setAttribute(k, '')
    else el.setAttribute(k, v)
  }
  append(el, children)
  return el
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue
    el.append(c instanceof Node ? c : document.createTextNode(String(c)))
  }
}

export function mount(root, ...nodes) {
  root.replaceChildren()
  append(root, nodes)
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

export const STAT_LABEL = { str: 'STR', dex: 'DEX', con: 'CON', int: 'INT', wis: 'WIS', cha: 'CHA' }
export const STAT_NAME = {
  str: 'Güç', dex: 'Çeviklik', con: 'Bünye', int: 'Zekâ', wis: 'İrade', cha: 'Karizma',
}
export const STATS = ['str', 'dex', 'con', 'int', 'wis', 'cha']
export const statMod = (v) => Math.floor((v - 10) / 2)
export const signed = (n) => (n >= 0 ? `+${n}` : `−${-n}`)
export const nf = new Intl.NumberFormat('tr-TR')

// Sahne arka planı (styles.css: body[data-scene="…"]): 'tavern' | 'battle' | null.
export const setScene = (name) => {
  if (name) document.body.dataset.scene = name
  else delete document.body.dataset.scene
}
