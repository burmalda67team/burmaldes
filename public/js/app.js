import { $, $$, h, icon, setIcon, setText, setAttr, S, on, emit, prefs, setPref, applyLook, iconButton, button, avatar, drawAvatar, menu, confirmSheet, toast, chime, profile, person, nameOf, mobile, calm, sheet } from './core.js'
import * as net from './net.js'
import * as music from './music.js'
import * as voice from './voice.js'
import * as screens from './screens.js'
import * as chat from './chat.js'
import { musicView, miniPlayer, immersive, floatReaction, mainAction, nowPlaying, canPress, startSheet, activeStream } from './player.js'
import { pressPlayer } from './bridge.js'
import { callsView, callCapsule, floatingScreen, channelList, shareSheet, setNavigate, focusChannel } from './calls.js'
import { peopleView, inviteSheet, drawInvites, knocked, granted, profileCard } from './people.js'
import { homeView, greeting } from './home.js'
import { queueView } from './queue.js'
import { createDeck } from './deck.js'

const SECTIONS = [['home', 'Главная'], ['music', 'Музыка'], ['calls', 'Звонки'], ['chat', 'Чат'], ['people', 'Участники'], ['queue', 'Очередь'], ['settings', 'Настройки']]
const LABELS = Object.fromEntries(SECTIONS)
const SECONDARY = ['people', 'queue', 'settings']
const root = $('#root')
let app, gateEl, invite = '', wantedTrack = null, wantedControl = null

applyLook()

// ---------- navigation ----------
const views = {}
const builders = {
  home: () => homeView(navigate), music: musicView, calls: callsView, people: peopleView, queue: queueView,
  chat: () => h('section', { class: 'view chatview', data: { view: 'chat' } }),
  settings: () => h('section', { class: 'view settings', data: { view: 'settings' } }, h('i', { class: 'sk', style: 'height:220px;width:100%' }))
}
function mount(view) {
  if (views[view]) return views[view]
  const el = views[view] = builders[view]()
  $('.views', app).append(el)
  if (view === 'settings') import('./settings.js').then(m => { const full = m.settingsView({ exit }); el.replaceWith(full); full.hidden = S.view !== 'settings'; views.settings = full }).catch(() => { delete views.settings; el.remove(); toast('Не удалось открыть настройки. Повторите попытку.', { icon: 'offline', tone: 'bad' }) })
  return el
}
export function navigate(view, id) {
  if (!LABELS[view] || !app) return
  const changed = S.view !== view, el = mount(view), order = v => SECTIONS.findIndex(s => s[0] === v), dir = Math.sign(order(view) - order(S.view))
  if (id && view === 'calls') focusChannel(id)
  S.view = view; app.dataset.view = view
  for (const [k, v] of Object.entries(views)) v.hidden = k !== view
  placeChat()
  if (id && view === 'chat') chat.openChannel(id)
  if (changed) {
    $('.views', app).scrollTop = 0
    if (!calm()) el.animate([{ opacity: 0, transform: `translateY(${dir < 0 ? -10 : 10}px)` }, { opacity: 1, transform: 'none' }], { duration: 340, easing: 'cubic-bezier(.2,.85,.25,1)' })
    sessionStorage.volnaView = view
  }
  emit('view')
}
setNavigate(navigate)
on('navigate', navigate)
on('openchat', () => { if (mobile.matches) navigate('chat'); else if (S.view !== 'chat') setPref('dock', true) })
on('closechat', () => setPref('dock', false))

// There is a single chat instance: it moves between its section and the side panel.
function placeChat() {
  if (!app) return
  const side = prefs.dock && !mobile.matches && S.view !== 'chat', target = S.view === 'chat' ? views.chat : side ? $('.dock', app) : null, node = chat.chatRoot()
  app.classList.toggle('docked', side); $('.dock', app).inert = !side
  if (target && node.parentNode !== target) { target.append(node); requestAnimationFrame(() => chat.shown(side)) }
  else if (target) chat.connectionChanged()
}
on('pref', k => { if (k === 'dock') { placeChat(); emit('view') } if (k === 'sidebar') layout() })

