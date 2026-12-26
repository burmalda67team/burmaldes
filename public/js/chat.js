import { $, $$, h, icon, setIcon, setText, setAttr, S, on, emit, prefs, setPref, iconButton, avatar, drawAvatar, keyed, menu, confirmSheet, askText, toast, chime, nameOf, clock, plural, mobile, calm } from './core.js'
import { command, live, send } from './net.js'
import { profileCard } from './people.js'

const QUICK = ['👍', '❤️', '😂', '🔥', '😮', '😢']
const EMOJI = {
  'Лица': '😀 😃 😄 😁 😆 😅 😂 🤣 😊 😇 🙂 😉 😌 😍 🥰 😘 😋 😛 😜 🤪 🤨 🧐 🤓 😎 🥳 😏 😒 😞 😔 😟 🙁 😣 😫 🥺 😢 😭 😤 😠 😡 🤯 😳 🥵 🥶 😱 😨 🤗 🤔 🤭 🤫 😶 😐 😬 🙄 😮 😴 🤤 😵 🤐 🥴 🤢 🤧 😷 🤠 😈 👻 💀 🤖 👽 💩',
  'Жесты': '👍 👎 👌 🤌 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👋 🖐️ ✋ 👏 🙌 🫶 🤲 🤝 🙏 💪 ✍️ 👀 🧠 🫡 🤷 🤦 🙋 🕺 💃',
  'Сердца': '❤️ 🧡 💛 💚 💙 💜 🤎 🖤 🤍 💔 ❤️‍🔥 💕 💖 💘 💝 ✨ ⭐ 🌟 💫 🔥 💯 ⚡ 💥 🎉 🎊 ✅ ❌ ❓ ❗ 💤',
  'Музыка': '🎵 🎶 🎧 🎤 🎸 🎹 🥁 🎷 🎺 🎻 🪕 🎼 🔊 🔇 📻 💿 📀 🎬 🎮 🕹️ 🎲 🎯 🏆 🥇',
  'Природа': '🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🐔 🐧 🦆 🦉 🐺 🐝 🦋 🐢 🐙 🐳 🐬 🌵 🎄 🌲 🌴 🍀 🍁 🌸 🌹 🌻 🌙 ☀️ ⛅ 🌧️ ❄️ ☃️ 🌊 🌈',
  'Еда': '🍎 🍊 🍋 🍌 🍉 🍇 🍓 🍒 🍑 🥑 🍅 🌶️ 🍞 🧀 🍳 🥓 🍔 🍟 🍕 🌭 🌮 🍣 🍜 🍦 🍩 🍪 🎂 🍫 🍿 ☕ 🍵 🥤 🍺 🍻 🥂 🍷 🍹'
}
const rooms = new Map()
const room = id => rooms.get(id) || rooms.set(id, { messages: new Map(), more: false, loaded: false, asked: false, pins: [], read: 0, n: 0, m: 0, divider: 0 }).get(id)
const outbox = new Map(), typing = new Map()
let current = prefs.text, replyTo = 0, editId = 0, jumpTo = 0, root, feed, input, docked = false, searching = '', recents = []
try {
  const saved = JSON.parse(localStorage['volna.emoji'] || '[]')
  if (Array.isArray(saved)) recents = saved
} catch {}
let drafts = {}
try { drafts = JSON.parse(localStorage['volna.drafts'] || '{}') } catch {}

export const unread = () => { let n = 0, m = 0; for (const t of S.texts) { const r = room(t.id); n += r.n; m += r.m } return { n, m } }
const visible = () => !document.hidden && !!feed?.offsetParent
const atEnd = () => feed.scrollHeight - feed.clientHeight - feed.scrollTop < 60
const myName = () => S.profiles.get(S.id)?.name || prefs.name

