import { $, h, icon, setIcon, setText, setAttr, S, on, prefs, setPref, iconButton, button, slider, segmented, avatar, stack, keyed, confirmSheet, menu, hostPerson, nameOf, elapsed, plural, calm } from './core.js'
import { M, begin, stop, listen, active, isLocal, isPublic, setAudience, reconnectingGuests } from './music.js'
import { pressPlayer } from './bridge.js'
import { send } from './net.js'
import { createDeck, createMini, createViz } from './deck.js'

export const REACTIONS = ['🔥', '❤️', '😍', '👏', '⚡', '🫶']

export function activeStream() {
  if (M.broadcasting) return {
    uid: S.id, name: nameOf(S.id, prefs.name), mode: M.localMode, start: M.localStarted,
    track: M.localMode === 'tab' ? M.localTrack : null, control: M.localMode === 'tab' ? M.localControl : null,
    local: M.audience === 'local'
  }
  if (M.playing && M.listenTo) return S.streams.find(s => s.uid === M.listenTo) || null
  return S.streams.find(s => s.uid === hostPerson()?.id) || S.streams[0] || null
}

// What is on air. Titles come only from the broadcaster's tab metadata or from a queue mark; nothing is guessed.
export function nowPlaying() {
  const st = activeStream(), marked = S.songs.find(s => !s.done && s.state === 'now')
  if (!st) {
    if (M.playing && M.listenTo) return { title: 'Ожидание волны', artist: 'Ждём, когда ' + nameOf(M.listenTo) + ' снова включит музыку', art: '', source: '', idle: true }
    return { title: 'Сейчас тихо', artist: 'Включите свою волну — только себе или для всех в комнате.', art: '', source: '', idle: true }
  }
  const owner = st.uid === S.id ? 'ваша волна' : nameOf(st.uid, st.name)
  if (st.mode === 'demo') return { title: 'Тест звука', artist: st.local ? 'Проверочная мелодия (только для вас)' : 'Проверочная мелодия · ' + owner, art: '', source: st.local ? 'Только для вас' : 'В эфире для всех' }
  if (st.track) return { title: st.track.title, artist: st.track.artist || 'Исполнитель не указан', art: st.track.art, source: st.local ? 'Только для вас' : st.uid === S.id ? 'Из вашей вкладки · слышат все' : 'Волна: ' + owner }
  if (marked && !st.local) return { title: marked.text, artist: 'Заявка: ' + nameOf(marked.uid, marked.name), art: '', source: 'Отметил ведущий', link: marked.link }
  return { title: st.uid === S.id ? 'Ваша волна' : 'Волна · ' + owner, artist: 'Название трека не передаётся', art: '', source: st.local ? 'Только для вас' : 'В эфире для всех', unnamed: true }
}
export const spinning = () => !!activeStream() && !M.silent && (M.broadcasting || M.playing) && (isLocal() || S.connected)
export function routeLabel() {
  if (isLocal()) return M.silent ? ['Нет звука во вкладке', 'warn'] : ['Только себе', 'live']
  if (!S.connected) return ['Переподключение', 'warn']
  if (isPublic()) return M.silent ? ['Нет звука во вкладке', 'warn'] : reconnectingGuests() ? ['Гость переподключается', 'warn'] : ['В эфире · всем', 'live']
  if (M.playing) {
    if (!S.streams.some(s => s.uid === M.listenTo)) return ['Ждём волну', 'warn']
    if (M.silent) return ['На паузе', 'warn']
    return { direct: ['Прямая связь' + (M.stats?.rtt ? ' · ' + M.stats.rtt + ' мс' : ''), 'live'], relay: ['Резервный канал', 'warn'] }[M.route] || ['Соединяем', 'warn']
  }
  if (S.streams.length) return [S.streams.length === 1 ? 'В эфире' : S.streams.length + ' ' + plural(S.streams.length, 'волна', 'волны', 'волн') + ' в эфире', 'live']
  return ['Эфир выключен', '']
}
export async function mainAction() {
  if (isPublic()) {
    const session = M.session
    if (await confirmSheet('Остановить волну?', 'Музыка остановится у всех слушателей. Звонок продолжится.', 'Остановить') && isPublic() && M.session === session) stop()
  } else if (isLocal() || M.playing) stop()
  else if (activeStream()) listen(activeStream().uid)
  else startSheet()
}
export function startSheet() {
  import('./people.js').then(m => m.airSheet())
}
function paintMain(b, compact) {
  const st = activeStream()
  const [ic, text] = M.busy ? ['radio', 'Подключаем'] : M.broadcasting ? ['stop', isLocal() ? 'Выключить' : 'Остановить'] : M.playing ? ['stop', 'Не слушать'] : st ? ['play', 'Слушать'] : ['radio', 'Своя волна']
  setIcon($('.ic', b), ic, 18); if (!compact) setText($('span:last-child', b), text)
  setAttr(b, 'aria-label', text); if (compact) b.dataset.tip = text
  b.disabled = M.busy || (!S.connected && !active() && M.audience === 'public')
  b.classList.toggle('busy', M.busy)
  b.classList.toggle('quiet', active())
}
export function mainButton(compact) {
  const b = compact ? iconButton('play', 'Слушать', mainAction, 'play') : button('Своя волна', mainAction, { icon: 'radio', cls: 'primary big' })
  const paint = () => paintMain(b, compact)
  on('music state connection', paint); paint()
  return b
}