// ---------- shell ----------
function pillFor(box, find) {
  const pill = h('i', { class: 'navpill', 'aria-hidden': 'true' })
  box.prepend(pill)
  const move = () => {
    const b = find()
    if (!b?.offsetParent) return
    pill.style.cssText = `width:${b.offsetWidth}px;height:${b.offsetHeight}px;transform:translate(${b.offsetLeft}px,${b.offsetTop}px)`
    if (!pill.dataset.on) requestAnimationFrame(() => requestAnimationFrame(() => { pill.dataset.on = '1' }))
  }
  on('view', move); new ResizeObserver(move).observe(box)
  return move
}
function navButton(view, short) {
  const b = h('button', { class: 'nav-b', data: { v: view, tip: short ? undefined : LABELS[view] }, onclick: () => navigate(view) }, icon(view, short ? 22 : 20), h('span', { class: 'nav-t' }, LABELS[view]), h('em', { hidden: true }))
  if (short) delete b.dataset.tip
  return b
}
function paintNav(box) {
  const u = chat.unread(), inVoice = S.people.filter(p => p.voice).length, queue = S.songs.filter(s => !s.done).length
  const badge = { chat: [u.n, u.m > 0], calls: [inVoice, false, true], queue: [queue, false, true] }
  for (const b of $$('.nav-b', box)) {
    const v = b.dataset.v, here = v === S.view || (v === 'more' && SECONDARY.includes(S.view)), em = $('em', b)
    here ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')
    const [n, hot, calmly] = badge[v] || [0]
    em.hidden = !n; setText(em, n > 99 ? '99+' : n || ''); em.className = hot ? 'hot' : calmly ? 'calm' : ''
    setAttr(b, 'aria-label', LABELS[v] ? LABELS[v] + (n ? ', ' + n : '') : 'Ещё')
  }
}
const sidebarRail = () => !mobile.matches && (!prefs.sidebar || innerWidth < 1100)
function layout() { app?.classList.toggle('rail', sidebarRail()) }

function sidebar() {
  const nav = h('nav', { class: 'nav', 'aria-label': 'Разделы' }, SECTIONS.map(([v]) => navButton(v)))
  pillFor(nav, () => $(`[data-v=${S.view}]`, nav))
  const face = h('span', { class: 'presence' }, avatar(S.id, 34)), name = h('b', { class: 'ell' }), sub = h('small', { class: 'ell' })
  const meBtn = h('button', { class: 'me', 'aria-label': 'Мой профиль и быстрые настройки', onclick: e => meMenu(e.currentTarget) }, face, h('span', { class: 'grow' }, name, sub), icon('more', 18))
  const voiceBox = h('div', { class: 'side-voice' }, h('h4', null, 'Сейчас в звонках'), channelList(true))
  const paint = () => {
    paintNav(nav)
    const p = profile(S.id)
    $('.av', face).dataset.uid = S.id; drawAvatar($('.av', face), prefs.name)
    setText(name, nameOf(S.id, prefs.name)); setText(sub, prefs.dnd ? 'Не беспокоить' : p?.status || (S.host ? 'Ведущий' : S.connected ? 'В сети' : 'Нет связи'))
    face.classList.toggle('dnd', prefs.dnd); face.classList.toggle('off', !S.connected)
    voiceBox.hidden = !S.people.some(p => p.voice)
  }
  on('view state unread songs profiles connection', paint); on('pref', k => { if (k === 'dnd') paint() }); paint()
  return h('aside', { class: 'sidebar' },
    h('div', { class: 'side-top' }, h('a', { class: 'brand', href: '/', 'aria-label': 'Volna, на главную', onclick: e => { e.preventDefault(); navigate('home') } }, logo(), h('span', null, 'volna')), iconButton('sidebar', 'Свернуть боковую панель', () => setPref('sidebar', !prefs.sidebar), 'collapse')),
    nav, voiceBox, h('div', { class: 'grow' }), meBtn)
}
export function logo() { return h('span', { class: 'logo', html: '<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18.5" class="lg-d"/><circle cx="20" cy="20" r="13.5" class="lg-g"/><path d="M8.5 20c2.9-6.4 5.8-6.4 8.6 0s5.7 6.4 8.6 0 4-5.6 5.8-3.6" class="lg-w"/></svg>' }) }

