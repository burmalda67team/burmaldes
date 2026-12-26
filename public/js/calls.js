import { $, $$, h, icon, setIcon, setText, setAttr, S, on, during, prefs, setPref, iconButton, button, slider, select, toggle, segmented, avatar, drawAvatar, stack, keyed, menu, sheet, confirmSheet, askText, toast, chime, person, nameOf, profile, elapsed, plural, mobile, calm } from './core.js'
import { tabCapture } from './bridge.js'
import { command } from './net.js'
import { V, calls, speaking, join, leave, toggleMic, toggleDeaf, talk, members, peerPref, setPeer, micOpen, canEnter, linkState, micTest, devices } from './voice.js'
import * as X from './screens.js'
import { profileCard, personMenu } from './people.js'

let viewing = 'main', navigate = () => {}
export const setNavigate = fn => { navigate = fn }
const channel = id => S.channels.find(c => c.id === id)
const inside = id => S.people.filter(p => p.voice && p.channel === id)
const ends = n => n + ' ' + plural(n, 'участник', 'участника', 'участников')

function micIcons(u) {
  return [u.share && icon('screen', 15), u.silenced ? h('span', { class: 'bad', title: 'Микрофон выключил ведущий' }, icon('micOff', 15)) : u.muted && icon('micOff', 15), u.deaf && icon('headOff', 15), peerPref(u.id).m && h('span', { class: 'bad', title: 'Заглушен для вас' }, icon('volumeOff', 15))]
}

// ---------- channel actions ----------
export async function createVoice() {
  let locked = false
  const extra = h('label', { class: 'opt' }, h('span', { class: 'grow' }, h('b', null, 'Закрытый канал'), h('small', null, 'Войдут ведущий и те, кого впустят')), toggle(false, v => { locked = v }, 'Закрытый канал'))
  const name = await askText('Новый голосовой канал', { placeholder: 'Название', yes: 'Создать', extra })
  if (name) command('createChannel', { text: name, locked })
}
function channelMenu(anchor, c) {
  const items = [
    V.channel !== c.id && { icon: canEnter(c) ? 'phone' : 'hand', label: canEnter(c) ? (V.mic ? 'Перейти сюда' : 'Войти в звонок') : 'Попросить впустить', run: () => join(c.id) },
    S.host && '-',
    S.host && { icon: 'edit', label: 'Переименовать', run: async () => { const name = await askText('Переименовать канал', { value: c.name, yes: 'Сохранить' }); if (name && name !== c.name) command('renameChannel', { key: c.id, text: name }) } },
    S.host && c.id !== 'main' && { icon: c.locked ? 'unlock' : 'lock', label: c.locked ? 'Открыть для всех' : 'Сделать закрытым', run: () => command('lockChannel', { key: c.id, value: !c.locked }) },
    c.locked && canEnter(c) && { icon: 'people', label: 'Кому открыт доступ', run: () => accessSheet(c.id) },
    S.host && c.id !== 'main' && { icon: 'trash', label: 'Удалить канал', danger: true, disabled: inside(c.id).length > 0, hint: inside(c.id).length ? 'есть люди' : '', run: async () => { if (await confirmSheet('Удалить «' + c.name + '»?', 'Канал исчезнет у всех участников.', 'Удалить')) command('deleteChannel', { key: c.id }) } }
  ]
  menu(anchor, items.filter(Boolean))
}
function accessSheet(id) {
  const box = h('div', { class: 'rows' })
  sheet('Доступ в канал', box, { lead: 'Ведущий может войти всегда. Остальных нужно впустить.' })
  during(box, 'state people profiles', () => {
    const c = channel(id)
    if (!c?.locked) return box.replaceChildren(h('p', { class: 'muted' }, 'Канал открыт для всех.'))
    keyed(box, S.people, p => p.id, p => h('div', { class: 'opt' }, avatar(p.id, 34), h('b', { class: 'grow' }), h('span')), (el, p) => {
      setText($('b', el), p.name)
      const has = c.allowed.includes(p.id), key = [p.host, has, S.host].join()
      if (el.dataset.k === key) return
      el.dataset.k = key
      el.lastChild.replaceChildren(p.host ? h('small', null, 'Ведущий') : has ? (S.host ? button('Закрыть доступ', () => command('ungrant', { key: id, uid: p.id }), { cls: 'soft small' }) : h('small', null, 'Есть доступ')) : button('Впустить', () => command('grant', { key: id, uid: p.id }), { cls: 'small' }))
    })
  })
}