// ---------- reading ----------
let readTimer
function markRead() {
  const r = room(current)
  if (!visible() || !atEnd() || !r.loaded || !document.hasFocus()) return
  const top = Math.max(0, ...r.messages.keys())
  if (top <= r.read && !r.n) return
  r.read = Math.max(r.read, top); r.n = r.m = 0
  clearTimeout(readTimer); const id = current, seq = r.read
  readTimer = setTimeout(() => { if (live()) send({ room: { op: 'read', channel: id, seq } }) }, 500)
  emit('unread')
}
function load(id) {
  const r = room(id)
  if (r.loaded || r.asked || !live() || !S.texts.some(t => t.id === id)) return
  r.asked = true; command('page', { channel: id })
}
export function openChannel(id) {
  if (!S.texts.some(t => t.id === id)) id = 'general'
  if (id !== current) { saveDraft(); composeReset(false); current = id; setPref('text', id); closeSearch(); restoreDraft() }
  const r = room(id)
  r.divider = r.n ? r.read : 0
  load(id); draw(true); emit('unread')
}

// ---------- incoming ----------
export function receive(m) {
  if (m.texts) { for (const [id, u] of Object.entries(m.unread || {})) Object.assign(room(id), { read: u.read, n: u.n, m: u.m }); for (const r of rooms.values()) r.loaded = r.asked = false; restoreDraft(); load(current); emit('unread') }
  if (m.pins) { room(m.channel).pins = m.pins; drawHead() }
  if (m.found) return drawFound(m)
  if (m.page) {
    const r = room(m.channel), had = r.messages.size
    if (!m.before && !m.from && had && m.page.length && m.page[0].seq > Math.max(...r.messages.keys())) r.messages.clear()
    if (!m.before || m.page.length) r.more = m.more || (!m.before && !m.from && had > 0 && r.messages.size > 0 && r.more)
    if (m.before && !m.page.length) r.more = false
    r.loaded = true; r.asked = false
    for (const x of m.page) { r.messages.set(x.seq, x); if (x.uid === S.id) outbox.delete(x.cid) }
    if (m.channel === current) { draw(!had && !m.before, !!m.before); if (jumpTo) { const seq = jumpTo; jumpTo = 0; reveal(seq) } }
  }
  const x = m.message || m.update
  if (x) {
    const r = room(x.channel), fresh = m.message && !r.messages.has(x.seq)
    if (x.uid === S.id) outbox.delete(x.cid)
    if (fresh ? r.loaded : r.messages.has(x.seq)) r.messages.set(x.seq, x)
    for (const q of r.messages.values()) if (q.reply === x.seq && m.update) q.quote = { seq: x.seq, uid: x.uid, name: x.name, body: x.body.slice(0, 120), deleted: x.deleted }
    if (fresh) {
      typing.delete(x.uid)
      if (x.uid !== S.id) {
        const here = x.channel === current && visible() && atEnd() && document.hasFocus()
        if (!here) { if (!r.n) r.divider = r.read; r.n++; if (mentions(x)) r.m++; notify(x) }
      }
    }
    if (x.channel === current) draw(fresh && x.uid === S.id)
    if (fresh) emit('unread')
    emit('chatter')
  }
  if (m.typing && m.typing !== S.id) { typing.set(m.typing, { channel: m.channel, until: Date.now() + 4500 }); drawTyping() }
  if (m.createdText) openChannel(m.createdText)
  if (m.error && m.cid) { const o = outbox.get(m.cid); if (o) { o.status = 'failed'; draw() } }
}
export function lastMessages(n) {
  return [...rooms].flatMap(([, r]) => [...r.messages.values()]).filter(m => !m.deleted).sort((a, b) => a.seq - b.seq).slice(-n)
}
const mentions = m => m.body.includes('@' + myName()) || m.quote?.uid === S.id
function notify(m) {
  const mention = mentions(m)
  if (prefs.dnd || prefs.notify === 'off' || (prefs.notify === 'mentions' && !mention)) return
  chime(mention ? 'mention' : 'message')
  const name = nameOf(m.uid, m.name), go = () => { emit('navigate', 'chat'); openChannel(m.channel) }
  if (document.hidden && prefs.desktop && window.Notification?.permission === 'granted') {
    const n = new Notification(name + (mention ? ' упоминает вас' : ''), { body: m.body.slice(0, 140), tag: 'volna-chat', icon: '/volna.svg', silent: true })
    n.onclick = () => { focus(); go(); n.close() }
  } else if (!document.hidden) toast(name + ': ' + m.body.slice(0, 80), { uid: m.uid, force: false, action: { label: 'Открыть', run: go } })
}
export function connectionChanged() {
  if (S.connected) for (const o of outbox.values()) transmit(o)
  else for (const o of outbox.values()) o.status = 'queued'
  draw()
}
export function reset() {
  rooms.clear(); outbox.clear(); typing.clear(); replyTo = editId = 0; drafts = {}
  localStorage.removeItem('volna.drafts')
  if (root) { input.value = ''; $('.compose-bar', root).hidden = true; keyed(feed, [], x => x); drawHead() }
}