function meMenu(anchor) {
  const p = profile(S.id)
  menu(anchor, [
    { icon: 'user', label: 'Мой профиль', run: () => profileCard(anchor, S.id) },
    { icon: prefs.dnd ? 'bell' : 'bellOff', label: 'Не беспокоить', checked: prefs.dnd, run: () => { setPref('dnd', !prefs.dnd); if (p) net.command('profile', { name: p.name, status: p.status, color: p.color, dnd: prefs.dnd }) } },
    { icon: document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', label: document.documentElement.dataset.theme === 'dark' ? 'Светлая тема' : 'Тёмная тема', run: flipTheme },
    '-',
    { icon: 'settings', label: 'Настройки', run: () => navigate('settings') },
    { icon: 'exit', label: 'Выйти из комнаты', danger: true, run: exit }
  ])
}
function flipTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
  if (!document.startViewTransition || calm()) return setPref('theme', next)
  document.startViewTransition(() => setPref('theme', next))
}

function bottomNav() {
  const more = h('button', { class: 'nav-b', data: { v: 'more' }, 'aria-haspopup': 'menu', onclick: () => menu(more, [
    ...SECONDARY.map(v => ({ icon: v, label: LABELS[v], checked: S.view === v, hint: v === 'people' ? String(S.people.length) : v === 'queue' ? String(S.songs.filter(s => !s.done).length || '') : '', run: () => navigate(v) })),
    '-', { icon: 'invite', label: 'Пригласить', run: () => inviteSheet() }, { icon: 'exit', label: 'Выйти из комнаты', danger: true, run: exit }
  ]) }, icon('more', 22), h('span', { class: 'nav-t' }, 'Ещё'), h('em', { hidden: true }))
  const bar = h('nav', { class: 'bottomnav', 'aria-label': 'Разделы' }, ['home', 'music', 'calls', 'chat'].map(v => navButton(v, true)), more)
  pillFor(bar, () => $(`[data-v=${SECONDARY.includes(S.view) ? 'more' : S.view}]`, bar))
  const paint = () => paintNav(bar)
  on('view state unread songs', paint); paint()
  return bar
}

function header() {
  const title = h('h1', { class: 'ell' }), off = h('div', { class: 'pill offline', role: 'status', hidden: true }, h('i', { class: 'spin' }), h('span'))
  const dock = h('button', { class: 'ib dock-b', 'aria-label': 'Чат сбоку', data: { tip: 'Чат сбоку' }, onclick: () => setPref('dock', !prefs.dock) }, icon('dock'), h('em', { hidden: true }))
  const find = h('button', { class: 'finder', 'aria-label': 'Поиск и команды', onclick: palette }, icon('search', 16), h('span', null, 'Поиск и команды'), h('kbd', null, 'Ctrl K'))
  const el = h('header', { class: 'top' }, h('span', { class: 'top-logo' }, logo()), title, h('div', { class: 'grow' }), off, find, iconButton('invite', 'Пригласить', () => inviteSheet(), 'inv'), dock)
  const paint = () => {
    setText(title, S.view === 'home' ? greeting() : LABELS[S.view])
    off.hidden = S.connected; setText($('span', off), navigator.onLine === false ? 'Нет интернета' : net.attempts() > 1 ? 'Восстанавливаем связь' : 'Подключаемся')
    dock.classList.toggle('on', prefs.dock && S.view !== 'chat'); setAttr(dock, 'aria-pressed', prefs.dock); dock.hidden = S.view === 'chat'
    const { n } = chat.unread(), em = $('em', dock); em.hidden = !n || prefs.dock; setText(em, n || '')
  }
  on('view connection unread profiles minute', paint); paint()
  return el
}

function build() {
  const player = miniPlayer(navigate), call = callCapsule(), caps = h('div', { class: 'capsules' }, player, call)
  app = h('div', { class: 'app' })
  app.append(sidebar(), h('main', null, header(), h('div', { class: 'views' }), floatingScreen(), h('div', { class: 'under' }, caps), bottomNav()), h('aside', { class: 'dock', 'aria-label': 'Чат' }))
  const paint = () => { player.hidden = S.view === 'music' || (S.view === 'home' && !S.mode && !music.active()) }
  on('view music state', paint); paint()
  const shell = app
  new ResizeObserver(([e]) => shell.style.setProperty('--cap', (e.contentRect.height ? Math.round(e.contentRect.height) + (mobile.matches ? 20 : 28) : 0) + 'px')).observe(caps)
  root.replaceChildren(app); gateEl = null; layout()
}
addEventListener('resize', layout)
mobile.addEventListener('change', () => { placeChat(); emit('view') })

