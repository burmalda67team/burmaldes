import { $, h, icon, setText, setAttr, S, on, prefs, iconButton, button, avatar, stack, keyed, nameOf, person, hostPerson, profile, ago, plural, me } from './core.js'
import { V, join, canEnter } from './voice.js'
import { createSleeve } from './deck.js'
import { M } from './music.js'
import { nowPlaying, spinning, routeLabel, mainButton, reactionBar, activeStream, streamPicker, startSheet } from './player.js'
import { profileCard, inviteSheet, activityOf } from './people.js'
import { lastMessages, jump } from './chat.js'
import { createVoice } from './calls.js'

const card = (title, link, ...body) => h('section', { class: 'panel card' }, h('div', { class: 'panel-head' }, h('h3', { class: 'grow' }, title), link), ...body)

const EVENTS = {
  join: () => 'в комнате', host: () => 'теперь ведёт комнату', air: () => 'начинает эфир', share: () => 'показывает экран',
  voice: x => 'в канале «' + (S.channels.find(c => c.id === x.channel)?.name || 'удалённый канал') + '»', song: x => 'предлагает «' + x.text + '»'
}

function hero(nav) {
  const sleeve = createSleeve(), pill = h('span', { class: 'pill status' }, h('i'), h('span')), title = h('h2', { class: 'ell2' }), artist = h('p', { class: 'muted ell' }), host = h('button', { class: 'hostline', onclick: e => { const st = activeStream(), p = st ? person(st.uid) : hostPerson(); if (p) profileCard(e.currentTarget, p.id) } }), who = h('div', { class: 'listeners' })
  const own = button('Своя волна', startSheet, { icon: 'radio', cls: 'soft' })
  const el = h('section', { class: 'panel hero' }, h('div', { class: 'aura' }),
    h('button', { class: 'hero-art', 'aria-label': 'Открыть плеер', onclick: () => nav('music') }, sleeve.el),
    h('div', { class: 'hero-info' }, h('div', { class: 'row wrap' }, pill, who), streamPicker(), h('div', { class: 'hero-title' }, title, artist), host, h('div', { class: 'row wrap' }, mainButton(), own, reactionBar('small'))), h('div', { class: 'floats' }))
  let key = ''
  const paint = () => {
    const n = nowPlaying(), [label, tone] = routeLabel(), st = activeStream(), p = st ? person(st.uid) : hostPerson(), list = st && !st.local ? S.people.filter(x => x.playing && x.listenTo === st.uid) : []
    own.hidden = M.broadcasting || (!st && !M.playing)
    sleeve.set(spinning(), n.art); setText($('span', pill), label); pill.dataset.tone = tone
    setText(title, n.title); setText(artist, n.artist)
    const k = [p?.id, p?.name, !!st, st?.local, list.map(x => x.id)].join()
    if (k === key) return
    key = k
    host.hidden = !p; if (p) host.replaceChildren(avatar(p.id, 26), h('span', null, st?.local ? 'Только для вас' : st ? 'Волна' : 'Ведущий'), h('b', { class: 'ell' }, p.id === S.id ? 'вы' : p.name))
    who.replaceChildren(...(list.length ? [stack(list.map(x => x.id), 24, 5), h('span', { class: 'muted small' }, list.length + ' ' + plural(list.length, 'слушатель', 'слушателя', 'слушателей'))] : []))
  }
  on('music state songs people connection profiles', paint); paint()
  return el
}

function voiceCard(nav) {
  const list = h('div', { class: 'rows' }), add = h('button', { class: 'link', onclick: createVoice }, 'Создать')
  const draw = () => { add.hidden = !S.host; keyed(list, S.channels, c => c.id, c => h('div', { class: 'opt hv' }, h('button', { class: 'hv-main', onclick: () => { const cur = S.channels.find(x => x.id === c.id); nav('calls', c.id); if (cur && canEnter(cur)) join(c.id) } }, h('span', { class: 'hv-ic' }, icon('volume', 18)), h('span', { class: 'grow' }, h('b', { class: 'ell' }), h('small')), h('span', { class: 'hv-faces' })), button('Войти', () => join(c.id), { cls: 'small' })), (el, c) => {
    const inside = S.people.filter(p => p.voice && p.channel === c.id), mine = V.mic && V.channel === c.id, k = inside.map(p => p.id).join() + c.locked
    setText($('b', el), c.name); setText($('small', el), mine ? 'Вы здесь' : inside.length ? inside.length + ' в звонке' : c.locked ? 'Закрытый' : 'Свободно')
    el.classList.toggle('mine', !!mine); el.classList.toggle('busy', inside.length > 0)
    if (el.dataset.k !== k) { el.dataset.k = k; $('.hv-faces', el).replaceChildren(...(inside.length ? [stack(inside.map(p => p.id), 24, 3)] : [])); $('.hv-ic', el).replaceChildren(icon(c.locked ? 'lock' : 'volume', 18)) }
    const b = $('.btn', el); b.hidden = !!mine; b.disabled = !S.connected || V.joining; setText($('span', b), !canEnter(c) ? 'Постучать' : V.mic ? 'Перейти' : 'Войти')
  }) }
  on('state people voice connection', draw); draw()
  return card('Голосовые каналы', add, list)
}