// ---------- channel list ----------
export function channelList(compact) {
  const list = h('div', { class: 'vlist' + (compact ? ' compact' : '') })
  const make = c => {
    const head = h('button', { class: 'vhead', onclick: () => { viewing = c.id; draw(); if (compact) navigate('calls'); const cur = channel(c.id); if (cur && canEnter(cur)) join(c.id) } }, icon('volume', 17), h('span', { class: 'grow ell' }), h('em'))
    const row = h('div', { class: 'vrow' }, h('div', { class: 'vtop' }, head, !compact && iconButton('more', 'Действия с каналом', e => channelMenu(e.currentTarget, channel(c.id)), 'tiny')), h('div', { class: 'vpeople' }))
    head.oncontextmenu = e => { e.preventDefault(); channelMenu({ x: e.clientX, y: e.clientY }, channel(c.id)) }
    return row
  }
  const patch = (row, c) => {
    const people = inside(c.id), head = $('.vhead', row)
    setIcon($('.ic', head), c.locked ? 'lock' : 'volume', 17)
    setText($('.grow', head), c.name); setText($('em', head), people.length || '')
    row.classList.toggle('mine', V.channel === c.id && !!V.mic); row.classList.toggle('sel', !compact && viewing === c.id)
    setAttr(head, 'aria-pressed', viewing === c.id)
    keyed($('.vpeople', row), people, p => p.id, p => h('button', { class: 'vperson', data: { uid: p.id }, onclick: e => profileCard(e.currentTarget, p.id) }, avatar(p.id, 24), h('span', { class: 'grow ell' }), h('span', { class: 'marks' })), (el, p) => {
      setText($('.grow', el), p.name + (p.id === S.id ? ' (вы)' : ''))
      const k = [p.muted, p.deaf, p.share, p.silenced, peerPref(p.id).m].join()
      if (el.dataset.k !== k) { el.dataset.k = k; $('.marks', el).replaceChildren(...micIcons(p).filter(Boolean)) }
    })
  }
  const draw = () => keyed(list, compact ? S.channels.filter(c => inside(c.id).length) : S.channels, c => c.id, make, patch)
  on('state people voice view', draw)
  on('pref', k => { if (k === 'peers') draw() })
  draw()
  return list
}
function paintSpeaking() {
  for (const el of $$('[data-uid].vperson, [data-uid].tile, [data-uid].cap-face')) el.classList.toggle('talking', speaking.has(el.dataset.uid))
}

// ---------- participant tiles ----------
function tiles() {
  const box = h('div', { class: 'tiles' })
  const draw = () => {
    const list = inside(viewing), mine = V.mic && V.channel === viewing
    box.dataset.n = Math.min(list.length, 9)
    keyed(box, list, p => p.id, p => h('div', { class: 'tile', data: { uid: p.id } }, h('span', { class: 'ring' }, avatar(p.id, 76)), h('b', { class: 'ell' }), h('small'), h('span', { class: 'marks' }), iconButton('more', 'Действия', e => personMenu(e.currentTarget, p.id), 'tiny')), (el, p) => {
      setText($('b', el), p.id === S.id ? p.name + ' (вы)' : p.name)
      el.dataset.color = profile(p.id)?.color || 'copper'
      const link = mine ? linkState(p.id) : 'connected'
      el.classList.toggle('linking', link !== 'connected')
      setText($('small', el), link !== 'connected' ? 'Соединяем' : p.silenced ? 'Выключен ведущим' : p.deaf ? 'Без звука' : p.share ? 'Показывает экран' : p.muted ? 'Микрофон выключен' : p.host ? 'Ведущий' : 'В звонке')
      const k = [p.muted, p.deaf, p.share, p.silenced, peerPref(p.id).m].join()
      if (el.dataset.k !== k) { el.dataset.k = k; $('.marks', el).replaceChildren(...micIcons(p).filter(Boolean)) }
    })
    paintSpeaking()
  }
  on('state people voice profiles', draw); on('pref', k => { if (k === 'peers') draw() })
  return { box, draw }
}

