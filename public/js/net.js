import { S, emit, toast } from './core.js'

let ws, resume = '', failures = 0, retry, deadline, permitted = false, hello = () => ({})
const handlers = { message() {}, binary() {}, closed() {} }

export const live = () => S.connected && ws?.readyState === 1
export const buffered = () => ws?.bufferedAmount || 0
export function send(m) { if (ws?.readyState === 1) ws.send(JSON.stringify(m)) }
export function sendBinary(bytes) { if (ws?.readyState === 1 && ws.bufferedAmount <= 8000) ws.send(bytes) }
export function command(op, fields = {}) {
  if (!live()) { toast('Нет соединения. Повторите, когда связь вернётся.', { icon: 'offline', tone: 'bad' }); return false }
  send({ room: { op, ...fields } })
  return true
}
export function setup(h) { hello = h.hello; Object.assign(handlers, h) }

export async function access(value = '') {
  const r = await fetch('/access', { method: 'POST', body: value, cache: 'no-store' })
  if (r.status === 429) throw Error('Слишком много попыток. Подождите минуту.')
  if (!r.ok && r.status !== 401 && r.status !== 403) throw Error('Сервер временно недоступен. Попробуйте ещё раз.')
  return r.ok
}

function detach() {
  if (!ws) return
  ws.onopen = ws.onmessage = ws.onclose = null
  ws.close()
}
function lost() {
  if (S.connected) { S.connected = false; emit('connection') }
}
function again(ms) { clearTimeout(retry); retry = setTimeout(connect, ms) }

export function connect() {
  if (!permitted) return
  clearTimeout(retry); clearTimeout(deadline); detach()
  const socket = ws = new WebSocket(location.origin.replace('http', 'ws') + '/live')
  socket.binaryType = 'arraybuffer'
  deadline = setTimeout(() => { if (socket === ws && !S.connected) socket.close() }, 16000)
  socket.onopen = () => send({ v: 2, resume, ...hello() })
  socket.onclose = e => {
    clearTimeout(deadline); lost()
    if ([4001, 4003, 4004].includes(e.code)) {
      permitted = false; resume = ''
      return handlers.closed(e.code, e.reason)
    }
    failures++
    emit('connection')
    if (failures === 2) access().then(ok => { if (!ok && !S.connected && permitted) { stop(); handlers.closed(4003, '') } }).catch(() => {})
    again(Math.min(12000, 700 * 2 ** Math.min(failures - 1, 4)) + Math.random() * 300)
  }
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') return handlers.binary(data)
    const m = JSON.parse(data)
    if (m.id && 'host' in m) {
      // A Worker rolled back to the previous protocol serves the previous interface too.
      if (m.v !== 2) { if (!sessionStorage.volnaReloaded) { sessionStorage.volnaReloaded = '1'; location.reload() } return }
      sessionStorage.removeItem('volnaReloaded')
      clearTimeout(deadline); failures = 0; resume = m.resume; S.connected = true
    }
    handlers.message(m)
  }
}
export function start() { permitted = true; failures = 0; connect() }
export function stop() {
  permitted = false; resume = ''
  clearTimeout(retry); clearTimeout(deadline); detach(); lost()
}
export const attempts = () => failures

addEventListener('offline', () => { if (permitted) { detach(); failures = Math.max(1, failures); lost(); emit('connection'); again(3000) } })
addEventListener('online', () => { if (permitted && !S.connected) connect() })
document.addEventListener('visibilitychange', () => { if (!document.hidden && permitted && !S.connected && ws?.readyState > 1) connect() })
