import { $, h, icon, setText, setAttr, S, on, prefs, setPref, ACCENTS, DEFAULT_KEYS, button, slider, segmented, toggle, avatar, drawAvatar, profile, me, toast, chime } from './core.js'
import { command } from './net.js'
import { audioPanel } from './calls.js'
import { metadataSheet } from './people.js'
import { routeLabel } from './player.js'

const row = (title, text, control) => h('div', { class: 'opt' }, h('span', { class: 'grow' }, h('b', null, title), text && h('small', null, text)), control)
const block = (id, title, ...body) => h('section', { class: 'panel pad set', id: 'set-' + id }, h('h3', null, title), ...body)

export function saveProfile(patch = {}) {
  const p = profile(S.id) || {}
  return command('profile', { name: p.name, status: p.status, color: p.color, dnd: prefs.dnd, ...patch })
}

// Avatars are cropped to a square and encoded on the device; the original photo never leaves it.
async function shrink(file) {
  const bmp = await createImageBitmap(file), side = Math.min(bmp.width, bmp.height), c = document.createElement('canvas')
  c.width = c.height = 192
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'
  g.fillStyle = '#1b1b1c'; g.fillRect(0, 0, 192, 192)
  g.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 192, 192); bmp.close()
  for (const [type, q] of [['image/webp', .86], ['image/jpeg', .84], ['image/jpeg', .6]]) {
    const blob = await new Promise(r => c.toBlob(r, type, q))
    if (blob && blob.type === type && blob.size < 58000) return blob
  }
  throw Error('size')
}

function profileBlock() {
  const face = avatar(S.id, 96), file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Файл аватарки' })
  const name = h('input', { class: 'field', maxlength: '24', 'aria-label': 'Имя', autocomplete: 'nickname' }), status = h('input', { class: 'field', maxlength: '60', placeholder: 'Например, «слушаю в наушниках»', 'aria-label': 'Статус' })
  const remove = button('Удалить фото', async () => { const r = await fetch('/avatar', { method: 'DELETE' }).catch(() => null); if (!r?.ok) toast('Не удалось удалить фото.', { tone: 'bad' }) }, { cls: 'soft small' })
  const pick = button('Загрузить фото', () => file.click(), { icon: 'camera', cls: 'small' })
  const upload = async f => {
    if (!f) return
    pick.disabled = true
    try {
      const r = await fetch('/avatar', { method: 'PUT', body: await shrink(f) })
      toast(r.ok ? 'Фото обновлено' : r.status === 429 ? 'Слишком часто. Подождите минуту.' : 'Сервер не принял фото.', { icon: r.ok ? 'check' : 'camera', tone: r.ok ? '' : 'bad' })
    } catch { toast('Этот файл не похож на изображение.', { icon: 'camera', tone: 'bad' }) }
    pick.disabled = false; file.value = ''
  }
  file.onchange = () => upload(file.files[0])
  const colors = h('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Цвет профиля' }, ACCENTS.map(([id, label]) => h('button', { role: 'radio', 'aria-label': label, data: { color: id, tip: label }, onclick: () => saveProfile({ color: id }) })))
  const save = h('button', { class: 'btn primary small', type: 'submit' }, 'Сохранить')
  const dirty = () => { const p = profile(S.id) || {}; save.disabled = !name.value.trim() || (name.value.trim() === p.name && status.value.trim() === (p.status || '')) }
  const form = h('form', { class: 'form', onsubmit: e => { e.preventDefault(); if (saveProfile({ name: name.value.trim(), status: status.value.trim() })) { setPref('name', name.value.trim()); toast('Профиль сохранён', { icon: 'check', ms: 1800 }) } } },
    h('label', { class: 'field-row' }, h('b', null, 'Имя'), name), h('label', { class: 'field-row' }, h('b', null, 'Статус'), status), h('div', { class: 'field-row' }, h('b', null, 'Цвет профиля'), colors), h('div', { class: 'row' }, save))
  name.oninput = status.oninput = dirty
  const drop = h('div', { class: 'face-edit' }, face, h('div', { class: 'row wrap' }, pick, remove), h('small', { class: 'muted' }, 'Можно перетащить сюда файл'), file)
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over') }; drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); upload(e.dataTransfer.files[0]) }
  const paint = () => {
    const p = profile(S.id)
    if (!p) return
    face.dataset.uid = S.id; drawAvatar(face); remove.hidden = !p.av
    if (document.activeElement !== name) name.value = p.name
    if (document.activeElement !== status) status.value = p.status || ''
    for (const b of colors.children) setAttr(b, 'aria-checked', b.dataset.color === p.color)
    dirty()
  }
  on('profiles', paint); paint()
  return block('profile', 'Профиль', h('div', { class: 'profile-edit' }, drop, form), row('Не беспокоить', 'Без звуков и уведомлений. Участники увидят отметку в вашем профиле.', bindToggle('dnd', () => saveProfile())))
}
function bindToggle(key, after) {
  const t = toggle(prefs[key], v => { setPref(key, v); after?.(v) }, key)
  on('pref', k => { if (k === key) setAttr(t, 'aria-checked', prefs[key]) })
  return t
}