function skeleton() {
  root.replaceChildren(h('div', { class: 'app loading' + (sidebarRail() ? ' rail' : ''), 'aria-busy': 'true', 'aria-label': 'Загружаем комнату' },
    h('aside', { class: 'sidebar' }, h('div', { class: 'side-top' }, h('span', { class: 'brand' }, logo(), h('span', null, 'volna'))), SECTIONS.map((_, i) => h('i', { class: 'sk', style: `height:36px;width:${88 - i % 3 * 12}%` }))),
    h('main', null, h('header', { class: 'top' }, h('i', { class: 'sk', style: 'width:210px;height:28px' }), h('div', { class: 'grow' }), h('span', { class: 'pill offline' }, h('i', { class: 'spin' }), 'Подключаемся')), h('div', { class: 'views' }, h('div', { class: 'view home' }, [0, 1, 2, 3, 4].map(i => h('i', { class: 'sk panel' + (i ? '' : ' hero') })))))))
}

// ---------- entry ----------
function doorway(body) {
  const deck = createDeck()
  gateEl = h('div', { class: 'gate' }, h('div', { class: 'gate-art', 'aria-hidden': 'true' }, h('div', { class: 'aura' }), h('div', { class: 'plinth bare' }, deck.el)), h('div', { class: 'gate-side' }, h('span', { class: 'brand' }, logo(), h('span', null, 'volna')), body))
  for (const k of Object.keys(views)) delete views[k]
  app = null; S.ready = false; root.replaceChildren(gateEl)
  return deck
}
function entry(message = '') {
  const alias = h('input', { class: 'field', id: 'alias', placeholder: 'Как вас зовут', 'aria-label': 'Ваше имя', autocomplete: 'nickname', maxlength: '24', required: true })
  const code = h('input', { class: 'field', id: 'code', type: 'password', placeholder: 'Код комнаты', 'aria-label': 'Код комнаты', autocomplete: 'current-password', maxlength: '90', required: !invite, hidden: !!invite })
  const problem = h('p', { class: 'problem', role: 'alert' }, message), go = h('button', { class: 'btn primary big', id: 'enter', type: 'submit' }, h('span', null, 'Войти'))
  alias.value = prefs.name
  let deck
  const form = h('form', { class: 'gate-form', onsubmit: async e => {
    e.preventDefault(); setText(problem, ''); go.disabled = true; setText($('span', go), 'Входим'); deck.set(true)
    try {
      setPref('name', alias.value.trim())
      if (!await net.access(invite || code.value.trim())) {
        const wasInvite = !!invite
        deck.set(false)
        if (wasInvite) { clearInvite(); return entry('Приглашение больше не действует. Попросите новое или введите код.') }
        throw Error('Код не подошёл. Проверьте раскладку и регистр.')
      }
      clearInvite(); enter()
    } catch (e) { setText(problem, e instanceof TypeError ? 'Нет связи с сервером. Проверьте интернет.' : e.message); deck.set(false); go.disabled = false; setText($('span', go), 'Войти'); if (!invite) code.select() }
  } }, h('h1', null, invite ? 'Вас пригласили' : 'Слушаем вместе'), h('p', { class: 'muted' }, invite ? 'Напишите имя, под которым вас увидят в комнате. Код не нужен.' : 'Одна комната для музыки, разговоров и экранов. Код нужен один раз, дальше браузер запомнит вас.'), alias, code, go, problem)
  deck = doorway(form)
  ;(alias.value && !invite ? code : alias).focus()
}
function notice(title, text, label, run) {
  doorway(h('div', { class: 'gate-form' }, h('h1', null, title), h('p', { class: 'muted' }, text), button(label, run, { cls: 'primary big' })))
}
function clearInvite() { invite = ''; if (location.hash) history.replaceState(null, '', location.pathname) }
function enter() { skeleton(); net.start() }

