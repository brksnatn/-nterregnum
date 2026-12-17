// Oturum, karakter ve şehir içi yönlendirme.
import './styles.css'
import './styles/gate.css'
import './styles/creation.css'
import './styles/shell.css'
import './styles/room.css'
import './styles/battle.css'
import './styles/buildings.css'
import { gate, statusPanel } from './ui/shell.js'
import { battle, characterState, clearCatalog, errorText, loadCatalog } from './lib/api.js'
import { supabase } from './lib/supabase.js'
import { renderBattle } from './screens/battle.js'
import { portraitKey, renderCreate } from './screens/create.js'
import { renderHub } from './screens/hub.js'
import { renderRoom } from './screens/room.js'
import { renderMap } from './screens/map.js'
import { renderShop } from './screens/shop.js'
import { renderArena } from './screens/arena.js'
import { renderGuild } from './screens/guild.js'
import { renderMarket } from './screens/market.js'
import { renderDungeon } from './screens/dungeon.js'
import { renderWorkshop } from './screens/workshop.js'
import { renderLogin } from './screens/login.js'
import { h, mount, setScene } from './ui/dom.js'
import { createHud } from './ui/hud.js'

// Kalıcı iskelet: üstte sabit HUD, altında ekranların çizildiği görünüm kabı.
const app = document.getElementById('app')
const hudHost = h('header', { class: 'hud', role: 'banner' })
const root = h('main', { class: 'view', id: 'view' })
app.replaceChildren(hudHost, root)
let hud = null
const hideHud = () => { hud?.destroy(); hud = null; document.body.classList.remove('has-hud') }
let seq = 0 // geç gelen yanıtlar yeni ekranı ezmesin
let currentUid = null
let view = 'map' // 'map' | 'han' (Kuzgun Hanı) | 'room' (Karakter Odası) | 'shop' (Demirci & Saatçi Çarşısı) | 'dungeon' (Katedral Mahzeni & Sınır Kapısı) | 'workshop' (Simyacı & Zırhçı Atölyesi) | 'arena' (Darağacı Meydanı) | 'market' (Kara Borsa) | 'guild' (Cemiyet Konakları)
let dungeonTab = 'solo'
let arenaTab = 'rakipler'
let guildTab = 'konak'
let hanTab = 'kontrat'
const go = (v, tab) => { view = v; if (tab) { if (v === 'guild') guildTab = tab; else if (v === 'han') hanTab = tab; else dungeonTab = tab }; route() }

const loading = () => mount(root, statusPanel('Şehir hazırlanıyor…'))

async function logout() {
  hideHud()
  clearCatalog()
  await supabase.auth.signOut()
}

function fatal(e, user) {
  hideHud()
  setScene(null)
  mount(root, gate('Bir hata oluştu', 'Şehre ulaşılamadı.',
    statusPanel(errorText(e), { kind: 'error' }),
    h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: () => route() }, 'Tekrar dene'),
      user && h('button', { class: 'ghost', onclick: logout }, 'Çıkış'))))
}

async function route() {
  const my = ++seq
  const { data } = await supabase.auth.getSession()
  if (my !== seq) return
  const user = data.session?.user
  currentUid = user?.id ?? null
  if (!user) { hideHud(); setScene(null); view = 'map'; return renderLogin(root) }
  loading()
  window.scrollTo(0, 0)
  try {
    const [state, catalog] = await Promise.all([characterState(), loadCatalog()])
    if (my !== seq) return
    if (!state.can_play) {
      hideHud()
      setScene(null)
      return mount(root, gate('Kapılar Kapalı', 'Şu anda şehre giremiyorsun.',
        h('p', { class: 'gate-reason' }, 'Forum onayın bekleniyor, hesabın kısıtlanmış veya oyun bakımda olabilir.'),
        h('button', { class: 'primary', onclick: route }, 'Tekrar dene'),
        h('button', { class: 'ghost', onclick: logout }, 'Çıkış')))
    }
    if (!state.character) {
      hideHud()
      setScene(null)
      return renderCreate(root, { user, catalog, onDone: () => go('map') })
    }
    const myPortrait = state.character.portrait_path || localStorage.getItem(portraitKey(user.id))
    if (!hud) hud = createHud(hudHost, { catalog, portraitFallback: () => localStorage.getItem(portraitKey(user.id)), onMap: () => go('map'), onRoom: () => go('room'), onLogout: logout })
    hud.update(state)
    document.body.classList.add('has-hud')
    document.body.dataset.view = view
    const renderBattleAt = (resp, title, onHome, homeLabel) => renderBattle(root, { resp, title, catalog, onHome, homeLabel, portraitPath: myPortrait, onHealth: hud.setHealth })
    const toBattle = (resp, title) => renderBattleAt(resp, title, () => go('han'))
    const nav = { onMap: () => go('map'), onHan: () => go('han'), onRoom: () => go('room'), onShop: () => go('shop'), onDungeon: (tab) => go('dungeon', tab), onWorkshop: () => go('workshop'), onArena: () => go('arena'), onMarket: () => go('market'), onGuild: (tab) => go('guild', tab), onReload: route, onLogout: logout }
    if (view === 'map') return renderMap(root, { character: state.character, portraitPath: myPortrait, ...nav })
    if (view === 'dungeon') {
      const toDungeonBattle = (resp, title) => renderBattleAt(resp, title, () => go('dungeon'), 'Mahzene dön')
      return renderDungeon(root, { state, character: state.character, catalog, tab: dungeonTab, ...nav, onBattle: toDungeonBattle, onResume: async () => toDungeonBattle(await battle({ action: 'state' }), null) })
    }
    if (view === 'arena') {
      const toArenaBattle = (resp, title) => renderBattleAt(resp, title, () => go('arena'), 'Meydana dön')
      return renderArena(root, { state, character: state.character, catalog, tab: arenaTab, ...nav, onBattle: toArenaBattle, onResume: async () => toArenaBattle(await battle({ action: 'state' }), null) })
    }
    if (view === 'guild') {
      const toGuildBattle = (resp, title) => renderBattleAt(resp, title, () => go('guild', 'baskin'), 'Konağa dön')
      return renderGuild(root, { state, character: state.character, catalog, tab: guildTab, ...nav, onBattle: toGuildBattle, onResume: async () => toGuildBattle(await battle({ action: 'state' }), null) })
    }
    if (view === 'market') return renderMarket(root, { character: state.character, catalog, ...nav })
    if (view === 'workshop') return renderWorkshop(root, { character: state.character, catalog, ...nav })
    if (view === 'shop') return renderShop(root, { character: state.character, catalog, ...nav })
    if (view === 'room') return renderRoom(root, { user, state, catalog, ...nav })
    renderHub(root, {
      user, state, catalog, ...nav, tab: hanTab, onTab: (t) => { hanTab = t },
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
