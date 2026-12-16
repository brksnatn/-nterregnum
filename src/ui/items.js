// Eşya gösterimi: slot adları, nadirlik çerçevesi, simge, stat/zar satırları.
import { assetUrl } from '../lib/supabase.js'
import { STAT_LABEL, h } from './dom.js'

// 10 ekipman slotu (sunucudaki game.equip_slot sırası).
export const SLOTS = [
  ['ana_silah', 'Ana Silah'], ['yan_el', 'Yan El'], ['baslik', 'Başlık'], ['govde', 'Gövde'], ['eldiven', 'Eldiven'],
  ['cizme', 'Çizme'], ['pelerin', 'Pelerin'], ['yuzuk', 'Yüzük'], ['tilsim', 'Cep Saati'], ['iksir_kemeri', 'İksir Kemeri'],
]
export const SLOT_NAME = Object.fromEntries(SLOTS)
export const WEIGHT_NAME = { hafif: 'Hafif zırh', orta: 'Orta zırh', agir: 'Ağır zırh' }
export const WEIGHT_RANK = { hafif: 1, orta: 2, agir: 3 }

// Slotun ana zanaat materyali (sunucudaki game._item_main_mat ile aynı).
export const mainMat = (slot) => (['ana_silah', 'yan_el', 'govde', 'baslik'].includes(slot) ? 'demir_parcasi'
  : ['eldiven', 'cizme', 'pelerin', 'iksir_kemeri'].includes(slot) ? 'deri_parcasi' : 'pirinc_disli')

// Yükseltme seviyesinin savaş bonusu (sunucudaki game._upgrade_affixes ile birebir aynı kural).
export function upgradeAffixes(slot, isShield, u) {
  if (!u || u <= 0) return []
  const one = (id, v) => [{ id, v }]
  if (slot === 'ana_silah' || (slot === 'yan_el' && !isShield)) return one('hit_p', Math.floor((u + 1) / 2))
  if (slot === 'govde' || (slot === 'yan_el' && isShield)) return one('ac_p', Math.floor((u + 2) / 3))
  if (slot === 'baslik' || slot === 'cizme') return one('init_p', Math.floor((u + 1) / 2))
  if (slot === 'eldiven') return one('pierce_p', Math.floor((u + 2) / 3))
  if (slot === 'pelerin') return one('save_p', Math.floor((u + 1) / 2))
  if (slot === 'yuzuk') return one('skill_p', Math.floor((u + 1) / 2))
  return one('potion_pct', 5 * u)
}
const UP_LABEL = { hit_p: 'İsabet', ac_p: 'Zırh Sınıfı', init_p: 'İnisiyatif', pierce_p: 'Zırh delme', save_p: 'Kurtarma zarı', skill_p: 'Yetenek zarı', potion_pct: 'İksir etkisi %' }
export const upgradeText = (a) => `+${a.v} ${UP_LABEL[a.id] || a.id}`

export const rarityName = (catalog, r) => catalog.rarityById[r]?.name || r

export function affixText(catalog, a) {
  const d = catalog.affixById[a.id]
  return d ? d.name.replace('{v}', a.v) : `${a.id} ${a.v}`
}

/** Tabandan gelen sabit özellikler: hasar zarı, zırh, kalkan, gereksinim. */
export function baseLines(base) {
  const out = []
  if (base.damage_dice) out.push(`Hasar ${base.damage_dice} · ${STAT_LABEL[base.damage_stat]}${base.two_handed ? ' · Çift elli' : ''}`)
  if (base.armor_weight) out.push(`Zırh +${base.base_ac} · ${WEIGHT_NAME[base.armor_weight]}`)
  else if (base.is_shield) out.push(`Kalkan · AC +${base.base_ac}`)
  else if (!base.damage_dice && base.base_ac > 0) out.push(`Zırh +${base.base_ac}`)
  const req = []
  if (base.min_level > 1) req.push(`Seviye ${base.min_level}`)
  if (base.req_stat) req.push(`${STAT_LABEL[base.req_stat]} ${base.req_value}`)
  if (req.length) out.push(`Gerek: ${req.join(' · ')}`)
  return out
}

export function itemIcon(catalog, baseId, className = 'item-ico') {
  const path = catalog.baseById[baseId]?.icon_path
  const box = h('span', { class: `${className} ph-ico`, 'aria-hidden': 'true' })
  if (path) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async' })
    img.addEventListener('error', () => img.remove())
    img.src = assetUrl(path)
    box.append(img)
  }
  return box
}

/** Nadirlik çerçeveli eşya kartı. `item`: { base_id, rarity, affixes, upgrade? }. */
export function itemCard(catalog, item, { footer, className = '' } = {}) {
  const base = catalog.baseById[item.base_id]
  const upl = upgradeAffixes(base.slot, base.is_shield, item.upgrade).map((a) => `Yükseltme: ${upgradeText(a)}`)
  const sock = item.socket_id ? [`Soket: ${catalog.stackById[item.socket_id]?.name || item.socket_id}`] : []
  const lines = [...baseLines(base), ...(item.affixes || []).map((a) => affixText(catalog, a)), ...upl, ...sock]
  return h('div', { class: `item-card rar-${item.rarity} ${className}` },
    itemIcon(catalog, item.base_id, 'item-ico lg'),
    h('div', { class: 'item-body' },
      h('div', { class: 'item-name' }, base.name, item.upgrade ? ` +${item.upgrade}` : ''),
      h('div', { class: 'item-sub' }, `${rarityName(catalog, item.rarity)} · ${SLOT_NAME[base.slot]}`),
      h('ul', { class: 'item-lines' }, lines.map((l, i) => h('li', { class: i >= baseLines(base).length ? 'aff' : '' }, l)))),
    footer)
}

// Yığın (iksir / rün) simgesi: elimizdeki WebP şişelerden en yakını; yoksa boş kutu.
const STACK_ICON = { iksir_panzehir: 'items/potions/antidote_vial_01.webp' }
export function stackIcon(catalog, defId, className = 'item-ico') {
  const def = catalog.stackById[defId]
  const path = STACK_ICON[defId] || (def?.kind === 'iksir' ? 'items/potions/elixir_vial_01.webp' : null)
  const box = h('span', { class: `${className} ph-ico`, 'aria-hidden': 'true' })
  if (path) {
    const img = h('img', { alt: '', loading: 'lazy', decoding: 'async' })
    img.addEventListener('error', () => img.remove())
    img.src = assetUrl(path)
    box.append(img)
  }
  return box
}
