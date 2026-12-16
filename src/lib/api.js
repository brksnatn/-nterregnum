// Oyun sunucusuyla konuşan katman. Hiçbir zar, hasar, ödül ya da enerji hesabı burada yapılmaz:
// her şey `battle` Edge Function'ından ve game.* RPC'lerinden gelir.
import { supabase } from './supabase.js'

export class GameError extends Error {
  constructor(code, message, status) {
    super(message)
    this.code = code
    this.status = status
  }
}

// "IG_KOD: mesaj" biçimindeki SQL hatalarını GameError'a çevirir.
function fromPostgrest(error) {
  const m = /^(IG_[A-Z_]+):\s*(.*)$/s.exec(error?.message || '')
  return m ? new GameError(m[1], m[2], 400) : new GameError('IG_NET', error?.message || 'Beklenmeyen hata.', 500)
}

// Salt okunur RPC'ler: bunların dışındaki her çağrı (ve savaş hamlesi) HUD'a "durum değişti" sinyali yollar.
const READ_RPCS = new Set([
  'character_state', 'shop_offers', 'dungeon_overview', 'bounty_board', 'boss_overview', 'arena_overview', 'arena_opponents',
  'arena_leaderboard', 'arena_history', 'arena_duel', 'market_browse', 'market_mine', 'workshop_overview', 'guild_browse',
  'guild_overview', 'guild_topic_candidates', 'guild_raid_overview', 'guild_war_overview', 'guild_war_match_log',
])
export const markDirty = () => document.dispatchEvent(new CustomEvent('ig:state-dirty'))

export async function rpc(fn, args) {
  const { data, error } = await supabase.rpc(fn, args)
  if (!READ_RPCS.has(fn)) markDirty()
  if (error) throw fromPostgrest(error)
  return data
}

async function select(query) {
  const { data, error } = await query
  if (error) throw fromPostgrest(error)
  return data
}

/** Edge Function `battle`: {"action":"start"|"turn"|"resolve"|"state", …}. */
export async function battle(body) {
  const { data, error } = await supabase.functions.invoke('battle', { body })
  if (body?.action !== 'state') markDirty()
  if (!error) return data
  let payload = null
  try {
    payload = await error.context.json() // FunctionsHttpError: ham yanıt
  } catch { /* ağ hatası: gövde yok */ }
  if (payload?.error) throw new GameError(payload.error.code, payload.error.message, error.context?.status)
  throw new GameError('IG_NET', 'Sunucuya ulaşılamadı. Bağlantını kontrol edip tekrar dene.', 0)
}

export const characterState = () => rpc('character_state')

// --- Katalog (herkese açık, salt okunur tablolar) -------------------------------------------
let catalogCache = null

export async function loadCatalog() {
  if (catalogCache) return catalogCache
  const [classes, abilities, stacks, bases, contracts, rarities, affixes, config] = await Promise.all([
    select(supabase.from('classes').select('*').order('sort')),
    select(supabase.from('abilities').select('*').order('sort')),
    select(supabase.from('stack_defs').select('id, kind, name, description, effect, rarity, max_stack')),
    select(supabase.from('item_bases').select('*')),
    select(
      supabase
        .from('contract_defs')
        .select('id, name, intro, min_level, energy_cost, skill_check, reward, sort, region:regions(id, name, is_open, unlock_level), enemy:enemies(name, title, level, hp, ac, kind, xp, gold_min, gold_max, portrait_path)')
        .eq('is_active', true)
        .order('sort'),
    ),
    select(supabase.from('rarities').select('id, name, color, sort').order('sort')),
    select(supabase.from('affix_defs').select('id, name')),
    select(supabase.from('config').select('key, value').in('key', ['xp_table', 'night_watch_gold_per_hour', 'night_watch_gold_per_level'])).catch(() => []),
  ])
  const names = {}
  for (const x of [...abilities, ...stacks, ...bases]) names[x.id] = x.name
  catalogCache = {
    classes,
    classById: Object.fromEntries(classes.map((c) => [c.id, c])),
    abilities,
    abilityById: Object.fromEntries(abilities.map((a) => [a.id, a])),
    stacks,
    names,
    bases,
    baseById: Object.fromEntries(bases.map((b) => [b.id, b])),
    stackById: Object.fromEntries(stacks.map((d) => [d.id, d])),
    rarityById: Object.fromEntries(rarities.map((r) => [r.id, r])),
    affixById: Object.fromEntries(affixes.map((a) => [a.id, a])),
    icons: Object.fromEntries(bases.filter((b) => b.icon_path).map((b) => [b.id, b.icon_path])),
    contracts,
    xpTable: config.find((r) => r.key === 'xp_table')?.value || [],
    config: Object.fromEntries(config.map((r) => [r.key, r.value])),
  }
  return catalogCache
}

export const clearCatalog = () => { catalogCache = null }

// --- Envanter ve NPC dükkânı (sunucu otoriteli: fiyat, nadirlik, kural denetimi RPC'lerde) ------
export const myItems = () =>
  select(supabase.from('items').select('id, base_id, slot, rarity, item_level, affixes, upgrade, socket_id, bound_at, equipped, listed'))