// ---------- leaving ----------
function silence() { voice.leave(true); music.cleanup() }
function forget() {
  Object.assign(S, { id: '', host: false, trusted: false, connected: false, ready: false, first: true, people: [], channels: [], texts: [], mode: '', started: 0, track: null, songs: [], votes: new Set(), profiles: new Map(), activity: [] })
  chat.reset()
}
async function exit() {
  if (!await confirmSheet('Выйти из комнаты?', 'Доступ на этом устройстве удалится. Чтобы вернуться, понадобится код или приглашение.', 'Выйти')) return
  silence(); net.stop()
  try { await net.access('logout') } catch { return restart('Сервер не ответил, поэтому доступ на этом устройстве не удалён. Повторите выход позже.') }
  restart()
}
// Views subscribe for the lifetime of the page, so a finished session starts over from a clean one.
function restart(message = '') {
  forget()
  if (message) try { sessionStorage.volnaMessage = message } catch {}
  location.reload()
}
function closed(code, reason) {
  silence(); S.ready = false; S.mode = ''
  for (const d of $$('dialog[open]')) d.close()
  if (code === 4001) return notice('Комната открыта в другой вкладке', 'Чтобы звук не двоился, одновременно работает только одна вкладка.', 'Продолжить здесь', () => location.reload())
  if (code === 4004) return notice('Комната заполнена', 'Сейчас внутри 12 человек. Место освободится, когда кто-нибудь выйдет.', 'Попробовать снова', () => location.reload())
  if (reason === 'refresh' && !sessionStorage.volnaReloaded) { sessionStorage.volnaReloaded = '1'; return location.reload() }
  restart('Доступ на этом устройстве закончился. Войдите ещё раз.')
}

// ---------- incoming ----------
function onState(m) {
  const self = m.people.find(p => p.id === S.id), host = !!self?.host
  if (host !== S.host && host && S.ready && !S.first) toast('Теперь вы ведёте комнату', { icon: 'crown' })
  Object.assign(S, {
    host, trusted: !!self?.trusted, people: m.people.sort((a, b) => a.id < b.id ? -1 : 1),
    channels: m.channels, texts: m.texts, mode: m.mode, started: m.start ? Date.now() - (m.now - m.start) : 0,
    track: m.track, control: m.control || null,
    streams: (m.streams || []).map(s => ({ ...s, start: s.start ? Date.now() - (m.now - s.start) : 0 }))
  })
  music.syncLinks(m); voice.sync(); screens.sync()
  if (music.isPublic() && music.M.localMode === 'tab') {
    const mine = (m.streams || []).find(s => s.uid === S.id)
    if (mine && !mine.track && wantedTrack) net.send({ track: wantedTrack })
    if (mine && !mine.control && wantedControl) sendControl()
  }
  if (!S.ready) {
    S.ready = true; build(); navigate(sessionStorage.volnaView || 'home')
    if (profile(S.id) && !!profile(S.id).dnd !== prefs.dnd) net.command('profile', { ...pick(profile(S.id)), dnd: prefs.dnd })
  }
  S.first = false
  emit('state')
}
const sendControl = () => { if (music.isPublic() && music.M.localMode === 'tab') net.send({ control: wantedControl && { ...wantedControl, shared: prefs.sharedControl } }) }
on('pref', k => { if (k === 'sharedControl') sendControl() })
on('audience', mode => { if (mode === 'public' && music.M.localMode === 'tab') { if (wantedTrack) net.send({ track: wantedTrack }); sendControl() } })
const PRESSED = { prev: 'предыдущий трек', next: 'следующий трек', toggle: 'пауза или продолжение' }
function onPlayer({ player, target, uid, name }) {
  if (music.isPublic() && music.M.localMode === 'tab' && (!target || target === S.id)) pressPlayer(player)
  if (uid !== S.id) toast(name + ': ' + PRESSED[player], { uid, ms: 2500 })
}
const pick = p => ({ name: p.name, status: p.status, color: p.color })
function onRoom(m) {
  if (m.profiles) { S.profiles = new Map(m.profiles.map(p => [p.uid, p])); emit('profiles') }
  if (m.texts) S.texts = m.texts
  if (m.profile) { S.profiles.set(m.profile.uid, m.profile); emit('profiles') }
  if (m.history) { S.activity = m.history; emit('activity') }
  if (m.activity) { S.activity = [...S.activity.slice(-39), m.activity]; emit('activity') }
  if (m.songs) { S.songs = m.songs; S.votes = new Set(m.mine); emit('songs') }
  if (m.removed) { voice.hang(m.removed); if (m.removed !== S.id) screens.sync() }
  if (m.force) voice.forced(m)
  if (m.knock) { chime('knock'); knocked(m.knock, m.channel) }
  if (m.granted) granted(m.granted)
  if (m.invites) drawInvites(m.invites)
  if (m.note) toast(m.note, { icon: 'hand' })
  if (m.created) { focusChannel(m.created); emit('view') }
  if (m.error) { chime('error'); toast(m.error, { icon: 'bolt', tone: 'bad' }) }
  if (m.texts || m.pins || m.page || m.found || m.message || m.update || m.typing || m.createdText || (m.error && m.cid)) chat.receive(m)
}
net.setup({
  hello: () => ({ ...voice.voiceState(), ...music.helloFields(), name: prefs.name }),
  message(m) {
    if (m.type === 'state') return onState(m)
    if (m.room) return onRoom(m.room)
    if (m.signal) return music.signal(m.from, m.signal)
    if (m.call) return voice.signal(m.from, m.call)
    if (m.screen) return screens.signal(m.from, m.screen)
    if ('reaction' in m) return floatReaction(m)
    if (m.player) return onPlayer(m)
    if (m.id) {
      if (S.host !== m.host && (music.M.playing || music.M.output)) music.cleanup()
      S.id = m.id; S.host = m.host
      emit('connection'); if (S.ready) chat.connectionChanged()
    }
  },
  binary: music.relayFrame, closed
})
on('profiles', () => { for (const el of $$('.av[data-uid]')) drawAvatar(el) })
on('connection', () => { if (!S.connected && S.ready) chat.connectionChanged() })