// Works only while the broadcaster's extension is connected, so without it the buttons are not shown at all.
const controlOf = () => activeStream()?.control || null
export const canPress = op => {
  const st = activeStream()
  if (!st || st.mode !== 'tab' || !st.control?.ops.includes(op)) return false
  if (M.broadcasting) return true
  return !!S.connected && M.playing && !!st.control.shared
}
function triggerPress(op) {
  if (M.broadcasting && M.localMode === 'tab') pressPlayer(op)
  else { const st = activeStream(); if (st) send({ player: op, to: st.uid }) }
}
function pressButton(op, label, cls) {
  let rest = false
  const b = iconButton({ prev: 'prev', toggle: 'pause', next: 'forward' }[op], label, () => { triggerPress(op); rest = true; paint(); setTimeout(() => { rest = false; paint() }, 750) }, cls)
  const paint = () => {
    b.disabled = rest || !canPress(op)
    if (op !== 'toggle') return
    const paused = controlOf()?.paused
    const text = paused ? 'Продолжить' : 'Пауза'
    setIcon($('.ic', b), paused ? 'play' : 'pause'); setAttr(b, 'aria-label', text); b.dataset.tip = text
  }
  on('music state connection', paint); paint()
  return b
}
function transport() {
  const el = h('div', { class: 'transport', role: 'group', 'aria-label': 'Управление треками' }, pressButton('prev', 'Предыдущий трек', 'soft'), pressButton('toggle', 'Пауза', 'soft mid'), pressButton('next', 'Следующий трек', 'soft'))
  const paint = () => { el.hidden = !['prev', 'toggle', 'next'].some(canPress) }
  on('music state connection', paint); paint()
  return el
}