// ---------- sending ----------
function transmit(o) {
  o.status = live() ? 'sending' : 'queued'
  if (live()) send({ room: { op: 'send', channel: o.channel, text: o.body, cid: o.cid, reply: o.reply } })
  clearTimeout(o.timer)
  o.timer = setTimeout(() => { if (outbox.has(o.cid)) { o.status = 'failed'; draw() } }, 10000)
}
let draftTimer
function saveDraft() {
  if (editId || !input) return
  const v = input.value
  if (v.trim()) drafts[current] = v
  else delete drafts[current]
  clearTimeout(draftTimer); draftTimer = setTimeout(() => { localStorage['volna.drafts'] = JSON.stringify(drafts) }, 200)
}
function restoreDraft() { if (input && !editId && !input.value) { input.value = drafts[current] || ''; grow() } }
function grow() { input.style.height = 'auto'; input.style.height = Math.min(150, input.scrollHeight) + 'px'; $('.send', root).disabled = !input.value.trim() }
function composeReset(restore = true) {
  const was = editId
  editId = replyTo = 0; $('.compose-bar', root).hidden = true
  if (was || !restore) { input.value = restore ? drafts[current] || '' : ''; grow() }
}
function compose(m, editing) {
  if (editing) { saveDraft(); editId = m.seq; replyTo = 0; input.value = m.body } else { if (editId) composeReset(); replyTo = m.seq }
  const bar = $('.compose-bar', root)
  setIcon($('.ic', bar), editing ? 'edit' : 'reply', 16)
  setText($('b', bar), editing ? 'Изменение сообщения' : 'Ответ · ' + nameOf(m.uid, m.name)); setText($('small', bar), m.body.slice(0, 90))
  bar.hidden = false; grow(); input.focus()
}
function submit() {
  const text = input.value.trim()
  if (!text) return
  if (editId) { if (!command('edit', { seq: editId, text })) return; composeReset(); return }
  if (outbox.size >= 8) return toast('Дождитесь отправки предыдущих сообщений.', { icon: 'clock' })
  const o = { cid: crypto.randomUUID(), channel: current, uid: S.id, name: myName(), stamp: Date.now(), body: text, reply: replyTo, reacts: {}, quote: replyTo ? room(current).messages.get(replyTo) : null }
  outbox.set(o.cid, o); transmit(o)
  input.value = ''; saveDraft(); composeReset(); grow(); draw(true); input.focus()
}
export function mention(name) {
  emit('openchat')
  requestAnimationFrame(() => { input.value += (input.value && !input.value.endsWith(' ') ? ' ' : '') + '@' + name + ' '; saveDraft(); grow(); input.focus() })
}

// ---------- emoji ----------
export function emojiPicker(anchor, pick) {
  const split = s => s.split(' '), grid = h('div', { class: 'emoji-grid' }), tabs = h('div', { class: 'emoji-tabs', role: 'tablist' })
  const sets = { ...(recents.length ? { 'Недавние': recents.join(' ') } : {}), ...EMOJI }
  const show = name => {
    grid.replaceChildren(...split(sets[name]).map(e => h('button', { 'aria-label': e, onclick: () => { recents = [e, ...recents.filter(x => x !== e)].slice(0, 24); localStorage['volna.emoji'] = JSON.stringify(recents); pick(e); if (!pick.stay) pop.hidePopover() } }, e)))
    grid.scrollTop = 0
    for (const b of tabs.children) setAttr(b, 'aria-selected', b.textContent === name)
  }
  tabs.append(...Object.keys(sets).map(n => h('button', { role: 'tab', onclick: () => show(n) }, n)))
  const pop = menu(anchor, [tabs, grid], { cls: 'emoji nofocus' })
  show(Object.keys(sets)[0])
}
const react = (m, emoji) => command('react', { seq: m.seq, emoji })