// ---------- title, clocks ----------
function paintTitle() {
  const { n } = chat.unread(), now = (music.M.broadcasting || S.streams.length > 0) && nowPlaying()
  document.title = (n ? '(' + n + ') ' : '') + (now && !now.unnamed ? now.title + ' · Volna' : 'Volna')
}
on('unread state music songs', paintTitle)
let ticks = 0
setInterval(() => { if (document.hidden || !S.ready) return; emit('second'); if (++ticks % 30 === 0) emit('minute') }, 1000)

// ---------- tooltips ----------
const tip = h('div', { id: 'tip', popover: 'manual', role: 'tooltip' })
document.body.append(tip)
let tipTimer, tipFor
function hideTip() { clearTimeout(tipTimer); tipFor = null; if (tip.matches(':popover-open')) tip.hidePopover() }
function showTip(el) {
  if (!el.isConnected || !el.dataset.tip || (el.closest('.nav') && !app?.classList.contains('rail'))) return
  setText(tip, el.dataset.tip); tip.showPopover()
  const r = el.getBoundingClientRect(), w = tip.offsetWidth, hh = tip.offsetHeight, side = !!el.closest('.nav')
  const above = r.top > hh + 14
  tip.style.left = (side ? r.right + 10 : Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2))) + 'px'
  tip.style.top = (side ? r.top + r.height / 2 - hh / 2 : above ? r.top - hh - 8 : r.bottom + 8) + 'px'
}
document.addEventListener('pointerover', e => {
  if (e.pointerType === 'touch') return
  const el = e.target.closest?.('[data-tip]')
  if (el === tipFor) return
  const warm = tip.matches(':popover-open'); hideTip()
  if (el) { tipFor = el; tipTimer = setTimeout(showTip, warm ? 60 : 480, el) }
})
document.addEventListener('focusin', e => { hideTip(); const el = e.target.closest?.('[data-tip]'); if (el?.matches(':focus-visible')) { tipFor = el; tipTimer = setTimeout(showTip, 300, el) } })
document.addEventListener('pointerdown', () => { hideTip(); music.resumeContext() }, true)
addEventListener('scroll', hideTip, true)

