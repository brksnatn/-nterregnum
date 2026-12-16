// Kuşanım önizlemesi: savaş motorunun kendi kurulum kodu (fighterFromCharacter) istemcide de çalışır,
// böylece gösterilen AC / can / hasar zarı savaştakiyle aynı formülden gelir. Önizlemedir; gerçeği sunucudadır.
import { fighterFromCharacter } from '../../supabase/functions/_shared/engine/fighter.ts'
import { statMod } from '../../supabase/functions/_shared/engine/rules.ts'
import { WEIGHT_RANK, upgradeAffixes } from './items.js'

const snapItem = (catalog, it) => {
  const b = catalog.baseById[it.base_id]
  return {
    id: it.id, slot: it.slot, rarity: it.rarity, upgrade: it.upgrade, affixes: [...(it.affixes || []), ...upgradeAffixes(it.slot, b.is_shield, it.upgrade)],
    legendary: null, socket: it.socket_id ? catalog.stackById[it.socket_id]?.effect ?? null : null,
    base: { id: b.id, armor_weight: b.armor_weight, base_ac: b.base_ac, is_shield: b.is_shield,
            damage_dice: b.damage_dice, damage_stat: b.damage_stat, two_handed: b.two_handed },
  }
}

/** Kuşanılmış eşya listesine göre savaş değerleri. */
export function summarize(catalog, character, equipped) {
  const cls = catalog.classById[character.class_id]
  const f = fighterFromCharacter({
    type: 'karakter', id: character.id, name: character.name, class: character.class_id, level: character.level,
    stats: { str: character.str, dex: character.dex, con: character.con, int: character.int, wis: character.wis, cha: character.cha },
    hit_die: cls.hit_die, passive: cls.passive_key, abilities: [], gambit: [], belt: [],
    items: equipped.map((i) => snapItem(catalog, i)),
  }, 'A')
  const w = f.weapon
  return {
    ac: f.baseAc, hp: f.maxHp, stats: f.stats, init: f.initBonus, pierce: f.pierce, save: f.saveBonus,
    weapon: w.dice, extra: f.extraDice.map((d) => d.dice),
    hit: f.prof + statMod(f.stats[w.stat]) + f.hitBonus, dmgFlat: statMod(f.stats[w.stat]),
  }
}

/** `item` kuşanılırsa yeni kuşanılmış liste (aynı slotu ve çift elliyse Yan El'i boşaltır; sunucudaki game.equip gibi). */
export function withEquipped(catalog, equipped, item) {
  const twoHanded = catalog.baseById[item.base_id].two_handed
  return [...equipped.filter((e) => e.slot !== item.slot && !(twoHanded && e.slot === 'yan_el')), item]
}

/** İstemci tarafı ön kontrol (kurallar sunucuda da denetlenir; bu yalnızca nedenini önceden gösterir). */
export function equipBlock(catalog, character, equipped, item) {
  if (item.listed) return 'Kara Borsa’daki eşya kuşanılamaz.'
  const b = catalog.baseById[item.base_id]
  const cls = catalog.classById[character.class_id]
  if (b.min_level > character.level) return `Seviye ${b.min_level} gerekir.`
  if (b.req_stat && character[b.req_stat] < b.req_value) return `${b.req_stat.toUpperCase()} en az ${b.req_value} olmalı.`
  if (b.armor_weight && WEIGHT_RANK[b.armor_weight] > WEIGHT_RANK[cls.armor_max]) return 'Sınıfın bu ağırlıkta zırh giyemez.'
  if (item.slot === 'yan_el' && equipped.some((e) => e.slot === 'ana_silah' && catalog.baseById[e.base_id].two_handed)) {
    return 'Çift elli silah kuşanılıyken Yan El kullanılamaz.'
  }
  return ''
}