// ---------- message rendering ----------
function rich(text) {
  const out = [], names = [...S.profiles.values()].map(p => p.name).filter(Boolean).sort((a, b) => b.length - a.length)
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp('(https?:\\/\\/[^\\s<>"]+)|`([^`\\n]+)`' + (names.length ? '|@(' + names.map(esc).join('|') + ')' : ''), 'g')
  let at = 0
  for (const m of text.matchAll(re)) {
    if (m.index > at) out.push(text.slice(at, m.index))
    if (m[1]) {
      const url = m[1].replace(/[.,!?;:)\]]+$/, '')
      out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer nofollow' }, url.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)), m[1].slice(url.length))
    } else if (m[2]) out.push(h('code', null, m[2]))
    else out.push(h('mark', { class: m[3] === myName() ? 'me' : '' }, '@' + m[3]))
    at = m.index + m[0].length
  }
  out.push(text.slice(at))
  return out
}
function messageMenu(at, m) {
  const mine = m.uid === S.id
  menu(at, [
    h('div', { class: 'quick' }, QUICK.map(e => h('button', { 'aria-label': 'Реакция ' + e, onclick: ev => { ev.currentTarget.closest('.menu').hidePopover(); react(m, e) } }, e)), h('button', { class: 'ic-btn', 'aria-label': 'Другая реакция', onclick: ev => { const r = ev.currentTarget.getBoundingClientRect(); ev.currentTarget.closest('.menu').hidePopover(); emojiPicker({ x: r.left, y: r.bottom }, e => react(m, e)) } }, icon('plus', 17))),
    { icon: 'reply', label: 'Ответить', run: () => compose(m) },
    !mine && { icon: 'at', label: 'Упомянуть', run: () => mention(nameOf(m.uid, m.name)) },
    { icon: 'copy', label: 'Копировать текст', run: () => navigator.clipboard.writeText(m.body).then(() => toast('Скопировано', { icon: 'check', ms: 1600 })).catch(() => toast('Браузер запретил копирование', { tone: 'bad' })) },
    mine && { icon: 'edit', label: 'Изменить', run: () => compose(m, true) },
    S.host && { icon: m.pin ? 'pinOff' : 'pin', label: m.pin ? 'Открепить' : 'Закрепить', run: () => command('pin', { seq: m.seq }) },
    (mine || S.host) && '-',
    (mine || S.host) && { icon: 'trash', label: 'Удалить', danger: true, run: async () => { if (mine || await confirmSheet('Удалить чужое сообщение?', 'Оно исчезнет у всех участников.', 'Удалить')) command('delete', { seq: m.seq }) } }
  ].filter(Boolean))
}
function makeRow(m) {
  const el = h('article', { class: 'msg' })
  const get = () => room(m.channel).messages.get(m.seq)
  if (m.seq) {
    el.dataset.seq = m.seq
    el.oncontextmenu = e => { const x = get(); if (x && !x.deleted && !e.target.closest('a')) { e.preventDefault(); messageMenu({ x: e.clientX, y: e.clientY }, x) } }
    el.onclick = e => { if (matchMedia('(hover: none)').matches && !e.target.closest('button, a')) { const x = get(); if (x && !x.deleted) messageMenu({ x: e.clientX, y: e.clientY }, x) } }
  }
  el.get = get
  return el
}
function patchRow(el, { m, first }) {
  const sig = [m.body, m.edited, m.deleted, m.pin, m.status, first, JSON.stringify(m.reacts), m.quote?.body, m.quote?.deleted, nameOf(m.uid, m.name), S.host].join('|')
  if (el.sig === sig) return
  const fresh = el.sig === undefined
  el.sig = sig
  el.className = 'msg' + (first ? ' first' : '') + (m.uid === S.id ? ' own' : '') + (m.status ? ' ' + m.status : '') + (m.deleted ? ' deleted' : '') + (!m.deleted && mentions(m) ? ' mentioned' : '') + (fresh && el.animateIn ? ' enter' : '')
  const name = nameOf(m.uid, m.name), body = h('div', { class: 'mbody' })
  if (first) body.append(h('div', { class: 'mhead' }, h('button', { class: 'mname', onclick: e => profileCard(e.currentTarget, m.uid, m.name) }, name), h('time', { title: new Date(m.stamp).toLocaleString('ru') }, clock(m.stamp)), m.pin ? icon('pin', 13) : null))
  if (m.reply && !m.deleted) body.append(h('button', { class: 'quote', onclick: () => jump(m.reply) }, h('b', null, m.quote ? nameOf(m.quote.uid, m.quote.name) : 'Ответ'), h('span', null, !m.quote || m.quote.deleted ? 'Сообщение удалено' : m.quote.body)))
  body.append(h('div', { class: 'mtext' + (!m.deleted && /^(?:[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]\s?){1,6}$/u.test(m.body) ? ' jumbo' : '') }, m.deleted ? 'Сообщение удалено' : rich(m.body), m.edited && !m.deleted ? h('small', { class: 'edited' }, 'изменено') : null))
  if (m.status) body.append(m.status === 'failed'
    ? h('div', { class: 'mstate' }, 'Не отправлено', h('button', { class: 'link', onclick: () => { transmit(m); draw() } }, 'Повторить'), h('button', { class: 'link', onclick: () => { outbox.delete(m.cid); draw() } }, 'Убрать'))
    : h('div', { class: 'mstate' }, m.status === 'queued' ? 'Отправится, когда вернётся связь' : 'Отправляем'))
  const reacts = Object.entries(m.reacts || {})
  if (reacts.length) body.append(h('div', { class: 'reacts' }, reacts.map(([e, who]) => h('button', { class: who.includes(S.id) ? 'mine' : '', data: { tip: who.map(u => nameOf(u)).slice(0, 8).join(', ') }, 'aria-label': e + ' ' + who.length, onclick: () => react(m, e) }, e, h('b', null, String(who.length))))))
  const side = first ? h('button', { class: 'mside', 'aria-label': 'Профиль: ' + name, onclick: e => profileCard(e.currentTarget, m.uid, m.name) }, avatar(m.uid, 36, m.name)) : h('time', { class: 'mside' }, clock(m.stamp))
  const tools = m.seq && !m.deleted && h('div', { class: 'mtools' }, iconButton('smile', 'Реакция', e => emojiPicker(e.currentTarget, x => react(m, x)), 'tiny'), iconButton('reply', 'Ответить', () => compose(el.get() || m), 'tiny'), iconButton('more', 'Ещё', e => messageMenu(e.currentTarget, el.get() || m), 'tiny'))
  el.replaceChildren(side, body, ...(tools ? [tools] : []))
}
const dayName = t => { const d = new Date(t), now = new Date(), days = Math.round((new Date(now).setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5); return days === 0 ? 'Сегодня' : days === 1 ? 'Вчера' : d.toLocaleDateString('ru', { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) }) }