function lookBlock() {
  const accents = h('div', { class: 'swatches big', role: 'radiogroup', 'aria-label': 'Акцентный цвет' }, ACCENTS.map(([id, label]) => h('button', { role: 'radio', 'aria-label': label, 'aria-checked': String(prefs.accent === id), data: { color: id, tip: label }, onclick: () => setPref('accent', id) })))
  on('pref', k => { if (k === 'accent') for (const b of accents.children) setAttr(b, 'aria-checked', b.dataset.color === prefs.accent) })
  const out = h('output', null, prefs.glass + '%')
  return block('look', 'Оформление',
    h('div', { class: 'field-row' }, h('b', null, 'Тема'), segmented([['dark', 'Тёмная', 'moon'], ['light', 'Светлая', 'sun'], ['auto', 'Как в системе', 'auto']], prefs.theme, v => setPref('theme', v), 'Тема')),
    h('div', { class: 'field-row' }, h('b', null, 'Акцентный цвет'), accents),
    h('div', { class: 'field-row' }, h('div', { class: 'row' }, h('b', { class: 'grow' }, 'Прозрачность панелей'), out), slider({ value: prefs.glass, step: 5, label: 'Прозрачность панелей', oninput: v => { setText(out, v + '%'); setPref('glass', v) } }), h('small', { class: 'muted' }, 'Ноль полностью отключает размытие. Это снижает нагрузку на слабой видеокарте.')),
    h('div', { class: 'field-row' }, h('b', null, 'Анимации'), segmented([['auto', 'Как в системе'], ['full', 'Полные'], ['reduced', 'Минимум']], prefs.motion, v => setPref('motion', v), 'Анимации')))
}

const KEY_NAMES = { mic: 'Микрофон', deaf: 'Звук звонка', ptt: 'Push-to-talk (удерживать)', chat: 'Чат сбоку', listen: 'Слушать или остановить', full: 'Полноэкранный плеер' }
export const keyLabel = c => c === 'Space' ? 'Пробел' : c.replace(/^Key|^Digit/, '').replace('Backquote', '`').replace('Arrow', '')
function keysBlock() {
  const box = h('div', { class: 'rows' })
  const paint = () => box.replaceChildren(...Object.entries(KEY_NAMES).map(([k, label]) => {
    const b = h('button', { class: 'keycap', 'aria-label': 'Изменить клавишу: ' + label, onclick: () => {
      setText(b, 'Нажмите клавишу'); b.classList.add('wait')
      const done = e => {
        e.preventDefault(); e.stopPropagation(); removeEventListener('keydown', done, true); removeEventListener('pointerdown', cancel, true)
        if (e.code !== 'Escape' && !/^(Control|Alt|Shift|Meta|Tab|Enter)/.test(e.code)) {
          const taken = Object.keys(prefs.keys).find(x => x !== k && prefs.keys[x] === e.code)
          if (taken) toast('Клавиша занята: ' + KEY_NAMES[taken], { icon: 'keyboard' })
          else setPref('keys', { ...prefs.keys, [k]: e.code })
        }
        paint()
      }
      const cancel = () => { removeEventListener('keydown', done, true); removeEventListener('pointerdown', cancel, true); paint() }
      addEventListener('keydown', done, true); setTimeout(() => addEventListener('pointerdown', cancel, true))
    } }, keyLabel(prefs.keys[k]))
    return row(label, '', b)
  }), row('Быстрые команды', '', h('span', { class: 'keycap fixed' }, 'Ctrl K')), row('Разделы', '', h('span', { class: 'keycap fixed' }, 'Ctrl 1…7')))
  paint()
  return block('keys', 'Горячие клавиши', h('p', { class: 'muted small' }, 'Работают, когда открыта вкладка Volna и курсор не в поле ввода.'), box, button('Вернуть исходные', () => { setPref('keys', { ...DEFAULT_KEYS }); paint() }, { cls: 'small soft' }))
}

