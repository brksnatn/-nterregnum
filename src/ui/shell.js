import { h } from './dom.js'

// Kovanın erişilemediği durumda aynı WebP'nin depodaki kopyasını kullan.
const bucket = (import.meta.env.VITE_ASSET_BASE_URL ||
  `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/public/game-assets`).replace(/\/$/, '')

const unavailable = new Set()

export function artwork(path, { onMissing, ...attrs } = {}) {
  const img = h('img', { alt: '', decoding: 'async', ...attrs })
  const localCopy = () => {
    unavailable.add(path)
    img.onerror = () => { img.remove(); onMissing?.() }
    img.src = `${import.meta.env.BASE_URL}assets/${path}`
  }
  if (unavailable.has(path)) localCopy()
  else {
    img.onerror = localCopy
    img.src = `${bucket}/${path}`
  }
  return img
}

export const ornament = () => h('div', { class: 'ornament', 'aria-hidden': 'true' }, '◆')

export function gate(title, subtitle, ...content) {
  return h('section', { class: 'gate' },
    artwork('scenes/battle_bg.webp', { class: 'gate-landscape', fetchpriority: 'high' }),
    h('div', { class: 'gate-card' },
      h('div', { class: 'wax', 'aria-hidden': 'true' }, 'I'),
      h('h1', null, title),
      h('p', { class: 'gate-caption' }, subtitle),
      ornament(), ...content))
}

export function statusPanel(message, { kind = 'loading', action, onAction } = {}) {
  const error = kind === 'error'
  return h('div', { class: kind === 'loading' ? 'loading' : error ? 'alert' : 'notice', role: error ? 'alert' : 'status' },
    h('span', null, kind === 'loading' && h('span', { class: 'spinner' }), message),
    onAction && h('button', { type: 'button', class: 'small', onclick: onAction }, action))
}

export function buildingHeader(title, onMap, summary, actions = []) {
  return h('header', { class: 'building-head' },
    h('div', { class: 'building-title' },
      h('h1', null, title),
      h('div', { class: 'resource-line' }, summary)),
    h('div', { class: 'building-links' }, actions,
      h('button', { type: 'button', class: 'return-map', onclick: onMap }, '‹ Haritaya Dön')))
}

// Yerel dialog odağı içeride tutar, Esc ile kapanır ve odağı açan düğmeye verir.
export function openPanel(title, content) {
  const panel = h('dialog', { class: 'parchment-panel', 'aria-label': title },
    h('header', { class: 'row between' }, h('h2', null, title),
      h('button', { type: 'button', class: 'ghost', 'aria-label': 'Kapat', onclick: () => panel.close() }, '×')),
    content)
  panel.addEventListener('close', () => panel.remove(), { once: true })
  document.body.append(panel)
  panel.showModal()
  return panel
}

export function confirmPanel(title, text, label) {
  return new Promise(resolve => {
    const panel = openPanel(title, h('div', null, h('p', null, text),
      h('div', { class: 'row' },
        h('button', { type: 'button', onclick: () => panel.close() }, 'Vazgeç'),
        h('button', { type: 'button', class: 'primary', onclick: () => panel.close('ok') }, label))))
    panel.addEventListener('close', () => resolve(panel.returnValue === 'ok'), { once: true })
  })
}

export function tabBar(tabs, current, onPick) {
  const bar = h('div', { class: 'tabs', role: 'tablist' })
  tabs.forEach(([id, label], i) => {
    bar.append(h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(current === id),
      class: current === id ? 'on' : '', tabindex: current === id ? 0 : -1,
      onkeydown: event => {
        const index = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: tabs.length - 1 }[event.key]
        if (index == null) return
        event.preventDefault()
        bar.children[(index + tabs.length) % tabs.length].focus()
      },
      onclick: async () => {
        if (current === id) return
        const host = bar.parentElement
        await onPick(id)
        if (host?.isConnected && document.activeElement === document.body) {
          host.querySelector('[role=tab][aria-selected=true]')?.focus({ preventScroll: true })
        }
      },
    }, label))
  })
  return bar
}
