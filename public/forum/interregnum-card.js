/*!
 * Interregnum · malikaneforum.tr köprüsü: 88×31 rozet + mini karakter kartı + menü bağlantısı.
 * Bağımlılıksız, tek dosya. Yalnızca herkese açık game.public_cards RPC'sini (anon) çağırır;
 * envanter, altın, e-posta gibi hiçbir özel veri okunmaz.
 *
 * Forum şablonuna (tema alt bilgisine) tek satır:
 *   <script src="https://brksnatn.github.io/-nterregnum/forum/interregnum-card.js" defer
 *           data-menu="#ana-menu"></script>
 *
 * Profil/imza yerlerine, forum kullanıcısının auth kimliğiyle (profiles.id):
 *   <span data-interregnum-user="UUID" data-interregnum-variant="badge"></span>   ← 88×31 rozet
 *   <div  data-interregnum-user="UUID"></div>                                      ← mini kart (varsayılan)
 * Karakteri yoksa (ya da kartını gizlediyse) öğe boş kalır; hiçbir şey eklenmez ya da bozulmaz.
 *
 * Betik etiketi öznitelikleri (hepsi isteğe bağlı):
 *   data-menu        menü kapsayıcısı için CSS seçici (UL/OL ise <li> eklenir); yoksa menü bağlantısı eklenmez
 *   data-menu-label  bağlantı metni (varsayılan "Interregnum")
 *   data-game-url    oyun adresi
 *   data-supabase-url / data-anon-key   yalnızca başka bir proje için
 */
