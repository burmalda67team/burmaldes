import { $, h, icon, setText, setAttr, S, on, during, prefs, setPref, iconButton, button, slider, segmented, avatar, drawAvatar, keyed, menu, sheet, confirmSheet, askText, toast, person, profile, nameOf, ago, plural } from './core.js'
import { command } from './net.js'
import { V, peerPref, setPeer, canEnter, join } from './voice.js'
import { begin } from './music.js'
import { mention } from './chat.js'
import { tabCapture, companion, companionAudio } from './bridge.js'

const inMyCall = p => !!V.mic && p?.voice && p.channel === V.channel && p.id !== S.id

export function roleOf(p) { return p.host ? 'Ведущий' : p.trusted ? 'Вход по коду' : 'Гость по приглашению' }
export function activityOf(p) {
  if (!p) return ''
  if (p.share) return 'Показывает экран'
  if (p.voice) return 'В канале «' + (S.channels.find(c => c.id === p.channel)?.name || 'Звонок') + '»'
  if (p.mode) return 'Ведёт эфир'
  if (p.playing && p.listenTo) return 'Слушает ' + nameOf(p.listenTo)
  if (p.playing) return 'Ждёт эфир'
  return 'В комнате'
}

// ---------- actions on a person ----------
function hostActions(p) {
  if (!S.host || p.id === S.id) return []
  return [
    '-',
    p.voice && { icon: p.silenced ? 'mic' : 'micOff', label: p.silenced ? 'Вернуть микрофон' : 'Выключить микрофон для всех', run: () => command('voiceMute', { uid: p.id, value: !p.silenced }) },
    p.voice && { icon: 'move', label: 'Перенести в канал', run: () => moveSheet(p) },
    p.voice && { icon: 'phoneOff', label: 'Отключить от звонка', run: () => command('voiceKick', { uid: p.id }) },
    p.trusted && { icon: 'crown', label: 'Передать права ведущего', run: async () => { if (await confirmSheet('Передать права ведущего?', p.name + ' сможет управлять каналами, очередью и участниками. Ваша музыка продолжит играть.', 'Передать', false)) command('handoff', { uid: p.id }) } },
    { icon: 'kick', label: 'Удалить из комнаты', danger: true, run: () => removePerson(p.id) }
  ]
}
async function removePerson(uid) {
  if (await confirmSheet('Удалить ' + nameOf(uid) + '?', 'Доступ на устройстве участника прекратится. Чтобы вернуться, понадобится код или новое приглашение.', 'Удалить')) command('remove', { uid })
}
function moveSheet(p) {
  const s = sheet('Куда перенести?', h('div', { class: 'rows' }, S.channels.filter(c => c.id !== p.channel).map(c => h('button', { class: 'opt', onclick: () => { command('voiceMove', { uid: p.id, key: c.id }); s.close() } }, icon(c.locked ? 'lock' : 'volume', 18), h('b', { class: 'grow' }, c.name)))), { cls: 'small' })
}
export function personMenu(anchor, uid) {
  const p = person(uid)
  if (!p) return
  const muted = peerPref(uid).m
  menu(anchor, [
    { icon: 'user', label: 'Профиль', run: () => profileCard(anchor, uid) },
    uid !== S.id && { icon: 'at', label: 'Упомянуть в чате', run: () => mention(p.name) },
    inMyCall(p) && { icon: muted ? 'volume' : 'volumeOff', label: muted ? 'Снова слышать' : 'Заглушить для себя', run: () => setPeer(uid, { m: !muted }) },
    inMyCall(p) && volumeRow(uid),
    ...hostActions(p)
  ].filter(Boolean))
}
function volumeRow(uid) {
  const out = h('output', null, peerPref(uid).v + '%')
  return h('div', { class: 'menu-slot volume' }, icon('volume', 17), slider({ max: 200, step: 5, value: peerPref(uid).v, label: 'Громкость: ' + nameOf(uid), oninput: v => { setText(out, v + '%'); setPeer(uid, { v }) } }), out)
}