// ---------- screen stage ----------
function attach(video, stream) {
  if (video.srcObject === stream) return
  video.srcObject = stream || null
  if (stream) video.play().catch(() => {})
}
const newVideo = () => { const v = h('video', { playsinline: true, autoplay: true, muted: true }); v.muted = true; v.disablePictureInPicture = false; return v }
let stageEl, mainVideo
function stage() {
  const video = mainVideo = newVideo(), who = h('strong'), res = h('small'), grid = h('div', { class: 'sgrid' }), strip = h('div', { class: 'strip', role: 'listbox', 'aria-label': 'Выбор демонстрации' })
  const vol = slider({ value: 70, label: 'Громкость демонстрации', oninput: v => X.setVolume(X.X.presenter, v) }), volBox = h('div', { class: 'volume mini' }, icon('volume', 17), vol)
  const layout = iconButton('grid', 'Показать все сеткой', () => X.setLayout(X.X.layout === 'grid' ? 'focus' : 'grid'))
  const pip = iconButton('pip', 'Картинка в картинке', async () => { try { document.pictureInPictureElement ? await document.exitPictureInPicture() : await video.requestPictureInPicture() } catch { toast('Дождитесь первого кадра демонстрации.', { icon: 'pip' }) } })
  const full = iconButton('expand', 'Во весь экран', () => document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen().catch(() => {}))
  const cam = h('div', { class: 'svideo' }, video)
  const el = stageEl = h('div', { class: 'stage', hidden: true }, cam, grid, h('div', { class: 'sbar' }, h('div', { class: 'swho' }, who, res), volBox, layout, pip, full), strip)
  cam.ondblclick = () => full.click()
  pip.hidden = !document.pictureInPictureEnabled
  video.addEventListener('enterpictureinpicture', () => X.refreshDemand()); video.addEventListener('leavepictureinpicture', () => X.refreshDemand())
  video.addEventListener('resize', () => setText(res, video.videoWidth ? video.videoHeight + 'p' : ''))
  let idle
  el.onpointermove = () => { el.classList.remove('calm'); clearTimeout(idle); idle = setTimeout(() => el.classList.add('calm'), 2600) }
  const thumb = uid => h('button', { class: 'thumb', role: 'option', onclick: () => X.choose(uid) }, newVideo(), h('span', { class: 'ell' }))
  const fill = (box, list) => {
    for (const el of box.children) if (!list.includes(el.dataset.pid)) $('video', el).srcObject = null
    keyed(box, list, u => u, u => { const t = thumb(u); t.dataset.pid = u; return t }, (t, u) => { attach($('video', t), X.streamOf(u)); setText($('span', t), X.labelOf(u)); setAttr(t, 'aria-selected', u === X.X.presenter); setAttr(t, 'aria-label', 'Смотреть: ' + X.labelOf(u)) })
  }
  const draw = () => {
    const list = X.available(), cur = X.X.presenter, isGrid = X.X.layout === 'grid', shown = list.length > 0 && V.channel === viewing
    el.hidden = !shown
    if (!shown && document.fullscreenElement === el) document.exitFullscreen().catch(() => {})
    attach(video, list.length ? X.streamOf(cur) : null)
    cam.hidden = isGrid; grid.hidden = !isGrid; strip.hidden = isGrid || list.length < 2; layout.hidden = list.length < 2
    fill(grid, isGrid ? list : []); fill(strip, !isGrid && list.length > 1 ? list : [])
    grid.style.setProperty('--cols', list.length > 4 ? 3 : list.length > 1 ? 2 : 1)
    setText(who, isGrid ? 'Все демонстрации' : X.labelOf(cur)); res.hidden = isGrid
    setIcon($('.ic', layout), isGrid ? 'focus' : 'grid'); layout.dataset.tip = isGrid ? 'Один экран' : 'Показать все сеткой'; setAttr(layout, 'aria-label', layout.dataset.tip)
    const hasSound = cur !== S.id && !!X.shares.get(cur)?.getAudioTracks().length
    volBox.hidden = !hasSound; if (hasSound) vol.set(X.volumeOf(cur))
    pip.disabled = isGrid
  }
  on('screens state voice', draw); draw()
  return { el, draw }
}
X.setDemand(uid => {
  const pip = document.pictureInPictureElement === mainVideo && X.X.presenter === uid
  if (pip) return 'full'
  if (document.hidden) return 'off'
  if (S.view === 'calls' && viewing === V.channel) return X.X.layout === 'grid' ? 'grid' : X.X.presenter === uid ? 'full' : 'mini'
  return X.X.presenter === uid && S.view !== 'calls' ? 'grid' : 'off'
})
document.addEventListener('visibilitychange', () => X.refreshDemand())

