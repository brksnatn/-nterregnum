// 2 · Karakter oluşturma: isim, sınıf, puan satın alma (27 puan, 8–15) ve portre.
// Kurallar sunucuda (game.character_create) doğrulanır; buradaki bütçe yalnızca önizlemedir.
import { createCharacter, errorText, setPortrait } from '../lib/api.js'
import { h, mount, signed, STAT_NAME, STATS, statMod } from '../ui/dom.js'
import { PORTRAITS_PER_CLASS, portrait, portraitLabel, portraitPath } from '../ui/parts.js'
import { summarize } from '../ui/loadout.js'
import { artwork, statusPanel } from '../ui/shell.js'

const COST = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 7, 15: 9 }
const BUDGET = 27
const ARMOR = { hafif: 'hafif zırh', orta: 'orta zırh', agir: 'ağır zırh' }

export const portraitKey = (userId) => `ig_portrait_${userId}`

const spent = (st) => STATS.reduce((s, k) => s + COST[st[k]], 0)

// Önerilen dağılım: öncelik sırası [ana, bünye, ikincil, çeviklik, irade, güç, …] → 15,14,13,12,10,8 (= 27 puan).
function recommended(cls) {
  const order = [cls.primary_stat, 'con', cls.secondary_stat, 'dex', 'wis', 'str', 'int', 'cha']
  const seq = []
  for (const k of order) if (!seq.includes(k)) seq.push(k)
  const values = [15, 14, 13, 12, 10, 8]
  return Object.fromEntries(seq.slice(0, 6).map((k, i) => [k, values[i]]))
}

const balanced = () => ({ str: 13, dex: 13, con: 13, int: 12, wis: 12, cha: 12 })