export function profileCard(anchor, uid, fallback) {
  const p = person(uid), pr = profile(uid), mine = uid === S.id
  const at = anchor instanceof Element && anchor.isConnected ? anchor : { x: innerWidth / 2 - 140, y: innerHeight / 3 }
  const card = h('div', { class: 'pcard', data: { color: pr?.color || 'copper' } },
    h('div', { class: 'pcard-top' }), avatar(uid, 84, fallback),
    h('div', { class: 'pcard-body' },
      h('h3', { class: 'ell' }, nameOf(uid, fallback)),
      pr?.status && h('p', { class: 'pcard-status' }, pr.status),
      h('div', { class: 'tags' }, h('span', { class: 'tag' + (p ? ' on' : '') }, p ? (pr?.dnd ? 'Не беспокоить' : 'В сети') : pr?.seen ? 'Был(а) ' + ago(pr.seen) : 'Не в сети'), p && h('span', { class: 'tag' }, roleOf(p)), p && h('span', { class: 'tag' }, activityOf(p))),
      inMyCall(p) && volumeRow(uid),
      h('div', { class: 'row wrap' },
        mine && button('Изменить профиль', () => { card.closest('.menu').hidePopover(); import('./app.js').then(m => m.navigate('settings')) }, { icon: 'edit', cls: 'small primary' }),
        !mine && button('Упомянуть', () => { card.closest('.menu').hidePopover(); mention(nameOf(uid, fallback)) }, { icon: 'at', cls: 'small soft' }),
        !mine && p && (S.host || inMyCall(p)) && iconButton('more', 'Действия', e => { const r = e.currentTarget.getBoundingClientRect(); card.closest('.menu').hidePopover(); personMenu({ x: r.left, y: r.bottom + 4 }, uid) }, 'soft'))))
  menu(at, [card], { cls: 'card nofocus' })
}

// ---------- people view ----------
export function peopleView() {
  const online = h('div', { class: 'pgrid' }), offline = h('div', { class: 'rows' }), count = h('h2'), offBox = h('section', { class: 'panel pad' }, h('h3', null, 'Не в сети'), offline)
  const make = p => h('article', { class: 'person', data: { uid: p.id } },
    h('button', { class: 'person-main', 'aria-label': 'Открыть профиль', onclick: e => profileCard(e.currentTarget, p.id) }, h('span', { class: 'presence' }, avatar(p.id, 52)), h('span', { class: 'grow' }, h('b', { class: 'ell' }), h('small', { class: 'ell st' }), h('small', { class: 'ell act' }))),
    h('span', { class: 'badge' }), iconButton('more', 'Действия', e => personMenu(e.currentTarget, p.id), 'tiny'))
  const draw = () => {
    const list = [...S.people].sort((a, b) => b.host - a.host || a.name.localeCompare(b.name, 'ru'))
    setText(count, list.length + ' ' + plural(list.length, 'участник', 'участника', 'участников') + ' в комнате')
    keyed(online, list, p => p.id, make, (el, p) => {
      const pr = profile(p.id)
      setText($('b', el), p.name + (p.id === S.id ? ' (вы)' : '')); setText($('.st', el), pr?.status || roleOf(p)); setText($('.act', el), activityOf(p))
      const badge = $('.badge', el); badge.hidden = !p.host; setText(badge, 'Ведущий')
      $('.presence', el).classList.toggle('dnd', !!pr?.dnd); el.dataset.color = pr?.color || 'copper'
    })
    const away = [...S.profiles.values()].filter(p => p.member && !person(p.uid) && p.seen).sort((a, b) => b.seen - a.seen).slice(0, 30)
    offBox.hidden = !away.length
    keyed(offline, away, p => p.uid, p => h('div', { class: 'opt' }, avatar(p.uid, 34), h('span', { class: 'grow' }, h('b', { class: 'ell' }), h('small')), iconButton('kick', 'Закрыть доступ', () => removePerson(p.uid), 'tiny')), (el, p) => { setText($('b', el), p.name); setText($('small', el), ago(p.seen)); $('.ib', el).hidden = !S.host })
  }
  on('people state profiles view', draw); draw()
  return h('section', { class: 'view people', data: { view: 'people' } },
    h('div', { class: 'room-head' }, h('div', { class: 'grow' }, count, h('span', { class: 'muted small' }, 'Одновременно в комнате помещается 12 человек')), button('Пригласить', () => inviteSheet(), { icon: 'invite', cls: 'primary' })), online, offBox)
}

