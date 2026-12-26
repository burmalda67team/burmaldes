import { $, h, icon, setIcon, setText, setAttr, S, on, prefs, setPref, iconButton, button, slider, segmented, avatar, stack, confirmSheet, menu, hostPerson, nameOf, elapsed, plural, calm } from './core.js'
import { M, begin, stop, active, reconnectingGuests } from './music.js'
import { send } from './net.js'
import { createDeck, createMini, createViz } from './deck.js'

export const REACTIONS = ['🔥', '❤️', '😍', '👏', '⚡', '🫶']

// What is on air. Titles come only from the host's tab metadata or from a queue mark; nothing is guessed.
export function nowPlaying() {
  const host = hostPerson(), marked = S.songs.find(s => !s.done && s.state === 'now')
  if (!S.mode) return { title: 'Сейчас тихо', artist: host ? (S.host ? 'Вы ведёте комнату. Начните эфир, когда будете готовы.' : 'Ждём, когда ' + host.name + ' включит музыку') : 'Ведущего пока нет', art: '', source: '', idle: true }
  if (S.mode === 'demo') return { title: 'Тест звука', artist: 'Проверочная мелодия Volna', art: '', source: '' }
  if (S.track) return { title: S.track.title, artist: S.track.artist || 'Исполнитель не указан', art: S.track.art, source: 'Из вкладки ведущего' }
  if (marked) return { title: marked.text, artist: 'Заявка: ' + nameOf(marked.uid, marked.name), art: '', source: 'Отметил ведущий', link: marked.link }
  return { title: 'Эфир ' + (host ? '· ' + host.name : ''), artist: 'Название трека не передаётся', art: '', source: '', unnamed: true }
}
export const spinning = () => !!S.mode && !M.silent && (S.host || M.playing) && S.connected
export function routeLabel() {
  if (!S.connected) return ['Переподключение', 'warn']
  if (S.host) return !S.mode ? ['Эфир выключен', ''] : M.silent ? ['Нет звука во вкладке', 'warn'] : reconnectingGuests() ? ['Гость переподключается', 'warn'] : ['В эфире', 'live']
  if (!M.playing) return S.mode ? ['В эфире', 'live'] : ['Не в эфире', '']
  if (!S.mode) return ['Ждём эфир', '']
  if (M.silent) return ['Ведущий на паузе', 'warn']
  return { direct: ['Прямая связь' + (M.stats?.rtt ? ' · ' + M.stats.rtt + ' мс' : ''), 'live'], relay: ['Резервный канал', 'warn'] }[M.route] || ['Соединяем', 'warn']
}
export async function mainAction() {
  if (S.host && S.mode) {
    const session = M.session
    if (await confirmSheet('Завершить эфир?', 'Музыка остановится у всех слушателей. Звонок продолжится.', 'Завершить') && S.host && M.session === session && S.mode) stop()
  } else if (S.host) startSheet()
  else begin()
}
function startSheet() {
  import('./people.js').then(m => m.airSheet())
}
function paintMain(b, compact) {
  const [ic, text] = M.busy ? ['radio', 'Подключаем'] : S.host ? (S.mode ? ['stop', 'Завершить эфир'] : ['radio', 'Начать эфир']) : M.playing ? ['stop', 'Не слушать'] : ['play', 'Слушать']
  setIcon($('.ic', b), ic, compact ? 18 : 18); if (!compact) setText($('span:last-child', b), text)
  setAttr(b, 'aria-label', text); if (compact) b.dataset.tip = text
  b.disabled = M.busy || (!S.connected && !active())
  b.classList.toggle('busy', M.busy)
  b.classList.toggle('quiet', active())
}
export function mainButton(compact) {
  const b = compact ? iconButton('play', 'Слушать', mainAction, 'play') : button('Слушать', mainAction, { icon: 'play', cls: 'primary big' })
  const paint = () => paintMain(b, compact)
  on('music state connection', paint); paint()
  return b
}

// Works only while the host's extension is connected, so without it the buttons are not shown at all.
export const canPress = op => !!S.connected && S.mode === 'tab' && !!S.control && (S.host || S.control.shared) && S.control.ops.includes(op)
function pressButton(op, label, cls) {
  let rest = false
  const b = iconButton({ prev: 'prev', toggle: 'pause', next: 'forward' }[op], label, () => { send({ player: op }); rest = true; paint(); setTimeout(() => { rest = false; paint() }, 750) }, cls)
  const paint = () => {
    b.disabled = rest || !canPress(op)
    if (op !== 'toggle') return
    const text = S.control?.paused ? 'Продолжить' : 'Пауза'
    setIcon($('.ic', b), S.control?.paused ? 'play' : 'pause'); setAttr(b, 'aria-label', text); b.dataset.tip = text
  }
  on('state connection', paint); paint()
  return b
}
function transport() {
  const el = h('div', { class: 'transport', role: 'group', 'aria-label': 'Управление треками' }, pressButton('prev', 'Предыдущий трек', 'soft'), pressButton('toggle', 'Пауза', 'soft mid'), pressButton('next', 'Следующий трек', 'soft'))
  const paint = () => { el.hidden = !['prev', 'toggle', 'next'].some(canPress) }
  on('state connection', paint); paint()
  return el
}

