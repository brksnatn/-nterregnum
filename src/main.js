// Interregnum MVP ön yüzü: giriş → (karakter oluşturma) → Kuzgun Hanı → savaş.
import './styles.css'
import { battle, characterState, clearCatalog, errorText, loadCatalog } from './lib/api.js'
import { supabase } from './lib/supabase.js'
import { renderBattle } from './screens/battle.js'
import { portraitKey, renderCreate } from './screens/create.js'
import { renderHub, renderRoom } from './screens/hub.js'
import { renderMap } from './screens/map.js'
import { renderShop } from './screens/shop.js'
import { renderArena } from './screens/arena.js'
import { renderGuild } from './screens/guild.js'
import { renderMarket } from './screens/market.js'
import { renderDungeon } from './screens/dungeon.js'
import { renderWorkshop } from './screens/workshop.js'
import { renderLogin } from './screens/login.js'
import { h, mount, setScene } from './ui/dom.js'

const root = document.getElementById('app')
let seq = 0 // geç gelen yanıtlar yeni ekranı ezmesin
let currentUid = null
let view = 'map' // 'map' | 'han' (Kuzgun Hanı) | 'room' (Karakter Odası) | 'shop' (Demirci & Saatçi Çarşısı) | 'dungeon' (Katedral Mahzeni & Sınır Kapısı) | 'workshop' (Simyacı & Zırhçı Atölyesi) | 'arena' (Darağacı Meydanı) | 'market' (Kara Borsa) | 'guild' (Cemiyet Konakları)
let dungeonTab = 'solo'
let arenaTab = 'rakipler'
let guildTab = 'konak'
const go = (v, tab) => { view = v; if (tab) { if (v === 'guild') guildTab = tab; else dungeonTab = tab }; route() }

const loading = (text = 'Kuzgun Hanı\'nın kapısı açılıyor…') => mount(root, h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), text)))

async function logout() {
  clearCatalog()
  await supabase.auth.signOut()
}

function fatal(e, user) {
  mount(root, h('div', { class: 'login-wrap' }, h('div', { class: 'frame login-card' },
    h('h2', null, 'Bir şeyler ters gitti'),
    h('div', { class: 'alert' }, errorText(e)),
    h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => route() }, 'Tekrar dene'), user && h('button', { class: 'ghost', onclick: logout }, 'Çıkış')))))
}

async function route() {
  const my = ++seq
  const { data } = await supabase.auth.getSession()
  const user = data.session?.user
  currentUid = user?.id ?? null
  if (!user) { setScene(null); view = 'map'; return renderLogin(root) }
  loading()
  try {
    const [state, catalog] = await Promise.all([characterState(), loadCatalog()])
    if (my !== seq) return
    if (!state.can_play) {
      return mount(root, h('div', { class: 'login-wrap' }, h('div', { class: 'frame login-card' },
        h('h2', null, 'Kapılar kapalı'),
        h('p', null, 'Hesabın şu an oyuna giremiyor: forum onayın bekleniyor, hesabın kısıtlanmış ya da oyun bakımda olabilir.'),
        h('button', { class: 'ghost', onclick: logout }, 'Çıkış'))))
    }
    if (!state.character) {
      setScene(null)
      return renderCreate(root, { user, catalog, onDone: () => go('map') })
    }
    const toBattle = (resp, title) => renderBattle(root, { resp, title, catalog, onHome: () => go('han') })
    const nav = { onMap: () => go('map'), onHan: () => go('han'), onRoom: () => go('room'), onShop: () => go('shop'), onDungeon: (tab) => go('dungeon', tab), onWorkshop: () => go('workshop'), onArena: () => go('arena'), onMarket: () => go('market'), onGuild: (tab) => go('guild', tab), onReload: route, onLogout: logout }
    if (view === 'map') return renderMap(root, { character: state.character, portraitPath: state.character.portrait_path || localStorage.getItem(portraitKey(user.id)), ...nav })
    if (view === 'dungeon') {
      const toDungeonBattle = (resp, title) => renderBattle(root, { resp, title, catalog, onHome: () => go('dungeon'), homeLabel: 'Mahzene dön' })
      return renderDungeon(root, { state, character: state.character, catalog, tab: dungeonTab, ...nav, onBattle: toDungeonBattle, onResume: async () => toDungeonBattle(await battle({ action: 'state' }), null) })
    }
    if (view === 'arena') {
      const toArenaBattle = (resp, title) => renderBattle(root, { resp, title, catalog, onHome: () => go('arena'), homeLabel: 'Meydana dön' })
      return renderArena(root, { state, character: state.character, catalog, tab: arenaTab, ...nav, onBattle: toArenaBattle, onResume: async () => toArenaBattle(await battle({ action: 'state' }), null) })
    }
    if (view === 'guild') {
      const toGuildBattle = (resp, title) => renderBattle(root, { resp, title, catalog, onHome: () => go('guild', 'baskin'), homeLabel: 'Konağa dön' })
      return renderGuild(root, { state, character: state.character, catalog, tab: guildTab, ...nav, onBattle: toGuildBattle, onResume: async () => toGuildBattle(await battle({ action: 'state' }), null) })
    }
    if (view === 'market') return renderMarket(root, { character: state.character, catalog, ...nav })
    if (view === 'workshop') return renderWorkshop(root, { character: state.character, catalog, ...nav })
    if (view === 'shop') return renderShop(root, { character: state.character, catalog, ...nav })
    if (view === 'room') return renderRoom(root, { user, state, catalog, ...nav })
    renderHub(root, {
      user, state, catalog, ...nav,
      onBattle: toBattle,
      onResume: async () => toBattle(await battle({ action: 'state' }), null),
    })
  } catch (e) {
    if (my === seq) fatal(e, user)
  }
}

document.addEventListener('ig:logout', logout)

// Not: onAuthStateChange içinde doğrudan Supabase çağrısı yapılmaz (kilitlenme riski) → setTimeout.
supabase.auth.onAuthStateChange((event, session) => {
  const uid = session?.user?.id ?? null
  if (event === 'SIGNED_OUT' || (['SIGNED_IN', 'INITIAL_SESSION'].includes(event) && uid !== currentUid)) {
    setTimeout(route, 0)
  }
})

route()
