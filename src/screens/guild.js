// Cemiyet Konakları (Lonca Sistemi): cemiyet listesi/kurma, Konak & Binalar, Üyeler & Yönetim,
// haftalık Cemiyet Baskını ve Cemiyet Savaşları. Kasa, bina, rütbe, baskın canı, savaş zinciri ve ödüller
// sunucuda çözülür (guild_* RPC'leri + Edge Function "battle"); ekran yalnızca sunucunun değerlerini gösterir.
import { buildingHeader, tabBar, confirmPanel } from '../ui/shell.js'
import {
  battle, errorText, guildApplicationCancel, guildApply, guildBrowse, guildCreate, guildDecide, guildDeposit, guildKick,
  guildLeave, guildLinkTopic, guildOverview, guildRaidOverview, guildSetRank, guildTopicCandidates, guildUpdate, guildUpgrade,
  guildWarDeclare, guildWarJoin, guildWarLeave, guildWarMatchLog, guildWarOverview,
} from '../lib/api.js'
import { h, mount, nf, setScene } from '../ui/dom.js'
import { logLine } from '../ui/parts.js'
import { until } from './dungeon.js'

export const TABS = [
  ['konak', 'Konak & Binalar'],
  ['uyeler', 'Üyeler & Yönetim'],
  ['baskin', 'Cemiyet Baskını'],
  ['savas', 'Cemiyet Savaşları'],
]

export const RANKS = ['cirak', 'kidemli', 'kahya', 'ustat']
export const RANK_TR = { cirak: 'Çırak', kidemli: 'Kıdemli', kahya: 'Kâhya', ustat: 'Üstat' }
const RANK_CLS = { cirak: '', kidemli: 'brass', kahya: 'good', ustat: 'good' }
const BUILDING_NOTE = {
  konak: 'Üye kapasitesini artırır ve diğer binaların seviye sınırını belirler.',
  kutuphane: 'Kontrat ve zindan XP’sini artırır; her hafta ek yetenek zarı yeniden atışı verir.',
  mahzen: 'Savaşta iksir etkisini ve Gece Nöbeti materyal şansını artırır.',
  savas_odasi: 'Baskın/Savaş katılım hakkı, baskın kat sayısı, savaş kadrosu ve ödül artışı.',
}
const RESULT_TR = { zafer: 'Saldıran', yenilgi: 'Savunan', beraberlik: 'Berabere' }
const STATUS_TR = { hazirlik: 'Hazırlık', suruyor: 'Sürüyor', bitti: 'Bitti', iptal: 'İptal' }
const rankAtLeast = (r, min) => RANKS.indexOf(r) >= RANKS.indexOf(min)
const when = (iso) => new Date(iso).toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
const LEDGER_TR = { bagis: 'Bağış', bina_konak: 'Ana Konak yükseltildi', bina_kutuphane: 'Kütüphane yükseltildi', bina_mahzen: 'Simya Mahzeni yükseltildi', bina_savas_odasi: 'Savaş Odası yükseltildi', savas_odulu: 'Savaş ödülü', kurulus: 'Kuruluş' }
const ledgerText = (r) => LEDGER_TR[r] || (r?.startsWith('baskin_kat_') ? `Baskın katı ${r.slice(11)} ödülü` : r)
const TOPIC_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i