(function () {
  'use strict';
  if (window.__interregnumCard) return;
  window.__interregnumCard = true;

  var script = document.currentScript;
  var attr = function (n, d) { return (script && script.getAttribute(n)) || d; };
  var SUPABASE_URL = attr('data-supabase-url', 'https://adxsesfclazxalryucwb.supabase.co').replace(/\/+$/, '');
  var ANON_KEY = attr('data-anon-key', 'sb_publishable_8gqNaKiOABXgX5rwBZz0zg_jWkaZPw3');
  var GAME_URL = attr('data-game-url', 'https://brksnatn.github.io/-nterregnum/');
  var MENU_SEL = attr('data-menu', '');
  var MENU_LABEL = attr('data-menu-label', 'Interregnum');
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var SUPA_HOST = new URL(SUPABASE_URL).host;

  var cache = new Map();   // uuid -> kart | null (karakter yok / gizli)
  var pending = new Set(); // sorgu bekleyen uuid'ler
  var timer = null;

  var CSS =
    ':host{all:initial;display:inline-block;vertical-align:middle}' +
    '.k{display:flex;gap:10px;align-items:stretch;box-sizing:border-box;width:300px;max-width:100%;padding:8px;' +
    'background:#17110d;border:1px solid #6b5a2e;border-radius:3px;color:#d9ccb0;' +
    'font:13px/1.35 Georgia,"Times New Roman",serif;text-decoration:none}' +
    '.k:hover{border-color:#c9a64a}' +
    '.p{flex:0 0 64px;width:64px;height:84px;object-fit:cover;border:1px solid #6b5a2e;background:#0d0906}' +
    '.g{min-width:0;display:flex;flex-direction:column;justify-content:center}' +
    '.a{color:#e8d49a;font-weight:bold;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.u{color:#a8934f;font-style:italic;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.s{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.o{margin-top:3px;color:#c9a64a;font-size:11px;letter-spacing:.04em}';

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function safeImg(url) {
    try {
      var u = new URL(url);
      return u.protocol === 'https:' && u.host === SUPA_HOST ? u.href : null;
    } catch (e) { return null; }
  }

  function clip(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '\u2026' : s; }

  function badge(c) {
    var NS = 'http://www.w3.org/2000/svg';
    var a = el('a');
    a.href = GAME_URL;
    a.target = '_blank';
    a.rel = 'noopener';
    a.title = 'Interregnum \u00b7 ' + c.karakter_adi + ' (Sv.' + c.seviye + ' ' + c.sinif + ')';
    a.style.cssText = 'display:inline-block;line-height:0';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '88'); svg.setAttribute('height', '31');
    svg.setAttribute('viewBox', '0 0 88 31'); svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Interregnum rozeti');
    var add = function (name, at, text) {
      var n = document.createElementNS(NS, name);
      for (var k in at) n.setAttribute(k, at[k]);
      if (text != null) n.textContent = text;
      svg.appendChild(n);
    };
    add('rect', { width: 88, height: 31, fill: '#17110d' });
    add('rect', { x: 0.5, y: 0.5, width: 87, height: 30, fill: 'none', stroke: '#6b5a2e' });
    add('rect', { x: 2.5, y: 2.5, width: 83, height: 26, fill: 'none', stroke: '#3a2f18' });
    add('text', { x: 44, y: 12, 'text-anchor': 'middle', fill: '#e8d49a', 'font-family': 'Georgia,serif', 'font-size': 8.5, 'font-weight': 'bold', 'letter-spacing': 1 }, 'INTERREGNUM');
    add('text', { x: 44, y: 23, 'text-anchor': 'middle', fill: '#c9a64a', 'font-family': 'Georgia,serif', 'font-size': 7.5 }, clip(c.sinif, 10) + ' \u00b7 Sv.' + c.seviye);
    a.appendChild(svg);
    return a;
  }

  function card(c) {
    var a = el('a', 'k');
    a.href = GAME_URL;
    a.target = '_blank';
    a.rel = 'noopener';
    var img = safeImg(c.portre_url);
    if (img) {
      var p = el('img', 'p');
      p.src = img; p.alt = ''; p.loading = 'lazy'; p.referrerPolicy = 'no-referrer';
      a.appendChild(p);
    }
    var g = el('div', 'g');
    g.appendChild(el('div', 'a', c.karakter_adi));
    if (c.unvan) g.appendChild(el('div', 'u', c.unvan));
    g.appendChild(el('div', 's', c.sinif + ' \u00b7 Seviye ' + c.seviye));
    if (c.cemiyet) g.appendChild(el('div', 's', 'Cemiyet: ' + c.cemiyet + (c.cemiyet_etiketi ? ' [' + c.cemiyet_etiketi + ']' : '')));
    if (c.arena_unvani) g.appendChild(el('div', 's', 'Arena: ' + c.arena_unvani));
    g.appendChild(el('div', 'o', 'OYUNA GE\u00c7 \u2192'));
    a.appendChild(g);
    return a;
  }

  function paint(host, c) {
    var variant = host.getAttribute('data-interregnum-variant') === 'badge' ? 'badge' : 'card';
    var root = host.shadowRoot || host.attachShadow({ mode: 'open' });
    while (root.firstChild) root.removeChild(root.firstChild);
    var st = el('style', null, CSS);
    root.appendChild(st);
    root.appendChild(variant === 'badge' ? badge(c) : card(c));
    host.setAttribute('data-interregnum-state', 'ok');
  }

  function flush() {
    timer = null;
    var ids = Array.from(pending).slice(0, 100);
    ids.forEach(function (i) { pending.delete(i); });
    if (pending.size) timer = setTimeout(flush, 0);
    if (!ids.length) return;
    fetch(SUPABASE_URL + '/rest/v1/rpc/public_cards', {
      method: 'POST',
      headers: { apikey: ANON_KEY, 'Content-Profile': 'game', 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_users: ids }),
    }).then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
      .then(function (rows) {
        ids.forEach(function (i) { cache.set(i, null); });
        (rows || []).forEach(function (c) { cache.set(String(c.user_id).toLowerCase(), c); });
        scan(true);
      })
      .catch(function () { ids.forEach(function (i) { cache.delete(i); }); });
  }

  function scan(noQueue) {
    var nodes = document.querySelectorAll('[data-interregnum-user]:not([data-interregnum-state])');
    for (var n = 0; n < nodes.length; n++) {
      var host = nodes[n];
      var id = (host.getAttribute('data-interregnum-user') || '').trim().toLowerCase();
      if (!UUID_RE.test(id)) { host.setAttribute('data-interregnum-state', 'gecersiz'); continue; }
      if (cache.has(id)) {
        var c = cache.get(id);
        if (c) paint(host, c); else host.setAttribute('data-interregnum-state', 'yok');
      } else if (!noQueue) {
        pending.add(id);
      }
    }
    if (pending.size && !timer) timer = setTimeout(flush, 30);
  }

  function addMenu() {
    if (!MENU_SEL) return;
    var menu = document.querySelector(MENU_SEL);
    if (!menu || menu.querySelector('[data-interregnum-menu]')) return;
    var a = el('a', null, MENU_LABEL);
    a.href = GAME_URL; a.target = '_blank'; a.rel = 'noopener';
    a.setAttribute('data-interregnum-menu', '');
    if (/^(UL|OL)$/.test(menu.tagName)) {
      var li = el('li'); li.appendChild(a); menu.appendChild(li);
    } else {
      menu.appendChild(a);
    }
  }

  function init() {
    addMenu();
    scan();
    // Tek sayfa uygulamas\u0131 / sonradan y\u00fcklenen g\u00f6nderiler i\u00e7in.
    var t = null;
    new MutationObserver(function () {
      if (t) return;
      t = setTimeout(function () { t = null; addMenu(); scan(); }, 100);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