function draw(toEnd = false, prepend = false) {
  if (!root || !feed.isConnected) return
  const r = room(current), stick = toEnd || atEnd(), height = feed.scrollHeight, top = feed.scrollTop
  const list = [...r.messages.values()].sort((a, b) => a.seq - b.seq).concat([...outbox.values()].filter(o => o.channel === current))
  const rows = []
  let prev, day = '', divided = false
  for (const m of list) {
    const d = dayName(m.stamp)
    if (d !== day) { day = d; rows.push({ key: 'd' + d, day: d }); prev = null }
    if (r.divider && !divided && m.seq > r.divider && m.uid !== S.id) { divided = true; rows.push({ key: 'new', fresh: true }); prev = null }
    rows.push({ key: 'c' + m.uid + (m.cid || m.seq), m, first: !prev || prev.uid !== m.uid || m.stamp - prev.stamp > 300000 || !!m.reply })
    prev = m
  }
  const live = r.painted === true && !prepend
  keyed(feed, rows, x => x.key, x => {
    if (x.m) { const el = makeRow(x.m); el.animateIn = live && !calm(); return el }
    return h('div', { class: x.fresh ? 'divider new' : 'divider' }, h('span', null, x.fresh ? 'Новые сообщения' : x.day))
  }, (el, x) => {
    if (!x.m) return
    if (x.m.seq && !el.dataset.seq) { el.dataset.seq = x.m.seq; const next = makeRow(x.m); el.get = next.get; el.oncontextmenu = next.oncontextmenu; el.onclick = next.onclick }
    patchRow(el, x)
  })
  r.painted = r.loaded
  $('.feed-empty', root).hidden = !r.loaded || list.length > 0; $('.feed-skeleton', root).hidden = r.loaded || list.length > 0
  if (prepend) feed.scrollTop = top + feed.scrollHeight - height
  else if (toEnd && r.divider && $('.divider.new', feed) && r.n) feed.scrollTop = $('.divider.new', feed).offsetTop - 80
  else if (stick) feed.scrollTop = feed.scrollHeight
  drawHead(); drawTyping(); markRead(); drawJump()
}
function drawJump() { const b = $('.jump', root), r = room(current), far = !atEnd(); b.classList.toggle('show', far); setText($('span:last-child', b), r.n ? r.n + ' ' + plural(r.n, 'новое', 'новых', 'новых') : 'Вниз') }
function drawTyping() {
  if (!root) return
  const now = Date.now()
  for (const [u, t] of typing) if (t.until < now) typing.delete(u)
  const who = [...typing].filter(([, t]) => t.channel === current).map(([u]) => nameOf(u)), el = $('.typing', root)
  el.classList.toggle('show', who.length > 0)
  if (who.length) setText($('span', el), who.length > 2 ? 'Несколько человек печатают' : who.join(' и ') + (who.length > 1 ? ' печатают' : ' печатает'))
}
function reveal(seq) {
  const el = $(`[data-seq="${seq}"]`, feed)
  if (!el) return toast('Сообщение уже недоступно', { icon: 'search' })
  el.scrollIntoView({ block: 'center', behavior: calm() ? 'auto' : 'smooth' })
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash')
}
export function jump(seq, channel = current) {
  if (channel !== current) openChannel(channel)
  closeSearch()
  if (room(channel).messages.has(seq)) return requestAnimationFrame(() => reveal(seq))
  jumpTo = seq; command('page', { channel, from: seq })
}