export function audienceToggle() {
  const seg = segmented([['local', 'Только себе', 'head'], ['public', 'Всем', 'radio']], M.audience, v => setAudience(v), 'Кто слышит волну')
  seg.classList.add('audience-seg')
  const paint = () => seg.set(M.audience)
  on('music', paint); on('pref', k => { if (k === 'audience') paint() })
  return seg
}
export function streamPicker() {
  const box = h('div', { class: 'stream-picker', role: 'list', 'aria-label': 'Активные волны' })
  const paint = () => {
    const cur = M.broadcasting ? S.id : M.playing ? M.listenTo : activeStream()?.uid || ''
    const items = [...S.streams]
    if (isLocal() && !items.some(s => s.uid === S.id)) items.unshift({ uid: S.id, name: nameOf(S.id, prefs.name), track: M.localTrack, local: true })
    box.hidden = items.length === 0 || (items.length === 1 && items[0].uid === S.id && M.broadcasting)
    if (box.hidden) return
    keyed(box, items, s => s.uid, s => h('button', { class: 'stream-chip', role: 'listitem', onclick: () => { if (s.uid !== S.id) listen(s.uid) } }, avatar(s.uid, 22, s.name), h('span', { class: 'ell' })), (el, s) => {
      const active = s.uid === cur
      el.classList.toggle('on', active)
      el.classList.toggle('mine', s.uid === S.id)
      setAttr(el, 'aria-pressed', active)
      setText($('span', el), (s.uid === S.id ? (s.local ? 'Вы (себе)' : 'Ваша волна') : nameOf(s.uid, s.name)) + (s.track?.title ? ' · ' + s.track.title : ''))
    })
  }
  on('music state people profiles', paint); paint()
  return box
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
  const tick = () => { const st = activeStream(); setText(time, st?.start ? elapsed(Date.now() - st.start) : '') }
  on('music state connection', () => { paint(); tick() }); on('second', () => { if (el.offsetParent) { paint(); tick() } })
  paint()
  return el
}
function listeners() {
  const el = h('div', { class: 'listeners' })
  let key = ''
  const paint = () => {
    const st = activeStream()
    if (st?.local) {
      if (key === 'local') return
      key = 'local'
      return el.replaceChildren(h('span', { class: 'muted' }, 'Играет только у вас'))
    }
    const list = st ? S.people.filter(p => (p.playing && p.listenTo === st.uid) || p.id === st.uid) : []
    const k = list.map(p => p.id).join() + (st?.uid || '')
    if (k === key) return
    key = k
    el.replaceChildren(...(list.length ? [stack(list.map(p => p.id), 28, 6), h('span', { class: 'muted' }, list.length + ' ' + plural(list.length, 'слушает', 'слушают', 'слушают'))] : [h('span', { class: 'muted' }, 'Пока никто не слушает')]))
  }
  on('people state music', paint); paint()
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
  on('music state songs people', paint); paint()
  return el
}

export function musicView() {
  const power = h('button', { class: 'deck-power', 'aria-label': 'Старт и стоп', data: { tip: 'Старт и стоп' }, onclick: mainAction }, h('i'))
  const deck = createDeck(power), aura = h('div', { class: 'aura' }), viz = createViz(aura)
  const own = button('Своя волна', startSheet, { icon: 'radio', cls: 'soft' })
  const test = button('Тест звука', () => begin(true), { icon: 'wave', cls: 'soft' })
  const take = button('Стать ведущим', () => send({ take: true }), { icon: 'crown', cls: 'soft' })
  const hint = h('button', { class: 'hint', onclick: () => import('./people.js').then(m => m.metadataSheet()) }, icon('music', 16), h('span', { class: 'grow' }, 'Показывать название и обложку трека'), icon('right', 15))
  const full = button('Во весь экран', () => immersive(), { icon: 'expand', cls: 'soft' })
  const el = h('section', { class: 'view music', data: { view: 'music' } },
    h('div', { class: 'stagewrap' }, aura, h('div', { class: 'plinth' }, deck.el), h('div', { class: 'floats' })),
    h('div', { class: 'console' },
      h('div', { class: 'console-top' }, statusPill(), listeners()),
      streamPicker(),
      titleBlock(), viz, transport(),
      audienceToggle(),
      h('div', { class: 'row wrap' }, mainButton(), own, full, test, take),
      volumeControl(),
      h('div', { class: 'console-foot' }, reactionBar(), segmented([['wave', 'Волна'], ['bars', 'Спектр']], prefs.viz, v => setPref('viz', v), 'Вид визуализатора')),
      hint)
  )
  const paint = () => {
    const n = nowPlaying()
    deck.set(spinning(), n.art)
    own.hidden = M.broadcasting || (!activeStream() && !M.playing)
    test.hidden = M.broadcasting || M.playing
    take.hidden = S.host || !S.trusted || !!S.streams.some(s => s.uid === S.people.find(p => p.host)?.id) || !S.connected
    hint.hidden = !(M.broadcasting && M.localMode === 'tab' && !M.localTrack)
    power.disabled = !S.connected && !active() && M.audience === 'public'; power.classList.toggle('on', active())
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