// Keeps the chosen demonstration visible while another section is open.
export function floatingScreen() {
  const video = newVideo(), label = h('span', { class: 'ell' })
  const el = h('div', { class: 'pipwin', hidden: true }, h('button', { class: 'pipmain', 'aria-label': 'Вернуться к демонстрации', onclick: () => { viewing = V.channel; navigate('calls') } }, video, label), iconButton('close', 'Скрыть до следующего показа', () => { hidden = X.X.presenter; draw() }, 'tiny'))
  let hidden = '', from = null, dropped = 0
  // Until the window is dragged, each section keeps it away from its own controls.
  const place = () => { el.dataset.corner = prefs.pip || (mobile.matches ? ((S.view === 'chat' || (innerWidth < 600 && ['home', 'music'].includes(S.view))) ? 'tr' : 'br') : S.view === 'chat' ? 'bl' : 'br') }
  // Dragging snaps the window to the nearest corner; a short press still opens the call.
  el.onpointerdown = e => { if (e.button || e.target.closest('.ib')) return; from = { x: e.clientX, y: e.clientY, moved: false }; for (const [t, fn] of [['pointermove', drag], ['pointerup', drop], ['pointercancel', drop]]) document.addEventListener(t, fn) }
  const drag = e => {
    const dx = e.clientX - from.x, dy = e.clientY - from.y
    if (!from.moved && Math.hypot(dx, dy) < 7) return
    if (!from.moved) { from.moved = true; el.classList.add('drag') }
    el.style.transform = `translate(${dx}px,${dy}px)`
  }
  const drop = () => {
    const was = from; from = null
    document.removeEventListener('pointermove', drag); document.removeEventListener('pointerup', drop); document.removeEventListener('pointercancel', drop)
    if (!was.moved) return
    const now = el.getBoundingClientRect(), box = el.parentNode.getBoundingClientRect()
    el.classList.remove('drag'); el.style.cssText = 'animation:none'
    const corner = (now.top + now.height / 2 < box.top + box.height / 2 ? 't' : 'b') + (now.left + now.width / 2 < box.left + box.width / 2 ? 'l' : 'r')
    el.dataset.corner = corner; setPref('pip', corner)
    const end = el.getBoundingClientRect()
    if (!calm()) el.animate([{ transform: `translate(${now.left - end.left}px,${now.top - end.top}px)` }, { transform: 'none' }], { duration: 480, easing: 'cubic-bezier(.2,.9,.25,1)' })
    dropped = performance.now()
  }
  el.addEventListener('click', e => { if (performance.now() - dropped < 200) { e.stopPropagation(); e.preventDefault() } }, true)
  const draw = () => {
    const p = X.X.presenter, show = !!V.mic && p && p !== S.id && S.view !== 'calls' && hidden !== p
    if (!X.available().includes(hidden)) hidden = ''
    if (el.hidden && show) el.style.cssText = ''
    place()
    el.hidden = !show; attach(video, show ? X.streamOf(p) : null); setText(label, p ? X.labelOf(p) : '')
  }
  on('screens view voice', draw)
  return el
}