export async function renderGuild(root, { state, character, catalog, tab = 'konak', onBattle, onResume, onMap }) {
  setScene('tavern')
  let current = tab
  let ov = null // guild_overview (null: yükleniyor; { guild: null }: cemiyetsiz)
  let browse = null
  let query = ''
  let raid = null
  let war = null
  let topics = null
  let openMatch = null // { id, data }
  let busy = false
  let err = null
  let note = null
  const open = state?.open_battle
  const body = h('div')
  const className = (id) => catalog.classById[id]?.name || ''
  const inGuild = () => !!ov?.guild

  async function act(fn, { after, ok } = {}) {
    if (busy) return
    busy = true
    err = null
    note = null
    draw()
    try {
      await fn()
      if (ok) note = ok
      if (after) await after()
    } catch (e) {
      err = errorText(e)
    }
    busy = false
    draw()
  }

  async function reloadAll() {
    ov = await guildOverview()
    if (inGuild()) {
      if (current === 'baskin') raid = await guildRaidOverview()
      if (current === 'savas') war = await guildWarOverview()
      if (current === 'uyeler' && rankAtLeast(ov.my_rank, 'kahya')) topics = await guildTopicCandidates()
    } else {
      browse = await guildBrowse(query || null, 0)
    }
  }

  // --- Cemiyetsiz: liste + kurma ----------------------------------------------------------------------------
  function noGuildView() {
    if (!browse) return h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Konaklar aranıyor…'))
    const f = browse.found
    const canFound = f.my_level >= f.level && f.my_gold >= f.gold
    const nameIn = h('input', { type: 'text', maxlength: 24, placeholder: 'Cemiyet adı', 'aria-label': 'Cemiyet adı' })
    const tagIn = h('input', { type: 'text', maxlength: 5, placeholder: 'ETİKET', 'aria-label': 'Etiket (2–5 büyük harf)', style: { textTransform: 'uppercase', width: '7rem' } })
    const descIn = h('textarea', { maxlength: 300, rows: 3, placeholder: 'Cemiyetin amacı ve yemini', 'aria-label': 'Açıklama' })
    const search = h('input', { type: 'search', value: query, placeholder: 'Ad ya da etiket ara', 'aria-label': 'Cemiyet ara' })
    return h('div', { class: 'two-col' },
      h('div', { class: 'frame stack' },
        h('h2', null, 'Cemiyetler'),
        h('p', { class: 'muted serif' }, `Bir cemiyete başvurabilir (en çok ${browse.max_applications} bekleyen başvuru; şu an ${browse.my_applications}) ya da kendi cemiyetini kurabilirsin.`),
        h('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); query = search.value.trim(); act(async () => { browse = await guildBrowse(query || null, 0) }) } }, search, h('button', { type: 'submit', disabled: busy }, 'Ara')),
        browse.guilds.length === 0 ? h('p', { class: 'muted' }, 'Aramana uyan cemiyet yok.')
          : browse.guilds.map((g) => h('div', { class: 'frame guild-card' },
            h('div', { class: 'row between' },
              h('h3', null, g.name, h('span', { class: 'muted small' }, ` [${g.tag}]`)),
              h('div', { class: 'chips' },
                h('span', { class: `chip ${g.members >= g.capacity ? 'bad' : 'good'}` }, `${g.members} / ${g.capacity} üye`),
                h('span', { class: 'chip' }, `Konak Sv.${g.lv_konak}`))),
            g.description && h('p', { class: 'muted serif' }, g.description),
            h('div', { class: 'row between' },
              h('span', { class: 'muted small' }, g.leader ? `Üstat: ${g.leader}` : ''),
              g.applied
                ? h('button', { class: 'small', disabled: busy, onclick: () => act(() => guildApplicationCancel(g.id), { after: reloadAll, ok: 'Başvurun geri çekildi.' }) }, 'Başvuruyu geri çek')
                : h('button', { class: 'small primary', disabled: busy || g.members >= g.capacity || browse.my_applications >= browse.max_applications, onclick: () => act(() => guildApply(g.id, ''), { after: reloadAll, ok: `${g.name} başvurunu aldı; Kâhya ya da Üstat karar verecek.` }) }, g.members >= g.capacity ? 'Kontenjan dolu' : browse.my_applications >= browse.max_applications ? 'Başvuru sınırına ulaştın' : 'Başvur'))))),
      h('div', { class: 'frame stack' },
        h('h2', null, 'Cemiyet Kur'),
        h('p', { class: 'muted serif' }, `Kurucu Sv.${f.level} ve ${nf.format(f.gold)} altın ister (altın yakılır). Sen Sv.${f.my_level}, ${nf.format(f.my_gold)} altın.`),
        h('label', null, 'Ad', nameIn), h('label', null, 'Etiket', tagIn), h('label', null, 'Açıklama', descIn),
        h('button', { class: 'primary', disabled: busy || !canFound, title: canFound ? '' : 'Seviyen ya da altının yetmiyor.', onclick: () => act(() => guildCreate(nameIn.value.trim(), tagIn.value.trim().toUpperCase(), descIn.value.trim()), { after: async () => { current = 'konak'; await reloadAll() }, ok: 'Cemiyetin kuruldu. Konağın kapıları açıldı.' }) }, 'Cemiyeti Kur'),
        !canFound && h('div', { class: 'muted small' }, 'Şartlar karşılanınca kurulabilir.')))
  }

  // --- Konak & Binalar -----------------------------------------------------------------------------------
  function konakTab() {
    const g = ov.guild
    const can = rankAtLeast(ov.my_rank, 'kahya')
    const amount = h('input', { type: 'number', min: 1, step: 1, value: 100, 'aria-label': 'Bağış miktarı', style: { width: '8rem' } })
    const desc = h('textarea', { maxlength: 300, rows: 3, 'aria-label': 'Açıklama' }, g.description || '')
    const b = ov.bonuses
    return h('div', { class: 'stack' },
      h('div', { class: 'frame arena-now' },
        h('div', { class: 'row between' },
          h('div', null, h('div', { class: 'muted small' }, 'Cemiyet'), h('div', { class: 'big' }, g.name, h('span', { class: 'muted small' }, ` [${g.tag}]`))),
          h('div', null, h('div', { class: 'muted small' }, 'Kasa'), h('div', { class: 'big' }, `${nf.format(g.treasury)} altın`)),
          h('div', null, h('div', { class: 'muted small' }, 'Üyeler'), h('div', { class: 'big' }, `${g.members} / ${g.capacity}`)),
          h('div', null, h('div', { class: 'muted small' }, 'Rütben'), h('span', { class: `chip ${RANK_CLS[ov.my_rank]}` }, RANK_TR[ov.my_rank]))),
        h('div', { class: 'chips' },
          h('span', { class: 'chip good' }, `Kontrat/zindan XP +%${b.xp_pct}`),
          h('span', { class: 'chip good' }, `Yeniden atış: ${b.reroll_left} / ${b.reroll_cap} (hafta)`),
          h('span', { class: 'chip good' }, `İksir etkisi +%${b.potion_pct}`),
          h('span', { class: 'chip good' }, `Nöbet şansı +${b.watch_pct}`),
          h('span', { class: 'chip good' }, `Baskın/Savaş ödülü +%${b.reward_pct}`))),
      h('div', { class: 'rivals estates' }, ov.buildings.map((bd) => {
        const pct = (bd.level / bd.max) * 100
        const blocked = bd.next_cost == null ? (bd.level >= bd.max ? 'En üst seviye.' : bd.id === 'konak' ? '' : 'Önce Ana Konak’ı yükseltin.') : ''
        return h('div', { class: 'frame rival' },
          h('h3', null, bd.name, h('span', { class: 'muted small' }, ` · Sv. ${bd.level} / ${bd.max}`)),
          h('div', { class: 'bar en', role: 'progressbar', 'aria-label': bd.name + ' seviyesi', 'aria-valuenow': bd.level, 'aria-valuemax': bd.max }, h('i', { style: { width: `${pct}%` } })),
          h('p', { class: 'muted small' }, BUILDING_NOTE[bd.id]),
          h('div', { class: 'small' }, bd.effect),
          !can && h('span', { class: 'muted small' }, 'Yükseltmek için Kâhya veya Üstat olmalısın.'),
          can && bd.next_cost != null && g.treasury < bd.next_cost && h('span', { class: 'small bad' }, 'Kasada yeterli altın yok.'),
          can && h('button', { class: 'primary small', disabled: busy || bd.next_cost == null || g.treasury < bd.next_cost,
            title: blocked, onclick: () => act(() => guildUpgrade(bd.id), { after: reloadAll, ok: `${bd.name} yükseltildi.` }) },
            bd.next_cost == null ? (blocked || 'Yükseltilemez') : `Yükselt · ${nf.format(bd.next_cost)} altın`))
      })),
      h('div', { class: 'two-col' },
        h('div', { class: 'frame stack' },
          h('h3', null, 'Kasaya Bağış'),
          h('p', { class: 'muted small' }, `Altınını bağışlarsan kasaya geçer (cüzdanında ${nf.format(ov.my_gold)}). Binalar kasadaki altınla yükseltilir.`),
          h('form', { class: 'row', onsubmit: (ev) => { ev.preventDefault(); act(() => guildDeposit(Number(amount.value)), { after: reloadAll, ok: 'Bağışın kasaya geçti.' }) } },
            amount, h('button', { type: 'submit', class: 'primary', disabled: busy }, 'Bağışla'))),
        can ? h('div', { class: 'frame stack' },
          h('h3', null, 'Cemiyet Bildirisi'),
          desc,
          h('button', { class: 'small', disabled: busy, onclick: () => act(() => guildUpdate(desc.value.trim(), null), { after: reloadAll, ok: 'Bildiri güncellendi.' }) }, 'Kaydet'))
          : h('div', { class: 'frame' }, h('h3', null, 'Bildiri'), h('p', { class: 'muted serif' }, g.description || 'Henüz bir bildiri yok.'))),
      ov.ledger.length > 0 && h('div', { class: 'frame' },
        h('h3', null, 'Kasa Defteri'),
        h('table', { class: 'lb' },
          h('thead', null, h('tr', null, h('th', null, 'Tarih'), h('th', null, 'İşlem'), h('th', null, 'Kim'), h('th', { class: 'num' }, 'Tutar'), h('th', { class: 'num' }, 'Bakiye'))),
          h('tbody', null, ov.ledger.map((l) => h('tr', null,
            h('td', null, when(l.at)), h('td', null, ledgerText(l.reason)), h('td', null, l.actor || '—'),
            h('td', { class: `num ${l.delta >= 0 ? 'good' : 'bad'}` }, `${l.delta >= 0 ? '+' : '−'}${nf.format(Math.abs(l.delta))}`), h('td', { class: 'num' }, nf.format(l.balance)))))))
    )
  }

  // --- Üyeler & Yönetim -----------------------------------------------------------------------------------
  function membersTab() {
    const g = ov.guild
    const mine = ov.my_rank
    const isUstat = mine === 'ustat'
    const can = rankAtLeast(mine, 'kahya')
    const pick = h('select', { 'aria-label': 'Diplomasi konusu' },
      h('option', { value: '' }, topics == null ? 'Yükleniyor…' : topics.length ? 'Bir konu seç…' : 'Üyelerin açtığı konu yok'),
      (topics || []).map((t) => h('option', { value: t.id }, `${t.title} — ${t.author}`)))
    const manual = h('input', { type: 'text', placeholder: 'ya da konu bağlantısı / kimliği yapıştır', 'aria-label': 'Konu bağlantısı' })
    const link = (id) => act(() => guildLinkTopic(id), { after: reloadAll, ok: id ? 'Diplomasi konusu bağlandı.' : 'Konu bağlantısı kaldırıldı.' })
    return h('div', { class: 'stack' },
      can && ov.applications.length > 0 && h('div', { class: 'frame stack' },
        h('h3', null, `Başvurular (${ov.applications.length})`),
        ov.applications.map((a) => h('div', { class: 'row between' },
          h('div', null, h('strong', null, a.name), h('span', { class: 'muted small' }, ` · ${className(a.class)} Sv. ${a.level}${a.message ? ` · “${a.message}”` : ''}`)),
          h('div', { class: 'row' },
            h('button', { class: 'small primary', disabled: busy || g.members >= g.capacity, onclick: () => act(() => guildDecide(a.char_id, true), { after: reloadAll, ok: `${a.name} cemiyete katıldı.` }) }, 'Kabul'),
            h('button', { class: 'small', disabled: busy, onclick: () => act(() => guildDecide(a.char_id, false), { after: reloadAll }) }, 'Reddet'))))),
      h('div', { class: 'frame stack' },
        h('h3', null, `Üyeler (${g.members} / ${g.capacity})`),
        h('p', { class: 'muted small' }, 'Üstat → Kâhya → Kıdemli → Çırak. Rütbe değişikliği ve Üstatlık devri yalnızca Üstat’tadır; Kâhya ve üstü başvuruları karara bağlar, binaları yükseltir ve savaş ilan eder.'),
        h('table', { class: 'lb' },
          h('thead', null, h('tr', null, h('th', null, 'Üye'), h('th', null, 'Sınıf'), h('th', { class: 'num' }, 'Sv.'), h('th', null, 'Rütbe'), h('th', null, ''))),
          h('tbody', null, ov.members.map((m) => {
            const me = m.char_id === character.id
            const canKick = !me && RANKS.indexOf(m.rank) < RANKS.indexOf(mine) && can
            const sel = isUstat && !me ? h('select', { 'aria-label': `${m.name} rütbesi`, disabled: busy, onchange: async (ev) => {
              const r = ev.target.value
              if (r === 'ustat' && !await confirmPanel('Üstatlığı devret', `Üstatlığı ${m.name} adlı üyeye devredeceksin.`, 'Devret')) { ev.target.value = m.rank; return }
              act(() => guildSetRank(m.char_id, r), { after: reloadAll, ok: `${m.name} artık ${RANK_TR[r]}.` })
            } }, RANKS.map((r) => h('option', { value: r, selected: r === m.rank }, RANK_TR[r]))) : null
            return h('tr', { class: me ? 'me' : '' },
              h('td', null, m.name), h('td', null, className(m.class)), h('td', { class: 'num' }, m.level),
              h('td', null, sel || h('span', { class: `chip ${RANK_CLS[m.rank]}` }, RANK_TR[m.rank])),
              h('td', null, canKick && h('button', { class: 'small ghost', disabled: busy, onclick: async () => await confirmPanel('Üyeyi çıkar', `${m.name} cemiyetten çıkarılsın mı?`, 'Çıkar') && act(() => guildKick(m.char_id), { after: reloadAll, ok: `${m.name} çıkarıldı.` }) }, 'Çıkar')))
          }))),
        h('div', null, h('button', { class: 'small ghost', disabled: busy, onclick: async () => await confirmPanel('Cemiyetten ayrıl', isUstat && g.members > 1 ? 'Cemiyetten ayrılırsan Üstatlık en kıdemli üyeye geçer. Ayrılsın mısın?' : 'Cemiyetten ayrılmak istiyor musun?', 'Ayrıl') && act(() => guildLeave(), { after: reloadAll, ok: 'Cemiyetten ayrıldın.' }) }, 'Cemiyetten ayrıl'))),
      h('div', { class: 'frame stack' },
        h('h3', null, 'Diplomasi Konusu · malikaneforum.tr'),
        h('p', { class: 'muted small' }, 'Cemiyetin forumdaki diplomasi konusu. Büyük Cemiyet Savaşı sonuçları Şehir Tellalı tarafından forumda ilan edilir ve bu konuya da özet düşer.'),
        g.forum_topic ? h('div', { class: 'row between' }, h('span', null, h('span', { class: 'chip brass' }, 'Bağlı'), ' ', g.forum_topic.title),
          can && h('button', { class: 'small ghost', disabled: busy, onclick: () => link(null) }, 'Bağı kaldır'))
          : h('p', { class: 'muted' }, 'Henüz bir konu bağlanmadı.'),
        can && h('div', { class: 'stack' },
          h('div', { class: 'row' }, pick, h('button', { class: 'small', disabled: busy, onclick: () => pick.value && link(pick.value) }, 'Bağla')),
          h('div', { class: 'row' }, manual, h('button', { class: 'small', disabled: busy, onclick: () => { const m = TOPIC_ID.exec(manual.value); if (!m) { err = 'Geçerli bir konu bağlantısı ya da kimliği gir.'; return draw() } link(m[0]) } }, 'Bağla')))))
  }

  // --- Cemiyet Baskını ------------------------------------------------------------------------------------
  async function attackRaid() {
    if (busy) return
    busy = true
    err = null
    draw()
    try {
      const resp = await battle({ action: 'start', kind: 'baskin', ref: raid.raid.id, mode: 'gambit' })
      onBattle(resp, `Cemiyet Baskını · Kat ${raid.raid.floor}`)
    } catch (e) {
      err = errorText(e)
      busy = false
      try { raid = await guildRaidOverview() } catch { /* eski değerler kalsın */ }
      draw()
    }
  }

  function raidTab() {
    if (!raid) return h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Baskın kapısı açılıyor…'))
    const r = raid.raid
    if (!r) return h('p', { class: 'notice' }, raid.reason || 'Bu hafta açık bir baskın yok.')
    const pct = r.max_hp ? Math.max(0, Math.min(100, (r.hp / r.max_hp) * 100)) : 0
    return h('div', { class: 'stack' },
      h('details', { class: 'rules' }, h('summary', null, 'Baskın takvimi ve ödüller'),
        h('p', { class: 'muted serif' }, `Her hafta cemiyetin ortak bir zindanına inilir (${r.max_floor} kat; Savaş Odası seviyesiyle artar). Üyeler sırayla vurur; katın ortak canı sıfırlanınca bir sonraki kata geçilir. Kat ödülü kasaya ve vuranlara dağılır. Hafta sonu: `, until(r.ends_at, 'bitti'), `.`)),
      h('div', { class: 'frame arena-now' },
        h('div', { class: 'row between' },
          h('div', null, h('div', { class: 'muted small' }, 'Kat'), h('div', { class: 'big' }, r.done ? `${r.max_floor} / ${r.max_floor} ✓` : `${r.floor} / ${r.max_floor}`)),
          h('div', null, h('div', { class: 'muted small' }, 'Kat Muhafızı'), h('div', { class: 'big' }, r.done ? '—' : r.boss)),
          h('div', null, h('div', { class: 'muted small' }, 'Benim hasarım'), h('div', { class: 'big' }, nf.format(raid.mine.damage)), h('div', { class: 'muted small' }, `${raid.mine.hits} vuruş`)),
          h('div', null, h('div', { class: 'muted small' }, 'Bugünkü hak'), h('div', { class: 'big' }, `${Math.max(0, raid.mine.daily_cap - raid.mine.hits_today)} / ${raid.mine.daily_cap}`))),
        h('div', { class: 'bar hp', role: 'progressbar', 'aria-label': 'Kat muhafızının canı', 'aria-valuenow': r.hp, 'aria-valuemax': r.max_hp }, h('i', { style: { width: `${pct}%` } })),
        h('div', { class: 'muted small' }, r.done ? 'Bu haftaki baskın tamamlandı. Yeni baskın Pazartesi açılır.' : `Muhafızın kalan canı: ${nf.format(r.hp)} / ${nf.format(r.max_hp)}`),
        h('div', { class: 'row' },
          h('button', { class: 'primary', disabled: busy || !raid.can_attack || !!open, title: raid.reason || (open ? 'Önce açık savaşını bitir.' : ''), onclick: attackRaid },
            busy ? [h('span', { class: 'spinner' }), 'Baskın…'] : `Baskına Katıl · ${raid.mine.energy_cost} enerji`),
          (raid.reason || open) && h('span', { class: 'muted small' }, open ? 'Önce açık savaşını bitir.' : raid.reason))),
      r.cleared?.length > 0 && h('div', { class: 'frame' }, h('h3', null, 'Temizlenen Katlar'),
        h('div', { class: 'chips' }, r.cleared.map((c) => h('span', { class: 'chip good', title: `${when(c.at)} · son vuruş: ${c.by}` }, `Kat ${c.floor} · +${nf.format(c.gold)} altın`)))),
      h('div', { class: 'frame' }, h('h3', null, 'Bu Haftanın Vuranları'),
        raid.leaderboard.length === 0 ? h('p', { class: 'muted' }, 'Henüz kimse vurmadı.')
          : h('table', { class: 'lb' },
            h('thead', null, h('tr', null, h('th', null, '#'), h('th', null, 'Savaşçı'), h('th', { class: 'num' }, 'Hasar'), h('th', { class: 'num' }, 'Vuruş'))),
            h('tbody', null, raid.leaderboard.map((x, i) => h('tr', { class: x.name === character.name ? 'me' : '' },
              h('td', null, i + 1), h('td', null, x.name, h('span', { class: 'muted small' }, ` · ${className(x.class)}`)),
              h('td', { class: 'num' }, nf.format(x.damage)), h('td', { class: 'num' }, x.hits))))))
    )
  }

  // --- Cemiyet Savaşları ----------------------------------------------------------------------------------
  async function runWar() {
    if (busy) return
    busy = true
    err = null
    draw()
    try {
      let r = await battle({ action: 'war', war_id: war.war.id })
      for (let i = 0; i < 3 && !r.done; i++) r = await battle({ action: 'war', war_id: war.war.id }) // 40 maçtan uzunsa sürdür
      note = r.done ? 'Savaş zinciri çözüldü.' : 'Savaş sürüyor; birazdan tekrar dene.'
    } catch (e) {
      err = errorText(e)
    }
    try { war = await guildWarOverview() } catch { /* eski görünüm */ }
    busy = false
    draw()
  }

  async function toggleMatch(m) {
    if (openMatch?.id === m.id) { openMatch = null; return draw() }
    openMatch = { id: m.id, data: null }
    draw()
    try { openMatch.data = await guildWarMatchLog(m.id) } catch (e) { err = errorText(e); openMatch = null }
    draw()
  }

  function rosterCol(title, tag, list, guildId) {
    const fighters = list.filter((x) => x.guild_id === guildId)
    return h('div', { class: 'frame stack' },
      h('h3', null, title, h('span', { class: 'muted small' }, ` [${tag}] · ${fighters.length} savaşçı`)),
      fighters.length === 0 ? h('p', { class: 'muted small' }, 'Henüz kadroya yazılan yok.')
        : h('ol', { class: 'small' }, fighters.map((x) => h('li', { class: x.char_id === character.id ? 'me' : '' }, `${x.name} · ${className(x.class)} Sv. ${x.level}`))))
  }

  function warTab() {
    if (!war) return h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Savaş odası hazırlanıyor…'))
    const w = war.war
    const can = rankAtLeast(war.my_rank, 'kahya')
    const active = w && (w.status === 'hazirlik' || w.status === 'suruyor')
    const target = h('select', { 'aria-label': 'Hedef cemiyet' }, war.targets.map((t) => h('option', { value: t.id, disabled: t.busy }, `${t.name} [${t.tag}] · ${t.members} üye${t.busy ? ' · savaşta' : ''}`)))
    const started = w && new Date(w.starts_at).getTime() <= Date.now()
    return h('div', { class: 'stack' },
      h('details', { class: 'rules' }, h('summary', null, 'Hazırlık ve eleme kuralları'),
        h('p', { class: 'muted serif' }, `Savaş ilan edilince ${war.prep_hours} saatlik hazırlık başlar; üyeler kadroya yazılır (en çok ${war.roster_cap}). Süre dolunca iki taraf seviyesi düşükten yükseğe sıralanır ve Taktik Planlarıyla d20 eleme zinciri oynanır: kazanan kalan canıyla sonraki rakibe çıkar. Tüm günlük arşivlenir; galip kasaya ödül alır ve sonuç forumda ilan edilir.`)),
      active ? h('div', { class: 'frame arena-now' },
        h('div', { class: 'row between' },
          h('h2', null, `${w.attacker.name} ⚔ ${w.defender.name}`),
          h('span', { class: `chip ${w.status === 'suruyor' ? 'bad' : 'brass'}` }, STATUS_TR[w.status])),
        h('div', { class: 'row between' },
          started ? h('span', null, w.status === 'suruyor' ? 'Zincir sürüyor.' : 'Hazırlık bitti.') : h('span', null, 'Savaş başlıyor: ', until(w.starts_at, 'şimdi')),
          h('span', { class: 'muted small' }, `Skor: ${w.summary.wins_a} – ${w.summary.wins_d} (saldıran – savunan)`)),
        h('div', { class: 'row' },
          !started && war.savas_odasi >= 1 && (war.joined
            ? h('button', { class: 'small', disabled: busy, onclick: () => act(() => guildWarLeave(), { after: reloadAll, ok: 'Kadrodan ayrıldın.' }) }, 'Kadrodan ayrıl')
            : h('button', { class: 'primary small', disabled: busy, onclick: () => act(() => guildWarJoin(), { after: reloadAll, ok: 'Savaş kadrosuna yazıldın.' }) }, 'Kadroya Katıl')),
          !started && war.savas_odasi < 1 && h('span', { class: 'muted small' }, 'Katılmak için Savaş Odası Sv.1 gerekir.'),
          started && h('button', { class: 'primary', disabled: busy, onclick: runWar }, busy ? [h('span', { class: 'spinner' }), 'Zincir oynanıyor…'] : w.status === 'suruyor' ? 'Zinciri Sürdür' : 'Savaşı Başlat')))
        : can ? h('div', { class: 'frame stack' },
          h('h3', null, 'Savaş İlan Et'),
          war.savas_odasi < 1 ? h('p', { class: 'muted' }, 'Savaş ilan etmek için Savaş Odası Sv.1 gerekir.')
            : war.targets.length === 0 ? h('p', { class: 'muted' }, 'Meydan okunacak başka cemiyet yok.')
              : h('div', { class: 'row' }, target, h('button', { class: 'primary', disabled: busy, onclick: () => act(() => guildWarDeclare(target.value), { after: reloadAll, ok: 'Savaş ilan edildi; hazırlık başladı.' }) }, 'İlan Et')))
          : h('div', { class: 'frame' }, h('p', { class: 'muted' }, 'Şu an etkin bir savaş yok. Savaşı Kâhya ya da Üstat ilan eder.')),
      w && h('div', { class: 'two-col' },
        rosterCol(w.attacker.name, w.attacker.tag, w.roster, w.attacker.id),
        rosterCol(w.defender.name, w.defender.tag, w.roster, w.defender.id)),
      w && w.status === 'bitti' && h('div', { class: 'frame' },
        h('h3', null, 'Sonuç'),
        h('p', null, h('strong', null, (w.winner_guild === w.attacker.id ? w.attacker : w.defender).name), ' galip geldi. ', w.summary.reason || ''),
        w.summary.reward_gold != null && h('div', { class: 'chips' }, h('span', { class: 'chip good' }, `Kasa ödülü +${nf.format(w.summary.reward_gold)} altın`))),
      w && w.matches.length > 0 && h('div', { class: 'frame stack' },
        h('h3', null, 'Eleme Zinciri'),
        w.matches.map((m) => {
          const isOpen = openMatch?.id === m.id
          return h('div', { class: `duel${isOpen ? ' open' : ''}` },
            h('div', { class: 'row between' },
              h('div', null, h('strong', null, `${m.round}. maç`), ` · ${m.attacker} (Sv.${m.attacker_level}) ⚔ ${m.defender} (Sv.${m.defender_level})`,
                h('span', { class: 'muted small' }, m.turns ? ` · ${m.turns} tur` : '')),
              h('div', { class: 'chips' },
                m.result ? h('span', { class: `chip ${m.result === 'zafer' ? 'good' : m.result === 'yenilgi' ? 'bad' : ''}` }, `${RESULT_TR[m.result] || m.result}${m.winner ? ` · ${m.winner}` : ''}`) : h('span', { class: 'chip' }, 'Sürüyor'),
                m.result && h('button', { class: 'small', onclick: () => toggleMatch(m) }, isOpen ? 'Günlüğü kapat' : 'Günlüğü oku'))),
            isOpen && (openMatch.data
              ? h('div', { class: 'log', role: 'log' }, openMatch.data.log.map(logLine))
              : h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Günlük açılıyor…'))))
        })),
      war.history.length > 0 && h('div', { class: 'frame' },
        h('h3', null, 'Geçmiş Savaşlar'),
        h('table', { class: 'lb' },
          h('thead', null, h('tr', null, h('th', null, 'Tarih'), h('th', null, 'Taraflar'), h('th', null, 'Galip'))),
          h('tbody', null, war.history.map((x) => h('tr', null, h('td', null, x.finished_at ? when(x.finished_at) : '—'), h('td', null, `${x.attacker} ⚔ ${x.defender}`), h('td', null, x.winner || STATUS_TR[x.status]))))))
    )
  }

  // --- İskelet --------------------------------------------------------------------------------------------
  function draw() {
    let content
    if (err && (!ov || (!inGuild() && !browse) || (inGuild() && ((current === 'baskin' && !raid) || (current === 'savas' && !war))))) {
      content = h('button', { onclick: () => inGuild() ? select(current) : init() }, 'Tekrar dene')
    } else if (ov == null) content = h('div', { class: 'loading' }, h('span', null, h('span', { class: 'spinner' }), 'Konak kapıları açılıyor…'))
    else if (!inGuild()) content = noGuildView()
    else {
      const tabs = tabBar(TABS, current, select)
      const panel = { konak: konakTab, uyeler: membersTab, baskin: raidTab, savas: warTab }[current]()
      content = h('div', { class: 'frame' }, tabs, panel)
    }
    mount(body,
      buildingHeader('Cemiyet Konakları', onMap,
        `${ov?.guild ? ov.guild.name + ' · ' : ''}${nf.format(ov?.my_gold ?? character.gold)} altın`),
      open && h('div', { class: 'frame', style: { borderColor: 'var(--ember)' } },
        h('h2', null, 'Yarım kalmış bir savaşın var'),
        h('p', { class: 'muted' }, 'Açık savaşı bitirmeden baskına çıkamazsın.'),
        h('button', { class: 'primary', onclick: async (ev) => { ev.currentTarget.disabled = true; try { await onResume() } catch (e) { err = errorText(e); draw() } } }, 'Savaşa dön')),
      err && h('div', { class: 'alert', role: 'alert' }, err),
      note && h('div', { class: 'notice', role: 'status' }, note),
      content)
  }

  async function select(id) {
    current = id
    err = null
    note = null
    draw()
    try {
      if (id === 'baskin') raid = await guildRaidOverview()
      if (id === 'savas') war = await guildWarOverview()
      if (id === 'uyeler' && rankAtLeast(ov.my_rank, 'kahya')) topics = await guildTopicCandidates()
    } catch (e) {
      err = errorText(e)
    }
    draw()
  }

  mount(root, h('div', { class: 'page wide venue guild-hall' }, body))
  async function init() {
    err = null
    draw()
    try {
      ov = await guildOverview()
      if (!inGuild()) browse = await guildBrowse(null, 0)
    } catch (e) {
      err = errorText(e)
      return draw()
    }
    if (inGuild()) await select(current)
    else draw()
  }
  await init()
}