// ---------- search ----------
function closeSearch() { searching = ''; if (!root) return; $('.found', root).hidden = true; $('.search', root).hidden = true; $('.search input', root).value = '' }
function drawFound(m) {
  if (m.search !== searching || m.channel !== current) return
  const box = $('.found', root)
  if (!m.before) box.replaceChildren()
  $('.link', box)?.remove()
  if (!m.found.length && !m.before) box.append(h('p', { class: 'muted pad' }, 'Ничего не нашлось. Попробуйте другое слово.'))
  for (const x of m.found) box.append(h('button', { class: 'hit', onclick: () => jump(x.seq) }, avatar(x.uid, 30, x.name), h('span', { class: 'grow' }, h('span', { class: 'row' }, h('b', { class: 'grow' }, nameOf(x.uid, x.name)), h('small', null, dayName(x.stamp) + ', ' + clock(x.stamp))), h('span', { class: 'clamp' }, x.body))))
  if (m.more) box.append(h('button', { class: 'link pad', onclick: () => command('page', { channel: current, search: searching, before: m.found.at(-1).seq }) }, 'Показать ещё'))
}

// ---------- channels ----------
function textMenu(anchor, t) {
  menu(anchor, [
    { icon: 'edit', label: 'Переименовать', run: async () => { const name = await askText('Переименовать канал', { value: t.name, yes: 'Сохранить' }); if (name) command('renameText', { key: t.id, text: name }) } },
    { icon: 'trash', label: 'Удалить канал', danger: true, disabled: t.id === 'general', run: async () => { if (await confirmSheet('Удалить #' + t.name + '?', 'Вся переписка канала исчезнет у всех. Вернуть её нельзя.', 'Удалить')) command('deleteText', { key: t.id }) } }
  ])
}
const createText = async () => { const name = await askText('Новый текстовый канал', { placeholder: 'название-канала', yes: 'Создать' }); if (name) command('createText', { text: name }) }
function drawChannels() {
  if (!root) return
  if (S.ready && !S.texts.some(t => t.id === current)) openChannel('general')
  keyed($('.tlist', root), S.texts, t => t.id, t => {
    const b = h('button', { class: 'titem', onclick: () => openChannel(t.id) }, icon('hash', 16), h('span', { class: 'grow ell' }), h('em'))
    b.oncontextmenu = e => { if (S.host) { e.preventDefault(); textMenu({ x: e.clientX, y: e.clientY }, S.texts.find(x => x.id === t.id)) } }
    return b
  }, (b, t) => {
    const r = room(t.id)
    setText($('.grow', b), t.name); setText($('em', b), r.n || ''); b.classList.toggle('mention', r.m > 0); b.classList.toggle('has', r.n > 0)
    setAttr(b, 'aria-current', t.id === current)
  })
  $('.tadd', root).hidden = !S.host
}
function drawHead() {
  if (!root) return
  const t = S.texts.find(t => t.id === current), r = room(current)
  setText($('.chan-name', root), t?.name || 'общий')
  const pin = $('.pins', root); pin.hidden = !r.pins.length; setText($('em', pin), r.pins.length)
  setAttr(input, 'placeholder', 'Сообщение в #' + (t?.name || 'общий'))
  setIcon($('.ic', $('.alerts', root)), prefs.dnd || prefs.notify === 'off' ? 'bellOff' : 'bell')
}

