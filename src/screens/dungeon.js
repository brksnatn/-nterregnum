// Katedral Mahzeni & Sınır Kapısı: Solo Zindan Katları, Kelle Ödülü Panosu, Dünya Boss'u.
// Katlar, ilanlar, boss canı ve ödül önizlemeleri sunucudan gelir (dungeon_overview / bounty_board / boss_overview);
// savaşlar Edge Function "battle" ile (kind: zindan | kelle | boss) sunucuda çözülür.
import { buildingHeader, tabBar, statusPanel, artwork } from '../ui/shell.js'
import { battle, bossOverview, bountyBoard, dungeonOverview, errorText } from '../lib/api.js'
import { h, mount, nf, setScene, signed, STAT_LABEL } from '../ui/dom.js'
import { rarityName } from '../ui/items.js'

export const TABS = [
  ['solo', 'Solo Zindan Katları'],
  ['kelle', 'Kelle Ödülü Panosu'],
  ['boss', 'Dünya Boss\'u'],
]

const DMG = { ates: 'Ateş', kutsal: 'Kutsal', lanet: 'Lanet', zehir: 'Zehir', fiziksel: 'Fiziksel', kanama: 'Kanama', sersem: 'Sersemlik', soguk: 'Soğuk', yildirim: 'Yıldırım' }
const dmgName = (k) => DMG[k] || k

/** Geri sayım: gün/saat/dakika/saniye. Eleman DOM'dan kalkınca zamanlayıcı durur. */
export function until(iso, done = 'şimdi') {
  const span = h('span', { class: 'mono' })
  const paint = () => {
    let s = Math.round((new Date(iso).getTime() - Date.now()) / 1000)
    if (s <= 0) { span.textContent = done; return }
    const d = Math.floor(s / 86400); s -= d * 86400
    const hh = Math.floor(s / 3600); s -= hh * 3600
    const m = Math.floor(s / 60)
    span.textContent = d > 0 ? `${d}g ${hh}s ${m}dk` : hh > 0 ? `${hh}s ${m}dk` : `${m}dk ${String(s - m * 60).padStart(2, '0')}sn`
  }
  paint()
  const timer = setInterval(() => (span.isConnected ? paint() : clearInterval(timer)), 1000)
  return span
}

const goldText = (g) => (Array.isArray(g) ? `${nf.format(g[0])}–${nf.format(g[1])}` : g != null ? nf.format(g) : null)

/** Düşman kartı rozetleri: AC, can, zayıflık/direnç/bağışıklık ve kurtarma zarı modları (D&D ipuçları). */
function enemyChips(e) {
  const chips = [
    h('span', { class: 'chip' }, `Sv. ${e.level}`),
    h('span', { class: 'chip', title: 'Zırh Sınıfı: isabet için atılacak zar bu değeri geçmeli' }, `AC ${e.ac}`),
    h('span', { class: 'chip' }, `${nf.format(e.hp)} can`),
  ]
  for (const k of e.weak || []) chips.push(h('span', { class: 'chip good', title: 'Zayıflık: bu türde hasar artar' }, `Zayıf: ${dmgName(k)}`))
  for (const k of e.resist || []) chips.push(h('span', { class: 'chip bad', title: 'Direnç: bu türde hasar azalır' }, `Dirençli: ${dmgName(k)}`))
  for (const k of e.immune || []) chips.push(h('span', { class: 'chip bad', title: 'Bağışıklık' }, `Bağışık: ${dmgName(k)}`))
  for (const [k, v] of Object.entries(e.save || {})) {
    chips.push(h('span', { class: `chip ${v < 0 ? 'good' : 'bad'}`, title: 'Kurtarma zarı değiştiricisi: düşükse etkiler daha kolay tutar' }, `${STAT_LABEL[k] || k} kurtarma ${signed(v)}`))
  }
  return chips
}