function alertsBlock() {
  const desk = bindToggle('desktop', async v => {
    if (!v) return
    const ok = window.Notification && (Notification.permission === 'granted' || await Notification.requestPermission() === 'granted')
    if (!ok) { setPref('desktop', false); toast('Браузер запретил уведомления. Разрешите их в настройках сайта.', { icon: 'bellOff', tone: 'bad' }) }
  })
  const level = segmented([['all', 'Все'], ['mentions', 'Упоминания'], ['off', 'Выключены']], prefs.notify, v => setPref('notify', v), 'Уведомления чата')
  on('pref', k => { if (k === 'notify') level.set(prefs.notify) })
  return block('alerts', 'Уведомления и звуки',
    h('div', { class: 'field-row' }, h('b', null, 'Сообщения чата'), level),
    row('Уведомления на рабочем столе', 'Когда вкладка свёрнута', desk), row('Звуки интерфейса', 'Вход в звонок, сообщения, микрофон', bindToggle('sounds')),
    h('div', { class: 'field-row' }, h('b', null, 'Громкость звуков'), slider({ value: prefs.soundVolume, label: 'Громкость звуков', oninput: v => setPref('soundVolume', v), onchange: () => chime('message') })))
}

function roomBlock(actions) {
  const link = h('small')
  const paint = () => setText(link, routeLabel()[0])
  on('music state connection', paint); paint()
  return block('room', 'Комната',
    row('Соединение', '', link), row('Доступ', 'Войти можно по коду или личной ссылке. Страница не показывает код.', icon('shield', 20)),
    row('Название и обложка трека', 'Для ведущего: как передать их слушателям', button('Подробнее', metadataSheet, { cls: 'small soft' })),
    row('Переключать треки могут все', 'Действует, когда вы ведёте эфир с расширением Volna. Выключите, чтобы оставить управление себе.', bindToggle('sharedControl')),
    row('Как связаны участники', 'Музыка, голос и экраны идут напрямую между браузерами, поэтому участники могут видеть сетевые адреса друг друга.', null),
    row('Выйти из комнаты', 'Доступ на этом устройстве удалится', button('Выйти', actions.exit, { icon: 'exit', cls: 'small danger' })))
}

export function settingsView(actions) {
  const tabs = [['profile', 'Профиль', 'user'], ['look', 'Оформление', 'palette'], ['audio', 'Звук', 'mic'], ['alerts', 'Уведомления', 'bell'], ['keys', 'Клавиши', 'keyboard'], ['room', 'Комната', 'shield']]
  const blocks = { profile: profileBlock(), look: lookBlock(), audio: block('audio', 'Звук и микрофон', audioPanel()), alerts: alertsBlock(), keys: keysBlock(), room: roomBlock(actions) }
  const nav = h('nav', { class: 'setnav', 'aria-label': 'Разделы настроек' }), body = h('div', { class: 'setbody' })
  const show = id => { body.replaceChildren(blocks[id]); for (const b of nav.children) setAttr(b, 'aria-current', b.dataset.id === id) }
  nav.append(...tabs.map(([id, label, i]) => h('button', { data: { id }, onclick: () => show(id) }, icon(i, 18), h('span', null, label))))
  show('profile')
  return h('section', { class: 'view settings', data: { view: 'settings' } }, nav, body)
}