// ---------- command palette ----------
function commands() {
  const V = voice.V, list = [
    ...SECTIONS.map(([v, label], i) => ({ icon: v, label, group: 'Раздел', hint: 'Ctrl ' + (i + 1), run: () => navigate(v) })),
    { icon: music.active() ? 'stop' : 'radio', label: music.active() ? (music.M.broadcasting ? 'Остановить свою волну' : 'Перестать слушать') : activeStream() ? 'Слушать эфир' : 'Включить свою волну', group: 'Музыка', run: mainAction },
    ...!music.M.broadcasting ? [{ icon: 'music', label: 'Включить свою волну', group: 'Музыка', run: startSheet }] : [],
    { icon: 'expand', label: 'Полноэкранный плеер', group: 'Музыка', run: immersive },
    ...canPress('next') ? [{ icon: 'forward', label: 'Следующий трек', group: 'Музыка', run: () => music.isLocal() ? pressPlayer('next') : net.send({ player: 'next', to: activeStream()?.uid || '' }) }] : [],
    ...canPress('prev') ? [{ icon: 'prev', label: 'Предыдущий трек', group: 'Музыка', run: () => music.isLocal() ? pressPlayer('prev') : net.send({ player: 'prev', to: activeStream()?.uid || '' }) }] : [],
    ...canPress('toggle') ? [{ icon: activeStream()?.control?.paused ? 'play' : 'pause', label: activeStream()?.control?.paused ? 'Продолжить музыку' : 'Поставить музыку на паузу', group: 'Музыка', run: () => music.isLocal() ? pressPlayer('toggle') : net.send({ player: 'toggle', to: activeStream()?.uid || '' }) }] : [],
    { icon: 'plus', label: 'Предложить трек', group: 'Очередь', run: () => { navigate('queue'); requestAnimationFrame(() => $('.qform .field', app)?.focus()) } }
  ]
  if (V.mic) list.push(
    { icon: V.muted ? 'mic' : 'micOff', label: V.muted ? 'Включить микрофон' : 'Выключить микрофон', group: 'Звонок', run: voice.toggleMic },
    { icon: 'head', label: V.deaf ? 'Включить звук звонка' : 'Отключить звук звонка', group: 'Звонок', run: voice.toggleDeaf },
    screens.canShare() && { icon: 'screen', label: screens.X.capture ? 'Настроить показ экрана' : 'Показать экран', group: 'Звонок', run: shareSheet },
    { icon: 'phoneOff', label: 'Выйти из звонка', group: 'Звонок', run: () => voice.leave() })
  for (const c of S.channels) if (!V.mic || V.channel !== c.id) list.push({ icon: c.locked ? 'lock' : 'phone', label: (V.mic ? 'Перейти в «' : 'Войти в «') + c.name + '»', group: 'Голосовой канал', run: () => { navigate('calls', c.id); voice.join(c.id) } })
  for (const t of S.texts) list.push({ icon: 'hash', label: t.name, group: 'Чат', run: () => navigate('chat', t.id) })
  for (const p of S.people) if (p.id !== S.id) list.push({ icon: 'user', label: p.name, group: 'Участник', run: () => profileCard(null, p.id) })
  list.push(
    { icon: 'invite', label: 'Пригласить друга', group: 'Комната', run: () => inviteSheet() },
    { icon: prefs.dnd ? 'bell' : 'bellOff', label: prefs.dnd ? 'Выключить «Не беспокоить»' : 'Не беспокоить', group: 'Профиль', run: () => { setPref('dnd', !prefs.dnd); const p = profile(S.id); if (p) net.command('profile', { ...pick(p), dnd: prefs.dnd }) } },
    { icon: 'sun', label: 'Сменить тему', group: 'Оформление', run: flipTheme })
  return list.filter(Boolean)
}
function palette() {
  if (!S.ready || $('dialog.palette[open]')) return
  const all = commands(), input = h('input', { type: 'text', placeholder: 'Найти раздел, канал, человека или действие', 'aria-label': 'Поиск и команды', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'pal-list' }), list = h('div', { class: 'pal-list', id: 'pal-list', role: 'listbox' })
  const dlg = h('dialog', { class: 'palette', 'aria-label': 'Поиск и команды' }, h('div', { class: 'pal-top' }, icon('search', 18), input), list)
  let shown = [], at = 0
  const run = c => { dlg.close(); requestAnimationFrame(() => c.run()) }
  const mark = () => { [...list.children].forEach((el, i) => setAttr(el, 'aria-selected', i === at)); list.children[at]?.scrollIntoView({ block: 'nearest' }) }
  const draw = () => {
    const q = input.value.trim().toLowerCase()
    shown = all.filter(c => !q || (c.label + ' ' + c.group).toLowerCase().includes(q)).slice(0, 40); at = 0
    list.replaceChildren(...(shown.length ? shown.map((c, i) => h('button', { class: 'mi', role: 'option', tabindex: '-1', onclick: () => run(c), onpointermove: () => { if (at !== i) { at = i; mark() } } }, icon(c.icon, 18), h('span', { class: 'grow ell' }, c.label), h('small', null, c.hint || c.group))) : [h('p', { class: 'muted pad' }, 'Ничего не нашлось.')]))
    if (shown.length) mark()
  }
  input.oninput = draw
  input.onkeydown = e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % (shown.length || 1); mark() }
    if (e.key === 'Enter' && shown[at]) { e.preventDefault(); run(shown[at]) }
  }
  dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close() })
  dlg.addEventListener('close', () => setTimeout(() => dlg.remove(), 250))
  document.body.append(dlg); dlg.showModal(); draw(); input.focus()
}

