import { ICONS } from './icons.js'

export const $ = (s, root = document) => root.querySelector(s)
export const $$ = (s, root = document) => [...root.querySelectorAll(s)]

export function h(tag, props, ...kids) {
  const el = document.createElement(tag)
  if (tag === 'button') el.type = 'button'
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'class') el.className = v
    else if (k === 'data') Object.assign(el.dataset, v)
    else if (k === 'style') el.style.cssText = v
    else if (k === 'html') el.innerHTML = v
    else if (k.startsWith('on')) el[k] = v
    else if (k in el && typeof v !== 'string') el[k] = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  el.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false))
  return el
}

export function icon(name, size = 20) {
  const span = h('span', { class: 'ic', 'aria-hidden': 'true' })
  setIcon(span, name, size)
  return span
}
export function setIcon(el, name, size = 20) {
  if (el.dataset.i === name) return
  el.dataset.i = name
  const solid = ['play', 'stop'].includes(name)
  el.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${solid ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>`
}
export const setText = (el, text) => { text = String(text ?? ''); if (el.textContent !== text) el.textContent = text }
export const setAttr = (el, name, value) => { if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value) }

export function iconButton(name, label, onclick, cls = '') {
  return h('button', { class: 'ib ' + cls, 'aria-label': label, data: { tip: label }, onclick }, icon(name))
}
export function button(label, onclick, { icon: i, cls = '', ...rest } = {}) {
  return h('button', { class: 'btn ' + cls, onclick, ...rest }, i && icon(i, 18), h('span', null, label))
}

// ---------- state ----------
export const S = {
  id: '', host: false, trusted: false, connected: false, first: true, ready: false,
  people: [], channels: [], texts: [], mode: '', started: 0, track: null, control: null, streams: [],
  songs: [], votes: new Set(), profiles: new Map(), activity: [], view: 'home'
}
export const me = () => S.people.find(p => p.id === S.id)
export const person = uid => S.people.find(p => p.id === uid)
export const hostPerson = () => S.people.find(p => p.host)
export const profile = uid => S.profiles.get(uid)
export const nameOf = (uid, fallback) => profile(uid)?.name || person(uid)?.name || fallback || 'Участник'

const topics = new Map()
export function on(names, fn) {
  const list = names.split(' ')
  for (const n of list) (topics.get(n) || topics.set(n, new Set()).get(n)).add(fn)
  return () => { for (const n of list) topics.get(n).delete(fn) }
}
// For sheets and other temporary nodes: the subscription ends when the node leaves the document.
export function during(el, names, fn) {
  let seen = false
  const off = on(names, d => { if (el.isConnected) { seen = true; fn(d) } else if (seen) off() })
  queueMicrotask(() => { seen ||= el.isConnected })
  fn()
}
export function emit(name, detail) {
  for (const fn of topics.get(name) || []) {
    try { fn(detail) } catch (e) { console.error(name, e) }
  }
}

// ---------- preferences ----------
export const DEFAULT_KEYS = { mic: 'KeyM', deaf: 'KeyD', ptt: 'Space', chat: 'KeyC', listen: 'KeyK', full: 'KeyF' }
const DEFAULTS = {
  theme: 'dark', accent: 'copper', glass: 70, motion: 'auto', sounds: true, soundVolume: 45, notify: 'all', desktop: false, dnd: false,
  sidebar: true, dock: false, name: '', status: '', volume: 80, filter: 'ai', echo: true, agc: false, boost: 100, gate: -100, voices: 100,
  ptt: false, mic: '', out: '', keys: DEFAULT_KEYS, viz: 'wave', sharedControl: true, audience: 'public', sort: 'votes', peers: {}, text: 'general',
  share: { height: 1080, fps: 30, audio: false, hint: 'detail' }, screenVolumes: {}, pip: ''
}
function loadPrefs() {
  let saved = {}
  try { saved = JSON.parse(localStorage['volna.prefs'] || '{}') } catch {}
  if (!localStorage['volna.prefs']) {
    // One-time import from the previous interface.
    if (localStorage.volna) saved.name = localStorage.volna
    if (localStorage.volnaTheme === 'day') saved.theme = 'light'
    if (/^\d{1,3}$/.test(localStorage.volnaVolume || '')) saved.volume = Math.min(100, +localStorage.volnaVolume)
    if (localStorage.volnaFilter) saved.filter = localStorage.volnaFilter
    if (localStorage.volnaAlerts) saved.notify = localStorage.volnaAlerts
  }
  return { ...DEFAULTS, ...saved, keys: { ...DEFAULT_KEYS, ...saved.keys }, share: { ...DEFAULTS.share, ...saved.share } }
}
export const prefs = loadPrefs()
let saveTimer
const flush = () => { clearTimeout(saveTimer); saveTimer = 0; try { localStorage['volna.prefs'] = JSON.stringify(prefs) } catch {} }
export function setPref(key, value) {
  prefs[key] = value
  saveTimer ||= setTimeout(flush, 250)
  emit('pref', key)
}
addEventListener('pagehide', flush)

export const ACCENTS = [
  ['copper', 'Медь'], ['amber', 'Янтарь'], ['rose', 'Роза'], ['sage', 'Шалфей'], ['ice', 'Лёд'], ['lilac', 'Сирень'], ['sand', 'Песок']
]
const osDark = matchMedia('(prefers-color-scheme: dark)'), osCalm = matchMedia('(prefers-reduced-motion: reduce)')
export const calm = () => prefs.motion === 'reduced' || (prefs.motion === 'auto' && osCalm.matches)
export function applyLook() {
  const root = document.documentElement
  root.dataset.theme = prefs.theme === 'auto' ? (osDark.matches ? 'dark' : 'light') : prefs.theme
  root.dataset.accent = prefs.accent
  root.dataset.motion = calm() ? 'reduced' : 'full'
  root.dataset.glass = prefs.glass < 5 ? 'off' : 'on'
  root.style.setProperty('--glass', (1 - prefs.glass / 100 * .62).toFixed(3))
  $('meta[name=theme-color]')?.setAttribute('content', root.dataset.theme === 'dark' ? '#111112' : '#ededee')
}
osDark.addEventListener('change', applyLook); osCalm.addEventListener('change', () => { applyLook(); emit('pref', 'motion') })
on('pref', k => { if (['theme', 'accent', 'motion', 'glass'].includes(k)) applyLook() })

// ---------- interface sounds ----------
let sc
const NOTES = {
  join: [[523, 0, .16], [784, .09, .26]], leave: [[659, 0, .14], [440, .09, .26]], on: [[740, 0, .1]], off: [[494, 0, .12]],
  message: [[880, 0, .09], [1175, .06, .16]], mention: [[784, 0, .1], [1047, .08, .1], [1319, .16, .22]], share: [[587, 0, .12], [880, .08, .22]], knock: [[330, 0, .08], [330, .16, .12]], error: [[262, 0, .18]]
}
export function chime(name) {
  if (!prefs.sounds || (prefs.dnd && !['on', 'off'].includes(name)) || !navigator.userActivation?.hasBeenActive) return
  sc ||= new AudioContext()
  const play = () => {
    const out = sc.createGain(); out.gain.value = prefs.soundVolume / 100 * .22; out.connect(sc.destination)
    let end = 0, left = NOTES[name].length
    for (const [f, at, len] of NOTES[name]) {
      const t = sc.currentTime + at, o = sc.createOscillator(), g = sc.createGain()
      o.type = 'sine'; o.frequency.value = f
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(1, t + .008); g.gain.exponentialRampToValueAtTime(.001, t + len)
      o.connect(g).connect(out); o.start(t); o.stop(t + len + .02); o.onended = () => { o.disconnect(); g.disconnect(); if (!--left) out.disconnect() }; end = Math.max(end, at + len)
    }
    clearTimeout(chime.idle)
    chime.idle = setTimeout(() => sc.suspend(), end * 1000 + 1500)
  }
  sc.state === 'suspended' ? sc.resume().then(play).catch(() => {}) : play()
}

// ---------- toasts ----------
export function toast(text, { icon: i = 'bell', action, tone = '', ms = 4600, force = true, uid } = {}) {
  if (prefs.dnd && !force) return
  const box = $('#toasts')
  const el = h('div', { class: 'toast ' + tone, role: tone === 'bad' ? 'alert' : 'status' }, uid ? avatar(uid, 28) : icon(i, 18), h('span', { class: 'grow' }, text))
  const close = () => { if (el.dataset.out) return; el.dataset.out = '1'; setTimeout(() => el.remove(), 260); if (!box.children.length) hide() }
  const hide = () => { try { box.hidePopover() } catch {} }
  if (action) el.append(h('button', { class: 'link', onclick: () => { close(); action.run() } }, action.label))
  el.append(h('button', { class: 'ib tiny', 'aria-label': 'Закрыть', onclick: close }, icon('close', 14)))
  while (box.children.length > (mobile.matches ? 0 : 2)) box.firstChild.remove()
  box.append(el)
  // Re-entering the top layer keeps notifications above dialogs that were opened later.
  hide(); try { box.showPopover() } catch {}
  setTimeout(close, ms)
  return close
}

// ---------- sheets ----------
export function sheet(title, body, { cls = '', actions, onclose, lead } = {}) {
  const dlg = h('dialog', { class: 'sheet ' + cls, 'aria-label': title })
  const close = () => dlg.open && dlg.close()
  dlg.append(
    h('div', { class: 'sheet-head' }, h('h2', null, title), iconButton('close', 'Закрыть', close, 'soft')),
    h('div', { class: 'sheet-body' }, lead && h('p', { class: 'muted' }, lead), body),
    ...(actions ? [h('div', { class: 'sheet-foot' }, actions)] : [])
  )
  dlg.addEventListener('click', e => { if (e.target === dlg) close() })
  dlg.addEventListener('close', () => { onclose?.(); setTimeout(() => dlg.remove(), 300) })
  document.body.append(dlg); dlg.showModal()
  return { el: dlg, close }
}
export function confirmSheet(title, text, yes, danger = true) {
  return new Promise(done => {
    let ok = false
    const s = sheet(title, null, {
      cls: 'small', lead: text, onclose: () => done(ok),
      actions: [button('Отмена', () => s.close(), { cls: 'soft' }), button(yes, () => { ok = true; s.close() }, { cls: danger ? 'danger' : 'primary' })]
    })
    $('.sheet-foot .btn', s.el).focus()
  })
}
export function askText(title, { value = '', placeholder = '', yes = 'Готово', max = 24, extra, lead } = {}) {
  return new Promise(done => {
    let result = null
    const input = h('input', { class: 'field', placeholder, maxlength: String(max), 'aria-label': placeholder || title, required: true })
    input.value = value
    const form = h('form', { onsubmit: e => { e.preventDefault(); if (input.value.trim()) { result = input.value.trim(); s.close() } } }, input, extra, h('div', { class: 'sheet-foot inline' }, h('button', { class: 'btn primary', type: 'submit' }, yes)))
    const s = sheet(title, form, { cls: 'small', lead, onclose: () => done(result) })
    input.focus(); input.select()
  })
}

// ---------- menus ----------
export function menu(anchor, items, { cls = '' } = {}) {
  for (const old of $$('.menu')) old.hidePopover()
  const el = h('div', { class: 'menu ' + cls, popover: 'auto', role: 'menu' })
  for (const it of items) {
    if (!it) continue
    if (it === '-') { el.append(h('hr')); continue }
    if (it instanceof Node) { el.append(it); continue }
    el.append(h('button', { class: 'mi' + (it.danger ? ' danger' : ''), role: 'menuitem', disabled: !!it.disabled, onclick: () => { el.hidePopover(); it.run() } },
      it.icon && icon(it.icon, 17), h('span', { class: 'grow' }, it.label), it.hint && h('small', null, it.hint), it.checked && icon('check', 16)))
  }
  // Inside a modal dialog everything outside it is inert, so the menu must live in the dialog.
  const host = anchor instanceof Element ? anchor.closest('dialog') || document.body : document.body
  host.append(el); el.showPopover()
  const w = el.offsetWidth, hh = el.offsetHeight
  let x, y, above = false
  if (anchor instanceof Element) {
    const r = anchor.getBoundingClientRect()
    x = r.left + w > innerWidth - 10 ? r.right - w : r.left
    above = r.bottom + 6 + hh > innerHeight - 10 && r.top > innerHeight - r.bottom
    y = above ? r.top - hh - 6 : r.bottom + 6
  } else { x = anchor.x; y = anchor.y; above = y + hh > innerHeight - 10; if (above) y -= hh }
  el.style.left = Math.max(10, Math.min(x, innerWidth - w - 10)) + 'px'
  el.style.top = Math.max(10, Math.min(y, innerHeight - hh - 10)) + 'px'
  el.style.transformOrigin = above ? 'bottom' : 'top'
  el.addEventListener('toggle', e => { if (e.newState === 'closed') setTimeout(() => el.remove(), 200) })
  el.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || /INPUT/.test(e.target.tagName)) return
    e.preventDefault()
    const all = $$('.mi:not(:disabled)', el), i = all.indexOf(document.activeElement)
    all[(i + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
  })
  if (anchor instanceof Element && !cls.includes('nofocus')) $('.mi', el)?.focus({ focusVisible: false })
  return el
}

// ---------- controls ----------
export function toggle(value, onchange, label) {
  const b = h('button', { class: 'switch', role: 'switch', 'aria-checked': String(!!value), 'aria-label': label, onclick: () => { const v = b.getAttribute('aria-checked') !== 'true'; setAttr(b, 'aria-checked', v); chime(v ? 'on' : 'off'); onchange(v) } }, h('i'))
  return b
}
export function segmented(options, value, onchange, label) {
  const box = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': label, style: '--n:' + options.length }, h('i', { class: 'seg-pill' }))
  const set = v => {
    box.style.setProperty('--i', Math.max(0, options.findIndex(o => o[0] === v)))
    for (const b of $$('button', box)) setAttr(b, 'aria-checked', b.dataset.v === String(v))
  }
  for (const [v, text, ic] of options) box.append(h('button', { role: 'radio', data: { v: String(v) }, onclick: () => { set(v); onchange(v) } }, ic && icon(ic, 16), text))
  set(value); box.set = set
  return box
}
export function paint(range) { range.style.setProperty('--pos', (range.value - range.min) / (range.max - range.min) * 100 + '%') }
export function slider({ min = 0, max = 100, step = 1, value, label, oninput, onchange, cls = '' }) {
  const r = h('input', { type: 'range', class: cls, 'aria-label': label })
  r.min = min; r.max = max; r.step = step; r.value = value
  r.oninput = () => { paint(r); oninput?.(+r.value) }
  r.onchange = () => onchange?.(+r.value)
  r.set = v => { r.value = v; paint(r) }
  paint(r)
  return r
}
export function select(options, value, onchange, label) {
  const box = h('span', { class: 'select' }), text = h('span', { class: 'grow' })
  const btn = h('button', { class: 'select-btn', 'aria-label': label, 'aria-haspopup': 'menu' }, text, icon('down', 15))
  let current = value, list = options
  const draw = () => setText(text, list.find(o => o[0] === current)?.[1] ?? list[0]?.[1] ?? '')
  btn.onclick = () => menu(btn, list.map(([v, t, hint]) => ({ label: t, hint, checked: v === current, run: () => { current = v; draw(); onchange(v) } })))
  box.set = v => { current = v; draw() }
  box.options = l => { list = l; draw() }
  draw(); box.append(btn)
  return box
}

// ---------- people ----------
export function avatar(uid, size = 36, fallback) {
  const el = h('span', { class: 'av', style: '--s:' + size + 'px', data: { uid } })
  drawAvatar(el, fallback)
  return el
}
export function drawAvatar(el, fallback) {
  const uid = el.dataset.uid, p = profile(uid), name = nameOf(uid, fallback)
  const key = [p?.av, p?.color, name].join('|')
  if (el.dataset.k === key) return
  el.dataset.k = key; el.dataset.color = p?.color || 'copper'
  const letter = (Array.from(name.trim())[0] || '?').toUpperCase()
  if (!p?.av) return el.replaceChildren(letter)
  const img = h('img', { alt: '', loading: 'lazy', decoding: 'async', draggable: false, src: '/avatar/' + uid + '?v=' + p.av })
  img.onerror = () => el.replaceChildren(letter)
  el.replaceChildren(img)
}
export function stack(uids, size = 26, max = 5) {
  const el = h('span', { class: 'stack' }, uids.slice(0, max).map(u => avatar(u, size)))
  if (uids.length > max) el.append(h('span', { class: 'av more', style: '--s:' + size + 'px' }, '+' + (uids.length - max)))
  return el
}

// Keyed DOM reconciliation: rows keep identity, focus and running transitions between updates.
export function keyed(box, items, key, make, patch) {
  const old = box._rows || new Map(), rows = new Map()
  let at = box.firstChild
  for (const it of items) {
    const k = String(key(it))
    const el = old.get(k) || make(it)
    patch?.(el, it)
    rows.set(k, el)
    if (el === at) at = at.nextSibling
    else box.insertBefore(el, at)
  }
  for (const [k, el] of old) if (!rows.has(k) || rows.get(k) !== el) el.remove()
  box._rows = rows
}
export function flip(box, change) {
  if (calm() || document.hidden || !box.offsetParent) return change()
  const before = new Map([...box.children].map(el => [el, el.getBoundingClientRect().top]))
  change()
  for (const el of box.children) {
    const was = before.get(el), now = el.getBoundingClientRect().top
    if (was !== undefined && Math.abs(was - now) > 1) el.animate([{ transform: `translateY(${was - now}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.2,.9,.25,1)' })
  }
}

export const plural = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? few : many
export const clock = t => new Date(t).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
export const elapsed = ms => { const s = Math.max(0, Math.floor(ms / 1000)), p = n => String(n).padStart(2, '0'); return (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + p(Math.floor(s / 60) % 60) + ':' + p(s % 60) }
export function ago(t) {
  const m = Math.floor((Date.now() - t) / 60000)
  if (m < 1) return 'только что'
  if (m < 60) return m + ' мин назад'
  if (m < 1440) return Math.floor(m / 60) + ' ч назад'
  return new Date(t).toLocaleDateString('ru', { day: 'numeric', month: 'long' })
}
export const mobile = matchMedia('(max-width: 899px)')