export function volumeControl() {
  let before = prefs.volume || 80
  const b = iconButton('volume', 'Выключить звук', () => { if (prefs.volume) { before = prefs.volume; setPref('volume', 0) } else setPref('volume', before) }, 'soft')
  const r = slider({ value: prefs.volume, label: 'Громкость музыки', oninput: v => setPref('volume', v) }), out = h('output')
  const paint = () => { r.set(prefs.volume); setText(out, prefs.volume + '%'); setIcon($('.ic', b), prefs.volume === 0 ? 'volumeOff' : prefs.volume < 50 ? 'volumeLow' : 'volume'); const t = prefs.volume ? 'Выключить звук' : 'Включить звук'; setAttr(b, 'aria-label', t); b.dataset.tip = t }
  on('pref', k => { if (k === 'volume') paint() }); paint()
  return h('div', { class: 'volume' }, b, r, out)
}
export function reactionBar(cls = '') {
  return h('div', { class: 'reactions ' + cls, role: 'group', 'aria-label': 'Реакции' }, REACTIONS.map((e, i) => h('button', { 'aria-label': 'Реакция ' + e, disabled: false, onclick: ev => { if (!S.connected) return; send({ reaction: i }); if (!calm()) ev.currentTarget.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.35) rotate(-8deg)' }, { transform: 'scale(1)' }], { duration: 380, easing: 'cubic-bezier(.3,1.6,.5,1)' }) } }, e)))
}
export function floatReaction({ reaction, uid, name }) {
  if (document.hidden) return
  for (const box of document.querySelectorAll('.floats')) {
    if (!box.offsetParent || box.children.length > 14) continue
    const el = h('div', { class: 'float', style: `left:${8 + Math.random() * 74}%;--x:${(Math.random() * 60 - 30).toFixed(0)}px` }, h('b', null, REACTIONS[reaction]), avatar(uid, 22, name))
    el.onanimationend = () => el.remove()
    box.append(el)
    if (calm()) setTimeout(() => el.remove(), 1800)
  }
}

function statusPill() {
  const dot = h('i'), text = h('span'), time = h('time'), el = h('div', { class: 'pill status', role: 'status' }, dot, text, time)
  const paint = () => { const [t, tone] = routeLabel(); setText(text, t); el.dataset.tone = tone }
  const tick = () => setText(time, S.mode && S.started ? elapsed(Date.now() - S.started) : '')
  on('music state connection', () => { paint(); tick() }); on('second', () => { if (el.offsetParent) { paint(); tick() } })
  paint()
  return el
}
function listeners() {
  const el = h('div', { class: 'listeners' })
  let key = ''
  const paint = () => {
    const list = S.people.filter(p => p.playing || (p.host && S.mode)), k = list.map(p => p.id).join() + S.mode
    if (k === key) return
    key = k
    el.replaceChildren(...(list.length ? [stack(list.map(p => p.id), 28, 6), h('span', { class: 'muted' }, S.mode ? list.length + ' в эфире' : list.length + ' ' + plural(list.length, 'ждёт', 'ждут', 'ждут') + ' эфир')] : [h('span', { class: 'muted' }, 'Пока никто не слушает')]))
  }
  on('people state', paint); paint()
  return el
}

function titleBlock() {
  const title = h('h2', { class: 'track-title' }), artist = h('p', { class: 'track-artist' }), src = h('span', { class: 'track-src' }), link = h('a', { class: 'ib tiny', target: '_blank', rel: 'noopener noreferrer', 'aria-label': 'Открыть ссылку на трек' }, icon('external', 15))
  const el = h('div', { class: 'track' }, h('div', { class: 'track-line' }, title, link), artist, src)
  const paint = () => {
    const n = nowPlaying()
    if (title.textContent !== n.title) { setText(title, n.title); title.title = n.title; if (!calm()) title.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1)' }) }
    setText(artist, n.artist); setText(src, n.source); src.hidden = !n.source; link.hidden = !n.link
    if (n.link) link.href = n.link
  }
  on('state songs people', paint); paint()
  return el
}

export function musicView() {
  const power = h('button', { class: 'deck-power', 'aria-label': 'Старт и стоп', data: { tip: 'Старт и стоп' }, onclick: mainAction }, h('i'))
  const deck = createDeck(power), aura = h('div', { class: 'aura' }), viz = createViz(aura)
  const test = button('Тест звука', () => begin(true), { icon: 'wave', cls: 'soft' }), take = button('Стать ведущим', () => send({ take: true }), { icon: 'crown', cls: 'soft' })
  const hint = h('button', { class: 'hint', onclick: () => import('./people.js').then(m => m.metadataSheet()) }, icon('music', 16), h('span', { class: 'grow' }, 'Показывать название и обложку трека'), icon('right', 15))
  const full = button('Во весь экран', () => immersive(), { icon: 'expand', cls: 'soft' })
  const el = h('section', { class: 'view music', data: { view: 'music' } },
    h('div', { class: 'stagewrap' }, aura, h('div', { class: 'plinth' }, deck.el), h('div', { class: 'floats' })),
    h('div', { class: 'console' },
      h('div', { class: 'console-top' }, statusPill(), listeners()),
      titleBlock(), viz, transport(),
      h('div', { class: 'row wrap' }, mainButton(), full, test, take),
      volumeControl(),
      h('div', { class: 'console-foot' }, reactionBar(), segmented([['wave', 'Волна'], ['bars', 'Спектр']], prefs.viz, v => setPref('viz', v), 'Вид визуализатора')),
      hint)
  )
  const paint = () => {
    const n = nowPlaying()
    deck.set(spinning(), n.art)
    test.hidden = !S.host || !!S.mode; take.hidden = S.host || !S.trusted || !!S.mode || !S.connected
    hint.hidden = !(S.host && S.mode === 'tab' && !S.track)
    power.disabled = !S.connected && !active(); power.classList.toggle('on', active())
  }
  on('music state songs people connection', paint); paint()
  return el
}

export function miniPlayer(nav) {
  const mini = createMini(), title = h('strong'), sub = h('small')
  let volPane, reactPane
  const vol = iconButton('volume', 'Громкость', () => menu(vol, [volPane ||= h('div', { class: 'menu-slot' }, volumeControl())], { cls: 'nofocus' }), 'soft vol')
  const react = iconButton('heart', 'Реакция', () => menu(react, [reactPane ||= reactionBar()], { cls: 'nofocus reactmenu' }), 'soft react')
  const skip = pressButton('next', 'Следующий трек', 'soft skip')
  const el = h('div', { class: 'capsule player', role: 'group', 'aria-label': 'Мини-плеер' },
    h('button', { class: 'mini-main', 'aria-label': 'Открыть плеер', onclick: () => nav('music') }, mini.el, h('span', { class: 'mini-text' }, title, sub)),
    react, vol, skip, mainButton(true))
  const paint = () => { const n = nowPlaying(), [label, tone] = routeLabel(); skip.hidden = !canPress('next'); mini.set(spinning(), n.art); setText(title, n.title); setText(sub, n.idle || n.unnamed ? label : n.artist); sub.dataset.tone = tone }
  on('music state songs people connection', paint); paint()
  return el
}

// ---------- full screen listening ----------
let imm
function buildImmersive() {
  const aura = h('div', { class: 'aura wide' }), deck = createDeck(), viz = createViz(aura), bg = h('div', { class: 'imm-art' })
  const dlg = h('dialog', { class: 'immersive', 'aria-label': 'Полноэкранный режим' }, bg, aura,
    h('div', { class: 'imm-top' }, statusPill(), h('div', { class: 'grow' }), iconButton('shrink', 'Выйти', () => dlg.close(), 'soft')),
    h('div', { class: 'imm-body' }, h('div', { class: 'plinth bare' }, deck.el), h('div', { class: 'imm-side' }, titleBlock(), listeners(), transport(), h('div', { class: 'row wrap' }, mainButton(), volumeControl()), reactionBar())),
    viz, h('div', { class: 'floats' }))
  let lock, idle
  const paint = () => {
    const n = nowPlaying()
    deck.set(spinning() && dlg.open, n.art)
    if (bg.dataset.art !== n.art) { bg.dataset.art = n.art; bg.replaceChildren(...(n.art ? [h('img', { alt: '', referrerPolicy: 'no-referrer', src: n.art })] : [])) }
  }
  const stir = () => { dlg.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => dlg.classList.add('idle'), 3500) }
  const fs = () => { if (!document.fullscreenElement && dlg.open) dlg.close() }
  dlg.onpointermove = dlg.onpointerdown = dlg.onkeydown = stir
  dlg.addEventListener('close', () => {
    clearTimeout(idle); lock?.release().catch(() => {}); lock = null
    document.removeEventListener('fullscreenchange', fs)
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
    paint()
  })
  on('music state songs people connection', paint)
  document.body.append(dlg)
  return {
    toggle() {
      if (dlg.open) return dlg.close()
      dlg.showModal(); paint(); stir()
      document.documentElement.requestFullscreen?.().then(() => document.addEventListener('fullscreenchange', fs)).catch(() => {})
      navigator.wakeLock?.request('screen').then(l => { if (dlg.open) lock = l; else l.release() }).catch(() => {})
    }
  }
}
export function immersive() { (imm ||= buildImmersive()).toggle() }