// ---------- invitations ----------
let inviteBox
export function inviteSheet() {
  if (!S.host) {
    const host = S.people.find(p => p.host)
    sheet('Пригласить друга', null, {
      cls: 'small', lead: (host ? 'Личные ссылки создаёт ведущий, сейчас это ' + host.name + '. ' : 'Личные ссылки создаёт ведущий. ') + 'Можно отправить адрес комнаты: для входа другу понадобится код.',
      actions: [button('Скопировать адрес', e => copy(location.origin + '/', e.currentTarget), { icon: 'copy', cls: 'primary' })]
    })
    return
  }
  const list = inviteBox = h('div', { class: 'rows' }, h('i', { class: 'sk', style: 'height:44px;width:100%' }))
  const input = h('input', { class: 'field', placeholder: 'Для кого, например «Маша»', maxlength: '32', 'aria-label': 'Для кого приглашение' })
  sheet('Пригласить друга', h('div', { class: 'form' }, h('form', { class: 'row', onsubmit: e => { e.preventDefault(); if (command('invite', { label: input.value })) input.value = '' } }, input, h('button', { class: 'btn primary', type: 'submit' }, 'Создать')), list), { lead: 'По личной ссылке можно войти без кода. Если отозвать ссылку, все вошедшие по ней потеряют доступ.' })
  input.focus(); command('invites')
}
export async function copy(text, b) {
  try { await navigator.clipboard.writeText(text); const s = $('span:last-child', b), was = s.textContent; setText(s, 'Скопировано'); setTimeout(() => setText(s, was), 1600) } catch { askText('Скопируйте вручную', { value: text, max: 300, yes: 'Закрыть' }) }
}
export function drawInvites(items) {
  if (!inviteBox?.isConnected) return
  if (!items.length) return inviteBox.replaceChildren(h('p', { class: 'muted' }, 'Активных приглашений нет. Создайте первую ссылку.'))
  inviteBox._rows = null
  inviteBox.replaceChildren(...items.map(i => h('div', { class: 'opt' }, icon('link', 18), h('span', { class: 'grow' }, h('b', { class: 'ell' }, i.label), h('small', null, i.used ? 'Вошли: ' + i.used : 'Ещё не использована')), button('Копировать', e => copy(location.origin + '/#invite=' + i.id, e.currentTarget), { cls: 'small soft' }), iconButton('trash', 'Отозвать', async () => { if (await confirmSheet('Отозвать «' + i.label + '»?', i.used ? 'Участники, вошедшие по этой ссылке, сразу выйдут из комнаты.' : 'Ссылка перестанет работать.', 'Отозвать')) command('revoke', { key: i.id }) }, 'tiny'))))
}

// ---------- starting the broadcast ----------
const inZen = () => !tabCapture() && !!navigator.mediaDevices?.getDisplayMedia
const zenSteps = () => h('div', { class: 'form' }, h('ol', { class: 'steps' },
  ['Введите в адресной строке about:config, найдите xpinstall.signatures.required и переключите на false. Без этого браузер не примет расширение не из магазина.', 'Нажмите кнопку ниже. Браузер спросит дважды: разрешите сайту установку и добавьте расширение.', 'Обновите вкладки Volna и Яндекс Музыки.'].map((t, i) => h('li', null, h('b', null, String(i + 1)), h('span', null, t)))),
  h('p', { class: 'muted small' }, 'Этот параметр отключает проверку подписи у всех расширений, поэтому не ставьте файлы из неизвестных источников. В обычном Firefox он не действует: нужен Zen, Firefox Developer Edition или Chrome.'))
const zenActions = () => [h('a', { class: 'btn primary', href: '/volna-companion.xpi' }, icon('plus', 18), h('span', null, 'Установить расширение'))]