// ---------- sharing ----------
export async function shareSheet() {
  if (!X.canShare()) return toast('Показ экрана работает в Chrome, Edge или Opera на компьютере.', { icon: 'screenOff' })
  if (!V.mic) { await join(viewing); if (!V.mic) return }
  const o = { ...prefs.share }, save = p => setPref('share', { ...prefs.share, ...Object.assign(o, p) }), live = !!X.X.capture
  const body = h('div', { class: 'form' },
    h('div', { class: 'field-row' }, h('b', null, 'Качество'), segmented([[480, '480p'], [720, '720p'], [1080, '1080p'], [1440, '1440p']], o.height, v => save({ height: v }), 'Качество')),
    h('div', { class: 'field-row' }, h('b', null, 'Кадров в секунду'), segmented([[15, '15'], [30, '30'], [60, '60']], o.fps, v => save({ fps: v }), 'Кадров в секунду')),
    h('div', { class: 'field-row' }, h('b', null, 'Что важнее'), segmented([['detail', 'Чёткий текст'], ['motion', 'Плавность']], o.hint, v => save({ hint: v }), 'Приоритет')),
    !live && tabCapture() && h('div', { class: 'opt' }, h('span', { class: 'grow' }, h('b', null, 'Передавать звук вкладки'), h('small', null, 'Выключите, если эта музыка уже играет в эфире комнаты')), toggle(o.audio, v => save({ audio: v }), 'Передавать звук вкладки')),
    live && h('div', { class: 'opt' }, h('span', { class: 'grow' }, h('b', null, 'Скрыть мой показ у меня'), h('small', null, 'Участники продолжат его видеть')), toggle(X.X.hideOwn, v => X.setHideOwn(v), 'Скрыть мой показ')))
  const s = sheet(live ? 'Ваша демонстрация' : 'Показать экран', body, {
    lead: live ? 'Изменения применяются сразу, перезапускать показ не нужно.' : 'Экран увидят все в канале «' + (channel(V.channel)?.name || '') + '», в том числе те, кто войдёт позже.',
    actions: live
      ? [button('Остановить показ', () => { s.close(); X.stop() }, { cls: 'danger', icon: 'screenOff' }), button('Применить', () => { s.close(); X.applyShare() }, { cls: 'primary' })]
      : [button('Выбрать экран или окно', () => { s.close(); X.start() }, { cls: 'primary', icon: 'screen' })]
  })
}

