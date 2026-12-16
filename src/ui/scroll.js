// "Yakında Açılıyor" parşömen penceresi (erişilebilir iletişim kutusu: Esc ve dış tıklama kapatır).
import { h } from './dom.js'

export function showScroll({ title, text, image, returnFocus }) {
  const prev = returnFocus || document.activeElement
  const close = () => {
    overlay.remove()
    document.removeEventListener('keydown', onKey)
    prev?.focus?.()
  }
  const onKey = (e) => {
    if (e.key === 'Escape') close()
    else if (e.key === 'Tab') { e.preventDefault(); okBtn.focus() } // tek odaklanabilir öğe
  }
  const okBtn = h('button', { type: 'button', class: 'primary', onclick: close }, 'Tamam')
  const overlay = h(
    'div',
    { class: 'scroll-overlay', onclick: (e) => e.target === overlay && close() },
    h('div', { class: 'scroll', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scroll-title', 'aria-describedby': 'scroll-text' },
      image && h('div', { class: 'scroll-img', style: { backgroundImage: `url("${image}")` } }),
      h('div', { class: 'scroll-seal' }, 'Yakında Açılıyor'),
      h('h2', { id: 'scroll-title' }, title),
      h('p', { id: 'scroll-text' }, text),
      h('div', { class: 'row', style: { justifyContent: 'center' } }, okBtn)),
  )
  document.body.append(overlay)
  document.addEventListener('keydown', onKey)
  okBtn.focus()
  return close
}
