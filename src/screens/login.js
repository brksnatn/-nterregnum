// 1 · Giriş: forumla aynı Supabase Auth projesi, e-posta + şifre (yalnızca herkese açık anahtar).
import { supabase } from '../lib/supabase.js'
import { h, mount } from '../ui/dom.js'

const AUTH_ERRORS = {
  'Invalid login credentials': 'E-posta ya da şifre hatalı.',
  'Email not confirmed': 'E-postan henüz onaylanmamış. Forumdan gelen onay bağlantısını kullan.',
}

export function renderLogin(root, { notice } = {}) {
  const err = h('div', { class: 'alert hidden', role: 'alert' })
  const email = h('input', { type: 'email', name: 'email', autocomplete: 'username', required: true, placeholder: 'ornek@eposta.com' })
  const pass = h('input', { type: 'password', name: 'password', autocomplete: 'current-password', required: true })
  const btn = h('button', { class: 'primary', type: 'submit', style: { width: '100%' } }, 'Kuzgun Hanı\'na gir')

  const form = h(
    'form',
    {
      onsubmit: async (ev) => {
        ev.preventDefault()
        err.classList.add('hidden')
        btn.disabled = true
        btn.replaceChildren(h('span', { class: 'spinner' }), 'Giriş yapılıyor…')
        const { error } = await supabase.auth.signInWithPassword({ email: email.value.trim(), password: pass.value })
        if (error) {
          err.textContent = AUTH_ERRORS[error.message] || `Giriş yapılamadı: ${error.message}`
          err.classList.remove('hidden')
          btn.disabled = false
          btn.replaceChildren('Kuzgun Hanı\'na gir')
        }
        // Başarıda onAuthStateChange ekranı değiştirir.
      },
    },
    h('div', { class: 'field' }, h('label', { for: 'e' }, 'E-posta'), Object.assign(email, { id: 'e' })),
    h('div', { class: 'field' }, h('label', { for: 'p' }, 'Şifre'), Object.assign(pass, { id: 'p' })),
    err,
    btn,
  )

  mount(
    root,
    h(
      'div',
      { class: 'login-wrap' },
      h(
        'div',
        { class: 'frame login-card' },
        h('div', { class: 'brand' }, 'Interregnum'),
        h('div', { class: 'tag' }, 'Taht boş. Sis yükseliyor.'),
        notice && h('div', { class: 'notice' }, notice),
        form,
        h('p', { class: 'muted small center', style: { marginTop: '1rem' } },
          'Malikane Forum hesabınla girersin. Oyundan yeni hesap açılmaz.'),
      ),
    ),
  )
  email.focus()
}