// ---------- call controls ----------
export function callCapsule() {
  const name = h('strong', { class: 'ell' }), sub = h('small'), faces = h('span', { class: 'cap-faces' })
  const mic = iconButton('mic', 'Микрофон', toggleMic, 'ctl mic'), deaf = iconButton('head', 'Наушники', toggleDeaf, 'ctl deaf'), share = iconButton('screen', 'Показать экран', shareSheet, 'ctl share'), end = iconButton('phoneOff', 'Выйти из звонка', async () => { if (!X.X.capture || await confirmSheet('Выйти из звонка?', 'Показ вашего экрана завершится.', 'Выйти')) leave() }, 'ctl end')
  const hold = h('button', { class: 'ctl hold', onpointerdown: e => { e.currentTarget.setPointerCapture(e.pointerId); talk(true) }, onpointerup: () => talk(false), onpointercancel: () => talk(false), onlostpointercapture: () => talk(false) }, 'Говорить')
  const el = h('div', { class: 'capsule call', role: 'group', 'aria-label': 'Управление звонком', hidden: true }, h('button', { class: 'cap-info', 'aria-label': 'Открыть звонок', onclick: () => { viewing = V.channel; navigate('calls'); draw() } }, h('span', { class: 'cap-text' }, name, sub), faces), h('span', { class: 'ctls' }, hold, mic, deaf, share, end))
  const flag = (b, off, ic, label) => { b.classList.toggle('off', off); setIcon($('.ic', b), ic); setAttr(b, 'aria-label', label); setAttr(b, 'aria-pressed', off); b.dataset.tip = label }
  const tick = () => { if (V.mic) setText(sub, !S.connected ? 'Восстанавливаем связь' : X.X.capture && X.X.step ? 'Качество показа снижено' : members().some(p => p.id !== S.id && linkState(p.id) !== 'connected') ? 'Соединяем' : elapsed(Date.now() - V.since)) }
  const draw = () => {
    const show = !!V.mic || V.joining
    if (el.hidden === show) { el.hidden = !show; document.body.classList.toggle('in-call', show) }
    if (!show) return
    el.classList.toggle('joining', V.joining)
    setText(name, channel(V.channel)?.name || 'Звонок'); if (V.joining) setText(sub, 'Подключаем микрофон'); else tick()
    const self = person(S.id), off = V.muted || V.deaf
    flag(mic, off || !!self?.silenced, off || self?.silenced ? 'micOff' : 'mic', self?.silenced ? 'Микрофон выключил ведущий' : off ? 'Включить микрофон' : 'Выключить микрофон')
    mic.classList.toggle('open', micOpen())
    flag(deaf, V.deaf, V.deaf ? 'headOff' : 'head', V.deaf ? 'Включить звук звонка' : 'Отключить звук звонка')
    const sharing = !!X.X.capture
    share.classList.toggle('on', sharing); share.disabled = X.X.pending || V.joining; share.hidden = !X.canShare(); share.dataset.tip = sharing ? 'Настроить или остановить показ' : 'Показать экран'; setAttr(share, 'aria-label', share.dataset.tip)
    mic.disabled = deaf.disabled = V.joining; hold.hidden = !prefs.ptt || V.joining; hold.classList.toggle('live', V.held)
    keyed(faces, members().filter(p => p.id !== S.id).slice(0, 4), p => p.id, p => h('span', { class: 'cap-face', data: { uid: p.id } }, avatar(p.id, 26)))
    paintSpeaking()
  }
  on('voice state people screens connection', draw); on('second', tick)
  on('speaking', paintSpeaking)
  on('pref', k => { if (k === 'ptt') draw() })
  return el
}

