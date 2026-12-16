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
  const lines = [...baseLines(base), ...(item.affixes || []).map((a) => affixText(catalog, a))]
  return h('div', { class: `item-card rar-${item.rarity} ${className}` },
    itemIcon(catalog, item.base_id, 'item-ico lg'),
    h('div', { class: 'item-body' },
      h('div', { class: 'item-name' }, base.name, item.upgrade ? ` +${item.upgrade}` : ''),
      h('div', { class: 'item-sub' }, `${rarityName(catalog, item.rarity)} · ${SLOT_NAME[base.slot]}`),
      h('ul', { class: 'item-lines' }, lines.map((l, i) => h('li', { class: i >= baseLines(base).length ? 'aff' : '' }, l)))),
    footer)
}