function dropLine(catalog, d, extra = '') {
  if (!d) return extra ? h('span', { class: 'muted small' }, extra) : null
  const ORDER = ['siradan', 'islenmis', 'nadir', 'kadim', 'yadigar']
  const parts = Object.entries(d.rarity || {}).sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0])).map(([r, p]) => `${rarityName(catalog, r)} %${p}`)
  return h('div', { class: 'muted small' }, `Eşya düşme şansı (çekiliş başına) %${d.item_pct}${d.rolls > 1 ? ` × ${d.rolls} çekiliş` : ''}${parts.length ? ` · ${parts.join(' · ')}` : ''}. Eşyalar kuşanınca karaktere bağlanır.`)
}

// `embedded`: yalnızca tek sekmenin paneli çizilir (Kuzgun Hanı'ndaki Kelle Ödülü Panosu gibi), başlık/sekme/sahne yok.
export async function renderDungeon(root, { state, character, catalog, tab = 'solo', onBattle, onResume, onMap, embedded = false }) {
  if (!embedded) setScene('battle')
  let current = tab
  let data = {}
  let busy = false
  let err = null
  const res = state?.resources || {}
  let energy = res.energy
  const open = state?.open_battle

  const body = h('div')
  const msg = () => (err ? h('div', { class: 'alert', role: 'alert' }, err) : null)

  async function load(which) {
    const fn = { solo: dungeonOverview, kelle: bountyBoard, boss: bossOverview }[which]
    data[which] = await fn()
  }

  async function start(kind, ref, mode, title) {
    if (busy) return
    busy = true
    err = null
    draw()
    try {
      onBattle(await battle({ action: 'start', kind, ref, mode }), title)
    } catch (e) {
      err = errorText(e)
      busy = false
      draw()
    }
  }

  const fightButtons = (kind, ref, title, blockReason) => h('div', { class: 'row' },
    h('button', { class: 'primary', disabled: busy || !!blockReason, title: blockReason, onclick: () => start(kind, ref, 'canli', title) }, 'Canlı Savaş'),
    h('button', { disabled: busy || !!blockReason, title: blockReason, onclick: () => start(kind, ref, 'gambit', title) }, 'Gambit ile Hızlı Çöz'),
    blockReason && h('span', { class: 'muted small' }, blockReason))

  const openBlock = () => (open ? 'Önce açık savaşını bitir.' : '')

  // --- Solo Zindan -------------------------------------------------------------------------------------
  function soloTab() {
    const d = data.solo
    if (!d.floors.length) return statusPanel('Henüz keşfe açık kat yok.', { kind: 'empty' })
    const next = d.floors.find((f) => !f.cleared) || d.floors[d.floors.length - 1]
    return h('div', { class: 'stack' },
      h('p', { class: 'muted serif' }, 'Mahzenin her katı bir öncekinden sert: düşmanların canı, zırhı ve isabeti kat kat artar. Girişte bir Zindan Bileti harcarsın; bilet saatte bir yenilenir. Bir katı ilk kez geçince bir sonraki açılır.'),
      h('div', { class: 'frame floor-now' },
        h('div', { class: 'row between' },
          h('div', null,
            h('div', { class: 'muted small' }, 'En yüksek kat'),
            h('div', { class: 'big' }, d.highest_floor > 0 ? `${d.highest_floor}. Kat` : 'Henüz inmedin')),
          h('div', null,
            h('div', { class: 'muted small' }, 'Sıradaki kat'),
            h('div', { class: 'big' }, d.highest_floor >= d.floors.length ? 'Zirve' : `${next.floor}. ${next.name}`)),
          h('div', null,
            h('div', { class: 'muted small' }, 'Zindan Bileti'),
            h('div', { class: 'big' }, `${d.tickets} / ${d.ticket_max}`),
            d.next_ticket_at && h('div', { class: 'muted small' }, 'Sonraki bilet: ', until(d.next_ticket_at)))),
        h('div', { class: `bar en`, role: 'progressbar', 'aria-label': 'Zindan bileti', 'aria-valuenow': d.tickets, 'aria-valuemax': d.ticket_max }, h('i', { style: { width: `${(d.tickets / d.ticket_max) * 100}%` } }))),
      h('nav', { class: 'floor-road', 'aria-label': 'Katlara git' }, d.floors.map(f =>
        h('button', { class: f.cleared ? 'passed' : f === next ? 'active' : '',
          onclick: () => body.querySelector('#floor-' + f.floor)?.focus(),
          'aria-label': f.name + (f.cleared ? ' geçildi' : f.locked ? ' kilitli' : ' açık') },
          f.floor, f.cleared ? ' ✓' : f.locked ? ' ×' : ' ◆'))),
      d.floors.map((f) => {
        const reason = openBlock() || (f.locked ? (f.lock_reason === 'seviye' ? `Seviye ${f.min_level} gerekir.` : 'Önce önceki katı geç.') : d.tickets < 1 ? 'Zindan Biletin kalmadı.' : '')
        const rw = f.reward
        return h('div', { id: `floor-${f.floor}`, tabindex: -1, class: `contract floor${f.locked ? ' locked' : ''}${f.cleared ? ' cleared' : ''}` },
          h('div', { class: 'row between' },
            h('h3', null, `${f.floor}. Kat · ${f.name}`),
            h('div', { class: 'chips' },
              f.cleared && h('span', { class: 'chip good' }, 'Geçildi'),
              h('span', { class: `chip${f.locked && f.lock_reason === 'seviye' ? ' bad' : ''}` }, `Sv. ${f.min_level}+`),
              h('span', { class: 'chip brass' }, '1 Zindan Bileti'),
              (f.scale.hp_pct > 100 || f.scale.ac_bonus > 0 || f.scale.hit_bonus > 0) && h('span', { class: 'chip bad', title: 'Kata göre ölçeklenen düşman gücü' }, `Can %${f.scale.hp_pct}${f.scale.ac_bonus ? ` · AC +${f.scale.ac_bonus}` : ''}${f.scale.hit_bonus ? ` · İsabet +${f.scale.hit_bonus}` : ''}`))),
          f.enemies.map((e, i) => h('div', { class: 'foe-row' },
            h('div', { class: 'foe-name' }, `${f.enemies.length > 1 ? `Dalga ${i + 1}: ` : ''}${e.name}`, h('span', { class: 'muted small' }, ` · ${e.title}`)),
            h('div', { class: 'chips' }, enemyChips(e)))),
          h('div', { class: 'reward-box' },
            h('div', { class: 'chips' },
              h('span', { class: 'chip brass' }, `${nf.format(rw.xp)} XP`),
              goldText(rw.gold) && h('span', { class: 'chip brass' }, `${goldText(rw.gold)} altın`)),
            dropLine(catalog, rw.drops)),
          fightButtons('zindan', String(f.floor), `${f.floor}. Kat · ${f.name}`, reason))
      }))
  }

  // --- Kelle Ödülü Panosu --------------------------------------------------------------------------------
  function kelleTab() {
    const list = data.kelle.bounties
    const group = (kind, title, empty) => {
      const rows = list.filter((b) => b.kind === kind)
      return h('section', null, h('h3', null, title), rows.length ? rows.map(bountyCard) : h('p', { class: 'muted' }, empty))
    }
    return h('div', { class: 'stack' },
      h('p', { class: 'muted serif' }, 'Panoya çivilenen kellelerin her biri adı sanı belli bir elit hedeftir. Her kelleyi bir kez alabilirsin; enerji harcanır. Aşağıdaki ipuçlarını oku: doğru zayıflığı seçen savaşı yarı yolda kazanır.'),
      group('gunluk', 'Günlük Kelleler', 'Bugünün ilanları henüz asılmadı.'),
      group('haftalik', 'Haftalık Kelle', 'Bu haftanın ilanı henüz asılmadı.'))
  }

  function bountyCard(b) {
    const noEnergy = energy != null && energy < b.energy
    const reason = openBlock() || (b.claimed ? 'Bu kelleyi zaten aldın.' : noEnergy ? 'Enerjin yetmiyor.' : '')
    return h('div', { class: `contract bounty${b.claimed ? ' cleared' : ''}` },
      h('div', { class: 'row between' },
        h('h3', null, b.title),
        h('div', { class: 'chips' },
          b.claimed && h('span', { class: 'chip good' }, 'Kelle alındı'),
          h('span', { class: 'chip brass' }, `Enerji ${b.energy}`),
          h('span', { class: 'chip' }, 'Süre: ', until(b.ends_at, 'doldu')))),
      h('div', { class: 'foe-name' }, b.enemy.name, h('span', { class: 'muted small' }, ` · ${b.enemy.title}`)),
      h('div', { class: 'chips' }, enemyChips(b.enemy)),
      h('div', { class: 'hint serif' }, h('strong', null, 'İpucu: '), b.hint),
      h('div', { class: 'reward-box' },
        h('div', { class: 'chips' },
          h('span', { class: 'chip brass' }, `${nf.format(b.reward.xp)} XP`),
          goldText(b.reward.gold) && h('span', { class: 'chip brass' }, `${goldText(b.reward.gold)} altın`)),
        dropLine(catalog, b.reward.drops)),
      fightButtons('kelle', b.id, b.title, reason))
  }

  // --- Dünya Boss'u --------------------------------------------------------------------------------------
  function bossTab() {
    const d = data.boss
    const b = d.boss
    if (!b) return statusPanel('Ufukta henüz bir tehdit görünmüyor.', { kind: 'empty', action: 'Sınırı gözetle', onAction: () => select('boss') })
    const pct = b.max_hp > 0 ? Math.max(0, (b.hp / b.max_hp) * 100) : 0
    const noEnergy = energy != null && energy < d.energy_cost
    const reason = openBlock() || (!b.open ? 'Boss şu an saldırıya açık değil.' : noEnergy ? 'Enerjin yetmiyor.' : '')
    const banner = b.status === 'dusuruldu'
      ? h('div', { class: 'notice' }, `${b.name} düştü! Son vuruş: ${b.last_hit || '—'}. Ödüller hasar payına göre dağıtıldı; Şehir Tellalı zaferi forumda ilan etti. Yeni bir tehdit kısa süre sonra Sınır Kapısı'na dayanacak.`)
      : b.status === 'kacti'
        ? h('div', { class: 'alert' }, `${b.name} sınırı aştı ve kaçtı. Yalnızca katılım ödülleri dağıtıldı.`)
        : null
    const rw = b.rewards || {}
    const tier = (key, label) => rw[key] && h('li', null, h('strong', null, label), ': ', [rw[key].xp && `${nf.format(rw[key].xp)} XP`, goldText(rw[key].gold) && `${goldText(rw[key].gold)} altın`, rw[key].loot_table && 'ganimet'].filter(Boolean).join(' · '))
    return h('div', { class: 'stack' },
      h('details', { class: 'rules' }, h('summary', null, 'Ortak hasar ve ganimet paylaşımı'),
        h('p', { class: 'muted serif' }, 'Sınır Kapısı\'nı kuşatan dev, bütün şehrin ortak düşmanı: canı herkesin vuruşlarıyla birlikte erir. Her saldırıda verdiğin hasar kaydedilir; boss düştüğünde ödüller hasar payına göre dağıtılır.')),
      banner,
      h('div', { class: 'frame boss-now' },
        h('div', { class: 'row between' },
          h('div', { class: 'row' }, h('span', { class: 'crest' }, b.name.slice(0,1),
            b.enemy?.portrait_path && artwork(b.enemy.portrait_path)), h('h2', null, b.name)),
          h('div', { class: 'chips' },
            b.open && h('span', { class: 'chip bad' }, 'Kalan süre: ', until(b.ends_at, 'doldu')),
            h('span', { class: 'chip' }, `${nf.format(b.participants)} savaşçı`))),
        h('div', { class: 'chips' }, enemyChips({ ...b.enemy, hp: b.max_hp })),
        h('div', { class: `bar hp${pct <= 25 ? ' low' : ''} boss-bar`, role: 'progressbar', 'aria-label': b.name + ' ortak canı', 'aria-valuenow': b.hp, 'aria-valuemax': b.max_hp }, h('i', { style: { width: `${pct}%` } })),
        h('div', { class: 'row between small' }, h('span', null, `${nf.format(b.hp)} / ${nf.format(b.max_hp)} can`), h('span', null, `%${pct.toFixed(1)}`)),
        h('div', { class: 'row' },
          h('span', { class: 'chip brass' }, `Saldırı: ${d.energy_cost} enerji`),
          d.mine ? h('span', { class: 'chip good' }, `Hasarın ${nf.format(d.mine.damage)} · ${d.mine.hits} saldırı · ${d.mine.rank}. sıra`) : h('span', { class: 'chip' }, 'Henüz vurmadın')),
        fightButtons('boss', b.id, b.name, reason)),
      h('div', { class: 'two-col' },
        h('div', { class: 'frame' },
          h('h3', null, 'Hasar Sıralaması'),
          d.leaderboard.length
            ? h('table', { class: 'lb' },
              h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Savaşçı'), h('th', { class: 'num' }, 'Hasar'), h('th', { class: 'num' }, 'Saldırı'))),
              h('tbody', null, d.leaderboard.map((r) => h('tr', { class: r.char_id === character.id ? 'me' : '' },
                h('td', null, r.rank), h('td', null, r.name, h('span', { class: 'muted small' }, ` · ${catalog.classById[r.class]?.name || ''}`)), h('td', { class: 'num' }, nf.format(r.damage)), h('td', { class: 'num' }, r.hits)))))
            : h('p', { class: 'muted' }, 'İlk vuruşu sen indir.')),
        h('div', { class: 'frame' },
          h('h3', null, 'Ödüller'),
          h('ul', { class: 'plain' },
            tier('ilk5', 'İlk %5'), tier('ilk25', 'İlk %25'), tier('katilim', 'Katılım'), tier('son_vurus', 'Son vuruş')),
          h('p', { class: 'muted small' }, 'Boss düşmeden süre dolarsa yalnızca katılım ödülü verilir.'))))
  }

  function draw() {
    const tabs = tabBar(TABS, current, select)
    const panel = err && !data[current] ? h('button', { onclick: () => select(current) }, 'Tekrar dene') : data[current] ? { solo: soloTab, kelle: kelleTab, boss: bossTab }[current]() : h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Kapılar açılıyor…'))
    if (embedded) return mount(body, msg(), panel)
    mount(body,
      buildingHeader({ solo: 'Katedral Mahzeni', boss: 'Sınır Kapısı', kelle: 'Kelle Ödülü Panosu' }[current], onMap,
        current === 'solo' ? `Zindan bileti ${data.solo?.tickets ?? res.dungeon_tickets ?? '—'}` : `Enerji ${energy ?? '—'}`),
      open && h('div', { class: 'frame', style: { borderColor: 'var(--ember)' } },
        h('h2', null, 'Yarım kalmış bir savaşın var'),
        h('p', { class: 'muted' }, 'Açık savaşı bitirmeden yeni savaşa giremezsin.'),
        h('button', { class: 'primary', onclick: async (ev) => { ev.currentTarget.disabled = true; try { await onResume() } catch (e) { err = errorText(e); draw() } } }, 'Savaşa dön')),
      msg(),
      h('div', { class: 'frame' }, tabs, panel))
  }

  async function select(id) {
    current = id
    err = null
    draw()
    try { await load(id) } catch (e) { err = errorText(e) }
    draw()
  }

  mount(root, embedded ? body : h('div', { class: 'page wide venue dungeon-hall' }, body))
  await select(current)
}