// ---------- audio settings, shared by the call view and Settings ----------
export function audioPanel() {
  const inputs = select([['', 'Системный микрофон']], prefs.mic, v => setPref('mic', v), 'Микрофон'), outputs = select([['', 'Системное устройство']], prefs.out, v => setPref('out', v), 'Устройство вывода')
  const refresh = async () => {
    const d = await devices()
    inputs.options([['', 'Системный микрофон'], ...d.inputs]); outputs.options([['', 'Системное устройство'], ...d.outputs])
    note.hidden = d.inputs.length > 0
  }
  const note = h('p', { class: 'muted small' }, 'Названия устройств появятся после первого доступа к микрофону.')
  const meter = h('div', { class: 'meter', role: 'meter', 'aria-label': 'Уровень микрофона', 'aria-valuemin': '-60', 'aria-valuemax': '0', 'aria-valuenow': '-60' }, h('i'), h('u'))
  const bar = $('i', meter), tick = $('u', meter)
  const verdict = h('small', { class: 'muted' }, 'Нажмите «Проверить» и скажите что-нибудь')
  let test = null, starting = false, best = -100, begun = 0
  const paintTick = () => { tick.style.left = Math.max(0, (prefs.gate + 60) / 60 * 100) + '%'; tick.hidden = prefs.gate <= -100 }
  const level = (db, open) => {
    if (!meter.isConnected) return end()
    bar.style.transform = `scaleX(${Math.max(0, Math.min(1, (db + 60) / 60)).toFixed(3)})`
    meter.classList.toggle('closed', !open); setAttr(meter, 'aria-valuenow', Math.round(Math.max(-60, db)))
    best = Math.max(best - .15, db)
    if (Date.now() - begun > 1500) setText(verdict, best < -50 ? 'Почти не слышно. Говорите громче или прибавьте усиление.' : best > -4 ? 'Слишком громко, возможны искажения. Убавьте усиление.' : open ? 'Вас хорошо слышно' : 'Порог не пропускает тихие звуки')
  }
  const loop = toggle(false, v => test?.chain.monitor(v), 'Слышать себя'), loopRow = h('div', { class: 'opt', hidden: true }, h('span', { class: 'grow' }, h('b', null, 'Слышать себя'), h('small', null, 'Наденьте наушники, иначе появится эхо')), loop)
  const paintTest = () => { setText($('span:last-child', go), test ? 'Остановить' : 'Проверить'); go.disabled = starting; loopRow.hidden = !test }
  const end = () => { test?.stop(); test = null; setAttr(loop, 'aria-checked', false); bar.style.transform = 'scaleX(0)'; paintTest() }
  const go = button('Проверить', async () => {
    if (test) return end()
    starting = true; best = -100; begun = Date.now(); paintTest()
    try { test = await micTest(level); refresh(); if (!meter.isConnected) end() } catch (e) { setText(verdict, e.name === 'NotAllowedError' ? 'Доступ к микрофону запрещён в настройках сайта' : 'Не удалось открыть микрофон') }
    starting = false; paintTest()
  }, { icon: 'mic', cls: 'soft small' })
  const range = (label, key, min, max, unit = '%', fmt) => {
    const out = h('output'), show = v => setText(out, fmt ? fmt(v) : v + unit)
    show(prefs[key])
    return h('div', { class: 'field-row' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, label), out), slider({ min, max, step: 1, value: prefs[key], label, oninput: v => { show(v); setPref(key, v); if (key === 'gate') paintTick() } }))
  }
  const flag = (label, text, key) => h('div', { class: 'opt' }, h('span', { class: 'grow' }, h('b', null, label), h('small', null, text)), toggle(prefs[key], v => setPref(key, v), label))
  const state = h('small', { class: 'muted' })
  const el = h('div', { class: 'form audio' },
    h('div', { class: 'two' }, h('div', { class: 'field-row' }, h('b', null, 'Микрофон'), inputs), h('div', { class: 'field-row' }, h('b', null, 'Вывод звука'), 'setSinkId' in AudioContext.prototype ? outputs : h('small', { class: 'muted' }, 'Браузер выводит звук на системное устройство'))), note,
    h('div', { class: 'testbox' }, h('div', { class: 'row' }, h('div', { class: 'grow' }, meter), go), verdict, loopRow),
    range('Усиление микрофона', 'boost', 0, 300),
    range('Чувствительность', 'gate', -100, -10, '', v => v <= -100 ? 'Передавать всё' : 'от ' + v + ' дБ'),
    range('Громкость голосов', 'voices', 0, 150),
    h('div', { class: 'field-row' }, h('b', null, 'Шумоподавление'), segmented([['ai', 'RNNoise'], ['native', 'Браузер'], ['off', 'Выключено']], prefs.filter, v => setPref('filter', v), 'Шумоподавление'), state),
    flag('Подавление эха', 'Нужно, если вы говорите без наушников', 'echo'), flag('Автоматическая громкость', 'Браузер сам выравнивает уровень микрофона', 'agc'), flag('Push-to-talk', 'Говорить, пока зажата клавиша или кнопка', 'ptt'))
  during(el, 'voice', () => setText(state, V.chain ? { ai: 'RNNoise очищает голос на вашем устройстве', native: 'Работает обработка браузера', off: 'Голос передаётся без обработки', fallback: 'RNNoise не запустился, работает обработка браузера' }[V.chain.state] : 'Включится при входе в звонок. На музыку не влияет.'))
  during(el, 'devices', refresh); paintTick(); paintTest()
  return el
}
const audioSheet = () => sheet('Звук и микрофон', audioPanel(), { cls: 'wide' })

