import { STAT_LABEL, STATS, h, signed } from './dom.js'

const delta = (n) => (n === 0 ? null : h('span', { class: `delta ${n > 0 ? 'up' : 'down'}` }, ` ${n > 0 ? '▲' : '▼'}${Math.abs(n)}`))
const dmgText = (s) => [s.weapon, ...s.extra].join(' + ') + (s.dmgFlat ? ` ${signed(s.dmgFlat)}` : '')

/** Karşılaştırma satırları: yalnızca değişen değerler (yoksa "fark yok"). */
export function compareRows(cur, next) {
  const rows = []
  const add = (k, a, b, fmt = (x) => x) => { if (a !== b) rows.push(h('span', { class: 'k' }, k), h('span', { class: 'v' }, fmt(b)), delta(b - a) || h('span')) }
  add('Zırh Sınıfı', cur.ac, next.ac)
  add('Azami can', cur.hp, next.hp)
  add('İsabet', cur.hit, next.hit, signed)
  add('İnisiyatif', cur.init, next.init, signed)
  add('Kurtarma', cur.save, next.save, signed)
  add('Zırh delme', cur.pierce, next.pierce)
  for (const k of STATS) add(STAT_LABEL[k], cur.stats[k], next.stats[k])
  if (dmgText(cur) !== dmgText(next)) rows.push(h('span', { class: 'k' }, 'Hasar'), h('span', { class: 'v' }, dmgText(next)), h('span', { class: 'muted small' }, `önce ${dmgText(cur)}`))
  return rows.length ? h('div', { class: 'cmp-rows' }, rows) : h('div', { class: 'muted small' }, 'Savaş değerlerinde fark yok.')
}