export function renderCreate(root, { user, catalog, onDone }) {
  const classes = catalog.classes
  if (!classes.length) {
    return mount(root, statusPanel('Sınıf kataloğu şu anda boş.', {
      kind: 'empty', action: 'Tekrar dene', onAction: () => location.reload(),
    }))
  }
  const state = { classId: classes[0].id, stats: recommended(classes[0]), pn: 1 }
  const nameInput = h('input', { type: 'text', maxlength: 20, minlength: 3, placeholder: 'Örn. Aldric Vane', autocomplete: 'off', id: 'nm' })
  const err = h('div', { class: 'alert hidden', role: 'alert' })
  const preview = h('aside', { class: 'creation-preview frame' })
  const controls = h('fieldset', { class: 'creation-controls' })
  const sections = h('div')
  const nameplate = h('div', { class: 'hero-name' })
  const submit = h('button', { class: 'primary', type: 'button' }, 'Karakteri oluştur')
  const updateName = () => { nameplate.textContent = nameInput.value.trim() || 'İsimsiz' }
  nameInput.addEventListener('input', updateName)
  updateName()

  function statRow(k, bonus, left) {
    const v = state.stats[k]
    const fin = v + bonus
    const cost = COST[v + 1] - COST[v]
    const reason = v >= 15 ? 'Üst sınır' : cost > left ? 'Puan yetersiz' : ''
    const step = (delta, label, block) => h('button', {
      type: 'button', disabled: !!block, title: block || label,
      'aria-label': `${STAT_NAME[k]} ${label}${block ? ' · ' + block : ''}`,
      dataset: { key: k + delta },
      onclick: () => { state.stats[k] += delta; draw() },
    }, delta > 0 ? '+' : '−')
    return h('div', { class: 'attribute' },
      h('div', null, STAT_NAME[k], bonus > 0 && h('small', { class: 'bonus' }, ' +' + bonus),
        h('small', { class: 'cost' }, v === 8 && 'Alt sınır · ', reason || `+${cost} puan`)),
      h('div', { class: 'stepper' }, step(-1, 'azalt', v === 8 ? 'Alt sınır' : ''),
        h('span', { class: 'mono' }, fin, h('small', null, signed(statMod(fin)))),
        step(1, 'artır', reason)))
  }

  function draw() {
    const focusKey = document.activeElement?.dataset.key
    const c = catalog.classById[state.classId]
    const left = BUDGET - spent(state.stats)
    const bonus = { [c.primary_stat]: 2, [c.secondary_stat]: 1 }
    const stats = Object.fromEntries(STATS.map(k => [k, state.stats[k] + (bonus[k] || 0)]))
    const { hp, ac } = summarize(catalog, { class_id: c.id, level: 1, ...stats }, [])
    const path = portraitPath(c.id, state.pn)
    if (preview.dataset.path !== path) {
      preview.dataset.path = path
      mount(preview,
        h('div', { class: 'hero-art' }, portrait({ path, label: c.name, n: state.pn }),
          h('div', { class: 'hero-legend' }, nameplate, h('span', null, c.name, ' · Seviye 1'))),
        h('div', { class: 'hero-stats mono', 'aria-live': 'polite' }),
        h('div', { class: 'hero-lore' },
          h('p', null, c.role_text),
          h('strong', null, 'Pasif · ', c.passive_name),
          h('p', null, c.passive_text)))
    }
    mount(preview.querySelector('.hero-stats'), `HP ${hp}   ◆   AC ${ac}`, h('small', null, 'Ekipmansız önizleme'))

    const pick = (key, selected, onPick, ...children) => h('button', {
      type: 'button', 'aria-pressed': String(selected), dataset: { key },
      onclick: () => { if (!selected) { onPick(); draw() } },
    }, children)
    const preset = (label, make) => h('button', {
      type: 'button', class: 'ghost small', dataset: { key: label },
      onclick: () => { state.stats = make(); draw() },
    }, label)

    mount(sections,
      h('h2', null, 'Sınıfını seç'),
      h('div', { class: 'class-grid' }, classes.map(k =>
        pick(k.id, k.id === c.id, () => { state.classId = k.id; state.stats = recommended(k) },
          artwork(portraitPath(k.id, 1)),
          h('span', null, k.name, h('small', null, `d${k.hit_die} · ${ARMOR[k.armor_max]}`))))),
      h('h2', null, 'Portre'),
      h('div', { class: 'portrait-picks' }, Array.from({ length: PORTRAITS_PER_CLASS }, (_, i) => {
        const n = i + 1
        const src = portraitPath(c.id, n)
        return pick('portrait' + n, n === state.pn, () => { state.pn = n },
          artwork(src), h('span', null, portraitLabel(src)))
      })),
      h('div', { class: 'row between point-title' }, h('h2', null, 'Nitelikler'),
        h('span', { class: 'mono', 'aria-live': 'polite' }, `Kalan ${left} / ${BUDGET}`)),
      h('p', { class: 'muted small' }, 'Temel değerler 8–15 arası. Sınıf bonusları toplama dahil.'),
      h('div', { class: 'row' }, preset('Önerilen dağılım', () => recommended(c)), preset('Dengeli dağılım', balanced)),
      h('div', { class: 'attribute-grid' }, STATS.map(k => statRow(k, bonus[k] || 0, left))),
      h('p', { class: 'small muted mobile-preview' }, `Ekipmansız · HP ${hp} · AC ${ac}`))
    if (focusKey) {
      const target = [...sections.querySelectorAll('button')].find(b => b.dataset.key === focusKey)
      const next = target?.disabled ? target.parentElement.querySelector('button:enabled') : target
      next?.focus({ preventScroll: true })
    }
  }

  submit.addEventListener('click', async () => {
    err.classList.add('hidden')
    const name = nameInput.value.trim().replace(/\s+/g, ' ')
    if (name.length < 3) {
      err.textContent = 'İsim en az 3 karakter olmalı.'
      err.classList.remove('hidden')
      nameInput.focus()
      return
    }
    controls.disabled = true
    submit.disabled = true
    submit.replaceChildren(h('span', { class: 'spinner' }), 'Oluşturuluyor…')
    try {
      await createCharacter(name, state.classId, state.stats)
      const path = portraitPath(state.classId, state.pn)
      localStorage.setItem(portraitKey(user.id), path)
      // Sunucu, dosya game-assets kovasında yoksa portreyi kabul etmez; seçim yerelde saklanır, Han açılınca yeniden denenir.
      try { await setPortrait(path) } catch { /* bkz. hub.js: portre eşitleme */ }
      onDone()
    } catch (e) {
      err.textContent = errorText(e)
      err.classList.remove('hidden')
      controls.disabled = false
      submit.disabled = false
      submit.replaceChildren('Karakteri oluştur')
    }
  })

  draw()
  controls.append(h('label', { for: 'nm' }, 'Karakter adı · 3–20 karakter'), nameInput, sections)
  mount(root, h('div', { class: 'page creation' },
    h('header', { class: 'row between' }, h('h1', null, 'Karakter Oluşturma'),
      h('button', { class: 'ghost small', onclick: () => document.dispatchEvent(new CustomEvent('ig:logout')) }, 'Çıkış')),
    h('div', { class: 'creation-layout' }, preview,
      h('div', { class: 'frame' }, controls, err,
        h('div', { class: 'row between' }, h('span', { class: 'muted small' }, 'Her hesap için tek karakter.'), submit)))))
}