// ---------- hotkeys ----------
const typing = e => e.target.closest?.('input:not([type=range]), textarea, [contenteditable]')
addEventListener('keydown', e => {
  if (!S.ready) return
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
    if (e.code === 'KeyK') { e.preventDefault(); return palette() }
    const n = /^Digit([1-7])$/.exec(e.code)?.[1]
    if (n) { e.preventDefault(); return navigate(SECTIONS[n - 1][0]) }
    return
  }
  if (e.altKey || e.ctrlKey || e.metaKey || typing(e) || $('dialog[open]:not(.immersive)')) return
  const k = prefs.keys, code = e.code
  if (code === k.ptt && prefs.ptt && voice.V.mic) { e.preventDefault(); return voice.talk(true) }
  if (e.repeat) return
  const run = { [k.mic]: voice.toggleMic, [k.deaf]: voice.toggleDeaf, [k.chat]: () => mobile.matches || S.view === 'chat' ? navigate('chat') : setPref('dock', !prefs.dock), [k.listen]: mainAction, [k.full]: immersive }[code]
  if (run) { e.preventDefault(); run() }
})
addEventListener('keyup', e => { if (e.code === prefs.keys.ptt && voice.V.held) { e.preventDefault(); voice.talk(false) } })

// ---------- phones: on-screen keyboard ----------
const vv = window.visualViewport
function keyboard() {
  const up = mobile.matches && matchMedia('(hover: none)').matches && !!document.activeElement?.matches('textarea, input:not([type=range]):not([type=file])')
  document.body.classList.toggle('kbd', up)
  document.documentElement.style.setProperty('--vh', mobile.matches && vv && Math.abs(vv.height - innerHeight) > 40 ? vv.height + 'px' : '100dvh')
}
vv?.addEventListener('resize', keyboard)
document.addEventListener('focusin', keyboard); document.addEventListener('focusout', () => setTimeout(keyboard, 60))

// ---------- companion extension ----------
addEventListener('message', e => {
  if (e.source !== window || e.origin !== location.origin || e.data?.source !== 'volna-companion') return
  const t = e.data.track, text = v => typeof v === 'string' ? v.slice(0, 200) : ''
  wantedTrack = t && text(t.title) ? { title: text(t.title), artist: text(t.artist), art: text(t.art) } : null
  const c = e.data.control
  wantedControl = c && Array.isArray(c.ops) ? { ops: c.ops, paused: !!c.paused } : null
  music.setLocalMeta(wantedTrack, wantedControl)
  if (music.isPublic() && music.M.localMode === 'tab') { net.send({ track: wantedTrack }); sendControl() }
})

// ---------- lifecycle ----------
addEventListener('beforeunload', e => { if (music.isPublic() && music.M.localMode === 'tab') e.preventDefault() })
addEventListener('pagehide', () => { silence(); net.stop() })
addEventListener('pageshow', e => { if (e.persisted) location.reload() })

async function boot() {
  const m = location.hash.match(/^#invite=([a-f0-9-]{36})$/)
  try {
    if (m) {
      // An already admitted device keeps its identity instead of spending the link again.
      if (await net.access()) { clearInvite(); return enter() }
      invite = 'invite:' + m[1]
      return entry()
    }
    if (await net.access()) enter()
    else entry(sessionStorage.volnaMessage || '')
    delete sessionStorage.volnaMessage
  } catch { notice('Не удалось подключиться', 'Сервер не ответил. Проверьте интернет и попробуйте ещё раз.', 'Повторить', boot) }
}
boot()

window.volna = { S, prefs, setPref, music, voice, screens, nav: navigate, emit }