// ---------- mention autocomplete ----------
let options = [], pick = 0
function suggest() {
  const box = $('.suggest', root), before = input.value.slice(0, input.selectionStart), m = before.match(/(?:^|\s)@([^\s@]{0,20})$/)
  options = m ? S.people.filter(p => p.id !== S.id && p.name.toLowerCase().startsWith(m[1].toLowerCase())).slice(0, 6) : []
  box.hidden = !options.length; pick = Math.min(pick, Math.max(0, options.length - 1))
  box.replaceChildren(...options.map((p, i) => h('button', { 'aria-selected': String(i === pick), onmousedown: e => { e.preventDefault(); complete(p) } }, avatar(p.id, 24), p.name)))
}
function complete(p) {
  const at = input.selectionStart, before = input.value.slice(0, at).replace(/@[^\s@]*$/, '@' + p.name + ' ')
  input.value = before + input.value.slice(at); input.setSelectionRange(before.length, before.length)
  options = []; $('.suggest', root).hidden = true; saveDraft(); grow()
}

// ---------- shell ----------
export function chatRoot() {
  if (root) return root
  let typedAt = 0, searchTimer
  feed = h('div', { class: 'feed', role: 'log', 'aria-label': 'Сообщения' })
  input = h('textarea', { rows: '1', maxlength: '2000', 'aria-label': 'Сообщение' })
  input.oninput = () => { grow(); saveDraft(); suggest(); if (input.value.trim() && Date.now() - typedAt > 3000 && live() && !editId) { typedAt = Date.now(); send({ room: { op: 'typing', channel: current } }) } }
  input.onkeydown = e => {
    if (options.length && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
      e.preventDefault()
      if (e.key === 'Escape') { options = []; $('.suggest', root).hidden = true } else if (e.key.startsWith('Arrow')) { pick = (pick + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length; suggest() } else complete(options[pick])
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(hover: none)').matches) { e.preventDefault(); submit() }
    if (e.key === 'Escape' && (editId || replyTo)) composeReset()
    if (e.key === 'ArrowUp' && !input.value) { const mine = [...room(current).messages.values()].filter(m => m.uid === S.id && !m.deleted).at(-1); if (mine) { e.preventDefault(); compose(mine, true) } }
  }
  const field = h('input', { type: 'search', placeholder: 'Поиск в канале', 'aria-label': 'Поиск в канале', maxlength: '64' })
  field.oninput = () => { clearTimeout(searchTimer); searching = field.value.trim(); const f = $('.found', root); f.hidden = !searching; if (searching) searchTimer = setTimeout(() => command('page', { channel: current, search: searching }), 280) }
  field.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); closeSearch() } }
  const insert = Object.assign(e => { const a = input.selectionStart, b = input.selectionEnd; input.setRangeText(e, a, b, 'end'); grow(); saveDraft() }, { stay: true })
  const head = h('div', { class: 'chat-head' },
    h('button', { class: 'chan', 'aria-label': 'Выбрать канал', onclick: e => menu(e.currentTarget, [...S.texts.map(t => ({ icon: 'hash', label: t.name, hint: room(t.id).n ? String(room(t.id).n) : '', checked: t.id === current, run: () => openChannel(t.id) })), ...(S.host ? ['-', { icon: 'plus', label: 'Создать канал', run: createText }] : [])]) }, icon('hash', 18), h('b', { class: 'chan-name ell' }), icon('down', 15)),
    h('span', { class: 'grow' }),
    h('button', { class: 'ib pins', 'aria-label': 'Закреплённые сообщения', data: { tip: 'Закреплённые' }, onclick: e => menu(e.currentTarget, room(current).pins.map(m => h('button', { class: 'hit', onclick: ev => { ev.currentTarget.closest('.menu').hidePopover(); jump(m.seq) } }, avatar(m.uid, 28, m.name), h('span', { class: 'grow' }, h('b', null, nameOf(m.uid, m.name)), h('span', { class: 'clamp' }, m.body)))), { cls: 'wide' }) }, icon('pin', 18), h('em')),
    iconButton('search', 'Поиск', () => { const s = $('.search', root); s.hidden ? (s.hidden = false, field.focus()) : closeSearch() }),
    h('button', { class: 'ib alerts', 'aria-label': 'Уведомления', data: { tip: 'Уведомления' }, onclick: e => menu(e.currentTarget, [['all', 'Все сообщения'], ['mentions', 'Только упоминания и ответы'], ['off', 'Без уведомлений']].map(([v, label]) => ({ label, checked: prefs.notify === v, run: () => setPref('notify', v) }))) }, icon('bell')),
    iconButton('close', 'Закрыть чат', () => emit('closechat'), 'undock'))
  root = h('div', { class: 'chat' },
    h('aside', { class: 'panel tside' }, h('div', { class: 'panel-head' }, h('h3', { class: 'grow' }, 'Каналы'), iconButton('plus', 'Создать канал', createText, 'tiny tadd')), h('div', { class: 'tlist' })),
    h('div', { class: 'panel talk' }, head, h('div', { class: 'search', hidden: true }, icon('search', 16), field),
      h('div', { class: 'feedwrap' }, feed,
        h('div', { class: 'feed-skeleton' }, [62, 40, 78, 50, 66].map(w => h('div', { class: 'sk-row' }, h('i', { class: 'sk round' }), h('div', { class: 'grow' }, h('i', { class: 'sk', style: 'width:90px' }), h('i', { class: 'sk', style: 'width:' + w + '%' }))))),
        h('div', { class: 'feed-empty empty', hidden: true }, icon('chat', 30), h('h3', null, 'Начните разговор'), h('p', { class: 'muted' }, 'Обсудите музыку или предложите следующий трек.')),
        h('div', { class: 'found', hidden: true }),
        h('button', { class: 'jump', onclick: () => { feed.scrollTo({ top: feed.scrollHeight, behavior: calm() ? 'auto' : 'smooth' }) } }, icon('down', 16), h('span', null, 'Вниз'))),
      h('div', { class: 'typing', 'aria-live': 'polite' }, h('i'), h('i'), h('i'), h('span')),
      h('div', { class: 'composer' }, h('div', { class: 'suggest', hidden: true }),
        h('div', { class: 'compose-bar', hidden: true }, icon('reply', 16), h('div', { class: 'grow' }, h('b'), h('small', { class: 'ell' })), iconButton('close', 'Отменить', () => composeReset(), 'tiny')),
        h('div', { class: 'compose-row' }, iconButton('smile', 'Эмодзи', e => emojiPicker(e.currentTarget, insert), 'soft'), input, h('button', { class: 'send', 'aria-label': 'Отправить', disabled: true, onclick: submit }, icon('up', 19))))))
  feed.onscroll = () => {
    drawJump(); markRead()
    const r = room(current)
    if (feed.scrollTop < 160 && r.more && r.loaded && !r.asked && live()) { r.asked = true; command('page', { channel: current, before: Math.min(...r.messages.keys()) }) }
  }
  new ResizeObserver(() => { if (feed.stuck) feed.scrollTop = feed.scrollHeight }).observe(feed)
  feed.addEventListener('scroll', () => { feed.stuck = atEnd() }, { passive: true })
  on('state unread view', drawChannels); on('state', drawHead); on('pref', k => { if (['notify', 'dnd'].includes(k)) drawHead() }); on('second', () => { if (typing.size) drawTyping() })
  on('profiles', () => draw())
  addEventListener('focus', markRead); document.addEventListener('visibilitychange', markRead)
  restoreDraft()
  return root
}
export function shown(isDock) {
  docked = isDock; root.classList.toggle('docked', isDock)
  const r = room(current); if (r.n) r.divider = r.read
  load(current); draw(true); grow()
}