export function airSheet() {
  if (inZen() && !companionAudio()) return sheet('Музыка в Zen', zenSteps(), { lead: 'Zen и Firefox не умеют делиться звуком вкладки. Вместо этого звук передаст расширение Volna, и выбирать вкладку не придётся.', actions: zenActions() })
  let audience = prefs.audience === 'local' ? 'local' : 'public'
  const step = (n, title, text) => h('li', null, h('b', null, n), h('span', null, h('strong', null, title), h('small', null, text)))
  const bridged = !tabCapture() && companionAudio()
  const hint = h('p', { class: 'muted small' })
  const drawHint = () => setText(hint, audience === 'local' ? 'Музыка играет только у вас — в комнате никто не услышит. Переключить на «Всем» можно в любой момент.' : 'Вашу волну увидят все участники комнаты и смогут подключиться, чтобы слушать вместе.')
  const picker = segmented([['local', 'Только себе', 'head'], ['public', 'Всем', 'radio']], audience, v => { audience = v; setPref('audience', v); drawHint() }, 'Кто слышит волну')
  drawHint()
  const s = sheet('Включить свою волну', h('div', { class: 'form' },
    h('div', { class: 'field-row' }, h('b', null, 'Кто слышит'), picker, hint),
    h('ol', { class: 'steps' }, ...bridged ? [
      step('1', 'Включите музыку', 'Откройте Яндекс Музыку в соседней вкладке и нажмите воспроизведение.'),
      step('2', 'Запустите волну', 'Расширение само найдёт вкладку и передаст звук, название и обложку.')] : [
      step('1', 'Включите музыку', 'Откройте «Мою волну» в соседней вкладке и нажмите воспроизведение.'),
      step('2', 'Выберите эту вкладку', 'Браузер покажет список. Подходит только вкладка, не окно и не весь экран.'),
      step('3', 'Оставьте звук включённым', 'Проверьте переключатель «Поделиться звуком вкладки». Видео не передаётся.')])), {
    lead: 'Каждый может включить свою волну — для себя или для всей комнаты.',
    actions: [h('a', { class: 'btn soft', href: 'https://music.yandex.ru/', target: '_blank', rel: 'noopener noreferrer' }, icon('external', 18), h('span', null, 'Яндекс Музыка')), button(bridged ? 'Включить' : 'Выбрать вкладку', () => { s.close(); begin(false, audience) }, { icon: 'radio', cls: 'primary' })]
  })
}
export function metadataSheet() {
  const ready = companion(), zen = inZen()
  sheet('Название и обложка трека', h('div', { class: 'form' },
    h('p', null, 'Браузер не разрешает одной странице читать данные другой вкладки, поэтому сама Volna не знает, какой трек играет.'),
    h('p', null, 'Это решает небольшое расширение «Volna: музыка в комнату» из папки проекта ', h('code', null, 'extension'), '. Оно читает только название, исполнителя и обложку, которые Яндекс Музыка сама показывает системе, и передаёт их в вашу вкладку Volna. Через него же участники переключают треки и ставят паузу.'),
    zen ? !ready && zenSteps() : h('ol', { class: 'steps' }, ['Откройте chrome://extensions и включите режим разработчика.', 'Нажмите «Загрузить распакованное расширение» и выберите папку extension.', 'Обновите вкладки Volna и Яндекс Музыки.'].map((t, i) => h('li', null, h('b', null, String(i + 1)), h('span', null, t)))),
    h('div', { class: 'note' + (ready ? ' ok' : '') }, icon(ready ? 'check' : 'music', 18), ready ? 'Расширение подключено. Название появится, когда начнётся трек.' : 'Без расширения отметьте трек в очереди кнопкой «Играет сейчас»: слушатели увидят заявку.')), { actions: zen && !ready ? zenActions() : undefined })
}

// ---------- knocking ----------
export function knocked(uid, channel) {
  const c = S.channels.find(c => c.id === channel)
  if (c) toast(nameOf(uid) + ' просит впустить в «' + c.name + '»', { uid, ms: 20000, action: { label: 'Впустить', run: () => command('grant', { key: channel, uid }) } })
}
export function granted(channel) {
  const c = S.channels.find(c => c.id === channel)
  toast('Вас впустили в «' + (c?.name || 'канал') + '»', { icon: 'unlock', ms: 12000, action: { label: 'Войти', run: () => { const c = S.channels.find(c => c.id === channel); if (c && canEnter(c)) join(channel) } } })
}
