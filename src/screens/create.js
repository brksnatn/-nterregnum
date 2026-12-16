// 2 · Karakter oluşturma: isim, sınıf, puan satın alma (27 puan, 8–15) ve portre.
// Kurallar sunucuda (game.character_create) doğrulanır; buradaki bütçe yalnızca önizlemedir.
import { createCharacter, errorText, setPortrait } from '../lib/api.js'
import { h, mount, nf, signed, STAT_LABEL, STAT_NAME, STATS, statMod } from '../ui/dom.js'
import { PORTRAITS_PER_CLASS, portrait, portraitLabel, portraitPath } from '../ui/parts.js'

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
  const state = { classId: classes[0].id, stats: recommended(classes[0]), pn: 1 }
  const nameInput = h('input', { type: 'text', maxlength: 20, minlength: 3, placeholder: 'Örn. Aldric Vane', autocomplete: 'off', id: 'nm' })
  const err = h('div', { class: 'alert hidden', role: 'alert' })
  const sections = h('div', { class: 'stack' })
  const submit = h('button', { class: 'primary', type: 'button' }, 'Karakteri oluştur')

  const cls = () => catalog.classById[state.classId]

  function pickClass(id) {
    state.classId = id
    state.stats = recommended(catalog.classById[id])
    draw()
  }

  function draw() {
    const c = cls()
    const used = spent(state.stats)
    const left = BUDGET - used
    const bonus = { [c.primary_stat]: 2, [c.secondary_stat]: 1 }
    submit.disabled = left < 0

    const classSection = h(
      'div',
      { class: 'frame' },
      h('h2', null, 'Sınıfını seç'),
      h(
        'div',
        { class: 'classes' },
        classes.map((k) =>
          h(
            'button',
            { type: 'button', class: `class-card${k.id === state.classId ? ' on' : ''}`, onclick: () => pickClass(k.id), 'aria-pressed': String(k.id === state.classId) },
            h('div', { class: 'name' }, k.name),
            h('div', { class: 'meta' }, `${STAT_NAME[k.primary_stat]} + ${STAT_NAME[k.secondary_stat]} · d${k.hit_die} · ${ARMOR[k.armor_max]}`),
          ),
        ),
      ),
      h('hr', { class: 'rule' }),
      h('p', { class: 'serif' }, c.role_text),
      h('div', { class: 'notice' }, h('strong', { class: 'serif' }, `${c.passive_name}: `), c.passive_text),
    )

    const statSection = h(
      'div',
      { class: 'frame' },
      h('div', { class: 'row between' }, h('h2', { style: { margin: 0 } }, 'Statlar'),
        h('span', { class: `budget${left < 0 ? ' over' : ''}` }, `Kalan puan: ${left} / ${BUDGET}`)),
      h('p', { class: 'muted small' }, `Her stat 8–15 arası. ${STAT_NAME[c.primary_stat]} +2 ve ${STAT_NAME[c.secondary_stat]} +1 sınıf bonusu sonradan eklenir.`),
      h('div', { class: 'row', style: { marginBottom: '.75rem' } },
        h('button', { type: 'button', class: 'small ghost', onclick: () => { state.stats = recommended(c); draw() } }, 'Önerilen dağılım'),
        h('button', { type: 'button', class: 'small ghost', onclick: () => { state.stats = balanced(); draw() } }, 'Dengeli dağılım'),
      ),
      h(
        'div',
        { class: 'stat-table' },
        STATS.map((k) => {
          const v = state.stats[k]
          const fin = v + (bonus[k] || 0)
          const next = v < 15 ? COST[v + 1] - COST[v] : null
          return h(
            'div',
            { class: 'stat-row' },
            h('span', { class: 'lbl', title: STAT_NAME[k] }, STAT_LABEL[k]),
            h('span', { class: 'muted small' }, STAT_NAME[k]),
            h(
              'span',
              { class: 'row', style: { gap: '.5rem', flexWrap: 'nowrap' } },
              h('span', { class: 'val' }, fin, h('span', { class: 'mod' }, signed(statMod(fin))), bonus[k] ? h('span', { class: 'bonus' }, `(+${bonus[k]})`) : null),
              h('span', { class: 'step' },
                h('button', { type: 'button', class: 'small', disabled: v <= 8, 'aria-label': `${STAT_LABEL[k]} azalt`, onclick: () => { state.stats[k]--; draw() } }, '−'),
                h('button', { type: 'button', class: 'small', disabled: v >= 15 || (next !== null && next > left), 'aria-label': `${STAT_LABEL[k]} artır`, onclick: () => { state.stats[k]++; draw() } }, '+'),
              ),
            ),
          )
        }),
      ),
    )

    const gallery = h(
      'div',
      { class: 'frame' },
      h('h2', null, 'Portre'),
      h('p', { class: 'muted small' }, 'Yağlı boya portre galerisi. Seçtiğin portre karakter kaydına yazılır.'),
      h(
        'div',
        { class: 'gallery' },
        Array.from({ length: PORTRAITS_PER_CLASS }, (_, i) => i + 1).map((n) =>
          h(
            'button',
            { type: 'button', class: `pick${n === state.pn ? ' on' : ''}`, onclick: () => { state.pn = n; draw() }, 'aria-pressed': String(n === state.pn), 'aria-label': `Portre: ${portraitLabel(portraitPath(state.classId, n))}` },
            portrait({ path: portraitPath(state.classId, n), label: c.name, n }),
            h('div', { class: 'pick-label small' }, portraitLabel(portraitPath(state.classId, n))),
          ),
        ),
      ),
    )

    mount(sections, classSection, statSection, gallery)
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
      submit.disabled = false
      submit.replaceChildren('Karakteri oluştur')
    }
  })

  draw()
  mount(
    root,
    h(
      'div',
      { class: 'page', style: { maxWidth: '860px' } },
      h('div', { class: 'topbar' }, h('div', { class: 'brand' }, 'Interregnum', h('small', null, 'Karakter oluşturma')),
        h('button', { class: 'ghost small', onclick: () => document.dispatchEvent(new CustomEvent('ig:logout')) }, 'Çıkış')),
      h('div', { class: 'stack' },
        h('div', { class: 'frame' }, h('h2', null, 'Adın'), h('div', { class: 'field', style: { marginBottom: 0 } }, h('label', { for: 'nm' }, 'Karakter adı (3–20 harf)'), nameInput)),
        sections,
        err,
        h('div', { class: 'row' }, submit, h('span', { class: 'muted small' }, `Bu hesapla yalnızca bir karakter açılır. (${nf.format(BUDGET)} puan bütçesi sunucuda da denetlenir.)`)),
      ),
    ),
  )
  nameInput.focus()
}