// ---------- view ----------
export function callsView() {
  const st = stage(), grid = tiles(), title = h('h2', { class: 'ell' }), sub = h('span', { class: 'muted' }), lock = icon('lock', 16)
  title.onclick = () => { const c = channel(viewing); if (c && canEnter(c) && !(V.mic && V.channel === c.id)) join(c.id) }
  const enter = button('Войти в звонок', () => { const c = channel(viewing); c && join(c.id) }, { icon: 'phone', cls: 'primary' })
  const add = iconButton('plus', 'Создать канал', createVoice, 'tiny')
  const empty = h('div', { class: 'empty' }, h('div', { class: 'orbits', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), icon('calls', 30)), h('h3'), h('p', { class: 'muted' }))
  const el = h('section', { class: 'view calls', data: { view: 'calls' } },
    h('aside', { class: 'panel vside' }, h('div', { class: 'panel-head' }, h('h3', { class: 'grow' }, 'Каналы'), add), channelList()),
    h('div', { class: 'room' }, h('div', { class: 'room-head' }, h('div', { class: 'grow' }, h('div', { class: 'row' }, lock, title), sub), iconButton('sliders', 'Звук и микрофон', audioSheet), enter), st.el, grid.box, empty))
  const draw = () => {
    if (!channel(viewing)) viewing = V.channel || 'main'
    const c = channel(viewing)
    if (!c) return
    const n = inside(viewing).length, mine = V.mic && V.channel === viewing, ok = canEnter(c)
    setText(title, c.name); title.classList.toggle('joinable', !mine && ok); lock.hidden = !c.locked; add.hidden = !S.host
    setText(sub, n ? ends(n) + (mine ? ', вы в звонке' : '') : c.locked ? 'Закрытый канал' : 'Никого нет')
    enter.hidden = !!mine; enter.disabled = !S.connected || V.joining
    setText($('span:last-child', enter), V.joining && V.channel === viewing ? 'Подключаем' : !ok ? 'Попросить впустить' : V.mic ? 'Перейти сюда' : 'Войти в звонок')
    setIcon($('.ic', enter), ok ? 'phone' : 'hand', 18)
    empty.hidden = n > 0; setText($('h3', empty), ok ? 'Здесь пока тихо' : 'Канал закрыт'); setText($('p', empty), ok ? 'Войдите первым. Остальные увидят вас и смогут присоединиться.' : 'Постучите, и ведущий или участники канала смогут вас впустить.')
  }
  on('state people voice view connection', () => { draw(); st.draw(); grid.draw(); X.refreshDemand() })
  el.addEventListener('click', () => { draw(); st.draw(); grid.draw(); X.refreshDemand() })
  draw(); grid.draw()
  return el
}
export const focusChannel = id => { viewing = id }

on('newshare', uid => {
  chime('share')
  if (X.available().length > 1 || S.view !== 'calls') toast(nameOf(uid) + ' показывает экран', { uid, action: { label: 'Смотреть', run: () => { viewing = V.channel; X.choose(uid); navigate('calls') } } })
})