function peopleCard(nav) {
  const list = h('div', { class: 'faces' })
  const draw = () => {
    keyed(list, [...S.people].sort((a, b) => b.host - a.host), p => p.id, p => h('button', { class: 'face', onclick: e => profileCard(e.currentTarget, p.id) }, h('span', { class: 'presence' }, avatar(p.id, 48)), h('b', { class: 'ell' }), h('small', { class: 'ell' })), (el, p) => { setText($('b', el), p.id === S.id ? 'Вы' : p.name); setText($('small', el), profile(p.id)?.status || activityOf(p)); $('.presence', el).classList.toggle('dnd', !!profile(p.id)?.dnd) })
    if (!list.lastChild?.classList.contains('add')) { list.querySelector('.add')?.remove(); list.append(h('button', { class: 'face add', onclick: inviteSheet }, h('span', { class: 'plus' }, icon('invite', 20)), h('b', null, 'Пригласить'))) }
  }
  on('state people profiles', draw); draw()
  return card('Онлайн', h('button', { class: 'link', onclick: () => nav('people') }, 'Все'), list)
}

function queueCard(nav) {
  const list = h('div', { class: 'rows' }), none = h('p', { class: 'muted blank' }, 'Очередь пуста. Предложите трек, который хочется услышать.')
  const draw = () => {
    const songs = S.songs.filter(s => !s.done).slice(0, 4)
    none.hidden = songs.length > 0
    keyed(list, songs, s => s.seq, s => h('button', { class: 'opt', onclick: () => nav('queue') }, h('span', { class: 'qn' }), h('span', { class: 'grow' }, h('b', { class: 'ell' }), h('small', { class: 'ell' })), h('span', { class: 'votes' }, icon('heart', 14), h('em'))), (el, s) => { setText($('.qn', el), s.state === 'now' ? '▸' : songs.indexOf(s) + 1); setText($('b', el), s.text); setText($('small', el), s.state === 'now' ? 'Играет сейчас' : s.state === 'next' ? 'Следующий' : nameOf(s.uid, s.name)); setText($('em', el), s.score); el.classList.toggle('now', s.state === 'now') })
  }
  on('songs profiles', draw); draw()
  return card('Очередь', h('button', { class: 'link', onclick: () => nav('queue') }, 'Предложить'), list, none)
}

function feedCard(nav) {
  const list = h('div', { class: 'rows events' }), none = h('p', { class: 'muted blank' }, 'Здесь появятся сообщения и события комнаты.')
  const draw = () => {
    const items = [...S.activity.filter(a => EVENTS[a.kind]).map(a => ({ key: 'a' + a.seq, stamp: a.stamp, uid: a.uid, name: a.name, text: EVENTS[a.kind](JSON.parse(a.extra || '{}')) })), ...lastMessages(6).map(m => ({ key: 'm' + m.seq, stamp: m.stamp, uid: m.uid, name: m.name, text: m.body, m }))].sort((a, b) => b.stamp - a.stamp).slice(0, 6)
    none.hidden = items.length > 0
    keyed(list, items, i => i.key, i => h('button', { class: 'ev' + (i.m ? ' said' : ''), onclick: e => { if (i.m) { nav('chat'); jump(i.m.seq, i.m.channel) } else profileCard(e.currentTarget, i.uid, i.name) } }, avatar(i.uid, 28, i.name), h('span', { class: 'grow clamp' }, h('b'), ' ', h('span')), h('time')), (el, i) => { setText($('b', el), nameOf(i.uid, i.name)); setText($('b + span', el), i.text); setText($('time', el), ago(i.stamp).replace(' назад', '')) })
  }
  on('activity chatter state profiles view minute', draw); draw()
  return card('Что происходит', h('button', { class: 'link', onclick: () => nav('chat') }, 'Открыть чат'), list, none)
}

export function greeting() {
  const t = new Date().getHours(), name = me()?.name || prefs.name
  return (t < 5 ? 'Доброй ночи' : t < 12 ? 'Доброе утро' : t < 18 ? 'Добрый день' : 'Добрый вечер') + (name ? ', ' + name : '')
}
export function homeView(nav) {
  return h('section', { class: 'view home', data: { view: 'home' } }, hero(nav), voiceCard(nav), peopleCard(nav), queueCard(nav), feedCard(nav))
}