export const myStacks = () => select(supabase.from('stacks').select('def_id, qty'))
export const myBelt = () => select(supabase.from('belt').select('pos, def_id'))
export const equipItem = (id) => rpc('equip', { p_item: id })
export const unequipSlot = (slot) => rpc('unequip', { p_slot: slot })
export const beltSet = (pos, def) => rpc('belt_set', { p_pos: pos, p_def: def })
export const shopOffers = () => rpc('shop_offers')
export const shopBuy = (offer, qty = 1) => rpc('shop_buy', { p_offer: offer, p_qty: qty })
export const shopSell = (item) => rpc('shop_sell', { p_item: item })
export const dungeonOverview = () => rpc('dungeon_overview')
export const bountyBoard = () => rpc('bounty_board')
export const bossOverview = () => rpc('boss_overview')
export const arenaOverview = () => rpc('arena_overview')
export const arenaOpponents = () => rpc('arena_opponents')
export const arenaLeaderboard = (limit = 50) => rpc('arena_leaderboard', { p_limit: limit })
export const arenaHistory = (limit = 30) => rpc('arena_history', { p_limit: limit })
export const arenaDuel = (id) => rpc('arena_duel', { p_battle: id })
export const marketBrowse = ({ query = null, kind = null, slot = null, rarity = null, minLevel = null, maxLevel = null, maxPrice = null, sort = 'bitis', limit = 12, offset = 0 } = {}) =>
  rpc('market_browse', { p_query: query, p_kind: kind, p_slot: slot, p_rarity: rarity, p_min_level: minLevel, p_max_level: maxLevel, p_max_price: maxPrice, p_sort: sort, p_limit: limit, p_offset: offset })
export const marketMine = () => rpc('market_mine')
export const marketList = (item, start, buyout, hours) => rpc('market_list', { p_item: item, p_start: start, p_buyout: buyout, p_hours: hours })
export const marketListStack = (def, qty, start, buyout, hours) => rpc('market_list_stack', { p_def: def, p_qty: qty, p_start: start, p_buyout: buyout, p_hours: hours })
export const marketBid = (auction, amount) => rpc('market_bid', { p_auction: auction, p_amount: amount })
export const marketBuyout = (auction) => rpc('market_buyout', { p_auction: auction })
export const marketCancel = (auction) => rpc('market_cancel', { p_auction: auction })
export const workshopOverview = () => rpc('workshop_overview')
export const itemUpgrade = (id) => rpc('item_upgrade', { p_item: id })
export const itemReroll = (id, index) => rpc('item_reroll', { p_item: id, p_index: index })
export const itemSocket = (id, rune) => rpc('item_socket', { p_item: id, p_rune: rune })
export const runeCraft = (rune) => rpc('rune_craft', { p_rune: rune })
export const itemSalvage = (ids) => rpc('item_salvage', { p_items: ids })

export const myGambit = async (context = 'pve') => {
  const rows = await select(supabase.from('gambits').select('context, rules').eq('context', context))
  return rows[0]?.rules ?? []
}

export const saveGambit = (rules, context = 'pve') => rpc('gambit_save', { p_context: context, p_rules: rules })

export function createCharacter(name, classId, stats) {
  return rpc('character_create', { p_name: name, p_class: classId, p_stats: stats })
}

export const statAllocate = (points) => rpc('stat_allocate', { p_points: points })
export const nightWatchStart = (hours) => rpc('night_watch_start', { p_hours: hours })
export const nightWatchClaim = () => rpc('night_watch_claim')
export async function guildTag(id) {
  if (!id) return null
  const rows = await select(supabase.from('guilds').select('name, tag').eq('id', id).limit(1))
  return rows[0] || null
}

export const setPortrait = (path) => rpc('character_profile_update', { p_portrait_path: path })

export function errorText(e) {
  if (e instanceof GameError) return e.message
  return e?.message || 'Beklenmeyen hata.'
}

// Ganimetle gelen eşyaların adı/nadirliği (kimlik → satır; RLS: yalnızca kendi eşyaların).
export async function itemsByIds(ids) {
  if (!ids?.length) return []
  return select(supabase.from('items').select('id, base_id, slot, rarity').in('id', ids))
}

// --- Cemiyet Konakları (Lonca Sistemi) ------------------------------------------------------------------
export const guildBrowse = (query = null, offset = 0) => rpc('guild_browse', { p_query: query, p_offset: offset })
export const guildOverview = () => rpc('guild_overview')
export const guildTopicCandidates = () => rpc('guild_topic_candidates')
export const guildCreate = (name, tag, description = '') => rpc('guild_create', { p_name: name, p_tag: tag, p_description: description })
export const guildApply = (guild, message = '') => rpc('guild_apply', { p_guild: guild, p_message: message })
export const guildApplicationCancel = (guild) => rpc('guild_application_cancel', { p_guild: guild })
export const guildDecide = (char, accept) => rpc('guild_decide', { p_char: char, p_accept: accept })
export const guildLeave = () => rpc('guild_leave')
export const guildKick = (char) => rpc('guild_kick', { p_char: char })
export const guildSetRank = (char, rank) => rpc('guild_set_rank', { p_char: char, p_rank: rank })
export const guildDeposit = (amount) => rpc('guild_deposit', { p_amount: amount })
export const guildUpgrade = (building) => rpc('guild_upgrade', { p_building: building })
export const guildUpdate = (description, emblem = null) => rpc('guild_update', { p_description: description, p_emblem_path: emblem })
export const guildLinkTopic = (topic) => rpc('guild_link_topic', { p_topic: topic })
export const guildRaidOverview = () => rpc('guild_raid_overview')
export const guildWarOverview = () => rpc('guild_war_overview')
export const guildWarDeclare = (target) => rpc('guild_war_declare', { p_target: target })
export const guildWarJoin = () => rpc('guild_war_join')
export const guildWarLeave = () => rpc('guild_war_leave')
export const guildWarMatchLog = (match) => rpc('guild_war_match_log', { p_match: match })
