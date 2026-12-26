import { Events, artwork, clean } from './events.mjs'

const PROTOCOL = 2
const AVATAR_LIMIT = 60000
const PLAYER_OPS = ['prev', 'toggle', 'next']

const reply = (status, headers = {}) => new Response(null, { status, headers: { 'Cache-Control': 'no-store', ...headers } })

export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) {
      url.protocol = 'https:'
      return req.method === 'GET' ? Response.redirect(url.toString(), 308) : reply(403)
    }
    if (url.pathname === '/') return env.ASSETS.fetch(req)
    if (!env.ROOM_CODE) return reply(503)

    // <img> requests carry no Origin header, so avatars rely on the session cookie and Fetch Metadata instead.
    const avatarRead = req.method === 'GET' && url.pathname.startsWith('/avatar/')
    if (avatarRead) {
      if ((req.headers.get('Sec-Fetch-Site') || 'same-origin') !== 'same-origin') return reply(403)
    } else {
      if (req.headers.get('Origin') !== url.origin) return reply(403)
      const allowed =
        (url.pathname === '/access' && req.method === 'POST') ||
        (url.pathname === '/avatar' && ['PUT', 'DELETE'].includes(req.method)) ||
        (url.pathname === '/live' && req.headers.get('Upgrade') === 'websocket')
      if (!allowed) return reply(403)
      if (Number(req.headers.get('Content-Length')) > (url.pathname === '/avatar' ? AVATAR_LIMIT : 256)) return reply(413)
    }
    return env.ROOM.get(env.ROOM.idFromName('studio')).fetch(req)
  }
}

function send(s, m) {
  try { s.send(typeof m === 'string' ? m : JSON.stringify(m)) } catch {}
}

export class Room {
  constructor(ctx, env) {
    this.ctx = ctx
    this.users = new Map()
    this.rates = new WeakMap()
    this.djPress = new Map()
    this.events = new Events(this, env)
    for (const ws of ctx.getWebSockets()) {
      const u = ws.deserializeAttachment()
      if (u && u.v === PROTOCOL && ctx.getTags(ws)[0] === u.id) this.users.set(ws, u)
      else if (u) ws.close(4003, 'refresh')
    }
  }

  fetch(req) { return this.events.access(req) }

  all(m) {
    const data = JSON.stringify(m)
    for (const s of this.users.keys()) send(s, data)
  }

  find(uid) { return [...this.users].find(([, p]) => p.id === uid) }

  state() {
    const users = [...this.users.values()]
    const h = users.find(p => p.host && p.mode) || users.find(p => p.mode) || this.pending
    this.all({
      type: 'state', mode: h?.mode || '', start: h?.start || 0, now: Date.now(), track: h?.mode ? h.track || null : null, control: h?.mode === 'tab' ? h.control || null : null,
      streams: users.filter(p => p.mode).map(p => ({
        uid: p.id, name: p.name, mode: p.mode, start: p.start,
        track: p.track || null, control: p.mode === 'tab' ? p.control || null : null
      })),
      channels: this.events.voiceList(), texts: this.events.texts,
      people: users.map(({ token, track, control, v, ...p }) => p)
    })
  }

  // Server-side source of truth for who may speak where. Signalling is refused outside this state.
  voiceState(m, u) {
    const channel = typeof m.channel === 'string' ? m.channel : 'main'
    const wanted = m.voice === true && this.events.voice.some(c => c.id === channel)
    const voice = wanted && this.events.canJoin(u, channel)
    return {
      denied: wanted && !voice,
      fields: {
        voice, channel: voice ? channel : '', muted: m.muted === true, deaf: m.deaf === true,
        silenced: voice && u.silenced === true,
        share: voice && typeof m.share === 'string' ? m.share.slice(0, 64) : ''
      }
    }
  }

  hello(s, m, now) {
    if (s.readyState !== 1) return
    if (m.v !== PROTOCOL) return s.close(4003, 'refresh')
    const [uid, grant] = this.ctx.getTags(s)
    if (!uid || !this.events.isMember(uid)) return s.close(4003, 'expired')
    const token = typeof m.resume === 'string' && /^[0-9a-f-]{36}$/.test(m.resume) ? m.resume : crypto.randomUUID()
    const old = this.find(uid)
    if (old) { this.users.delete(old[0]); old[0].close(4001, 'replaced') }
    const returning = this.pending?.id === uid || !!old?.[1].host
    const host = grant === 'owner' && (!this.pending || returning) && ![...this.users.values()].some(p => p.host)
    const previous = old?.[1] || (this.pending?.id === uid ? this.pending : null)
    if (returning) { clearTimeout(this.release); this.pending = null }
    const profile = this.events.enter(uid, clean(m.name, 24))
    const fallbackDj = [...this.users.values()].find(p => p.host && p.mode)?.id || [...this.users.values()].find(p => p.mode)?.id || ''
    const rawTarget = typeof m.listenTo === 'string' ? m.listenTo : fallbackDj
    const listenTo = m.playing && rawTarget && rawTarget !== uid ? rawTarget : ''
    const u = {
      v: PROTOCOL, id: uid, token, host, trusted: grant === 'owner', name: profile.name,
      silenced: previous?.silenced === true, playing: !!listenTo, listenTo,
      route: m.route === 'relay' ? 'relay' : '', mode: '', start: 0, track: null, control: null
    }
    const { fields, denied } = this.voiceState(m, u)
    Object.assign(u, fields)
    if (m.broadcast && ['tab', 'demo'].includes(m.mode)) {
      u.mode = m.mode
      u.start = Number(m.currentSession) || now
      u.track = previous?.track || null
      u.control = previous?.control || null
      u.playing = false; u.listenTo = ''; u.route = ''
    }
    this.users.set(s, u)
    send(s, { id: uid, v: PROTOCOL, resume: token, host })
    if (denied) send(s, { room: { force: 'leave', reason: 'Канал закрыт для вас' } })
    this.events.welcome(s, u)
    this.events.sendProfile(uid)
    if (!old) this.events.log('join', u)
    return u
  }

  webSocketMessage(s, data) {
    const now = Date.now()
    let u = this.users.get(s)
    const rate = this.rates.get(s) || { t: now, n: 0 }
    if (now - rate.t >= 1000) { rate.t = now; rate.n = 0 }
    this.rates.set(s, rate)
    if (++rate.n > 400) return
    if (typeof data !== 'string') {
      if (u?.mode && data.byteLength < 4096) {
        for (const [other, p] of this.users) if (other !== s && p.playing && p.listenTo === u.id && p.route === 'relay') try { other.send(data) } catch {}
      }
      return
    }
    if (data.length > 16384) return
    let m
    try { m = JSON.parse(data) } catch { return }
    if (!m || typeof m !== 'object') return

    if (!u) {
      u = this.hello(s, m, now)
      if (!u) return
    } else if (m.room && typeof m.room === 'object') return this.events.dispatch(s, u, m.room)
    else if (m.screen || m.call || m.signal) return this.relaySignal(s, u, m)
    else if (m.take) {
      if (!u.trusted || u.host || this.pending?.mode || [...this.users.values()].some(p => p.host && p.mode)) return
      clearTimeout(this.release); this.pending = null
      for (const [ws, p] of this.users) {
        p.host = p === u
        ws.serializeAttachment(p)
      }
      this.events.log('host', u)
    } else if (typeof m.voice === 'boolean') {
      const before = u.voice && u.channel, sharing = u.share
      const { fields, denied } = this.voiceState(m, u)
      Object.assign(u, fields)
      if (!u.voice) u.silenced = false
      if (denied) send(s, { room: { force: 'leave', reason: 'Канал закрыт для вас' } })
      if (u.voice && u.channel !== before) this.events.log('voice', u, { channel: u.channel })
      if (u.share && !sharing) this.events.log('share', u, { channel: u.channel })
    } else if (typeof m.player === 'string') return this.player(s, u, m.player, m.to, now)
    else if ('control' in m) {
      if (u.mode !== 'tab') return
      const ops = PLAYER_OPS.filter(op => Array.isArray(m.control?.ops) && m.control.ops.includes(op))
      const next = ops.length ? { ops, paused: m.control.paused === true, shared: m.control.shared !== false } : null
      if (JSON.stringify(next) === JSON.stringify(u.control || null)) return
      u.control = next
    } else if ('track' in m) {
      if (u.mode !== 'tab') return
      const title = clean(m.track?.title, 120)
      const next = title ? { title, artist: clean(m.track.artist, 120), art: artwork(m.track.art) } : null
      if (JSON.stringify(next) === JSON.stringify(u.track || null)) return
      u.track = next
    } else if (['', 'demo', 'tab'].includes(m.mode)) {
      if (m.mode && !u.mode) this.events.log('air', u)
      u.mode = m.mode; u.start = u.mode ? now : 0; u.track = u.control = null
      if (u.mode) { u.playing = false; u.listenTo = ''; u.route = '' }
      for (const [ws, p] of this.users) if (p.listenTo === u.id) { p.route = ''; ws.serializeAttachment(p) }
    } else if (typeof m.playing === 'boolean') {
      const fallbackDj = [...this.users.values()].find(p => p.host && p.mode)?.id || [...this.users.values()].find(p => p.mode)?.id || ''
      const target = typeof m.listenTo === 'string' ? m.listenTo : fallbackDj
      if (m.playing && target && target !== u.id) { u.listenTo = target; u.playing = true; u.route = '' }
      else { u.listenTo = ''; u.playing = false; u.route = '' }
    } else if (u.playing && u.listenTo && ['direct', 'relay'].includes(m.route)) u.route = m.route
    else if (Number.isInteger(m.reaction) && m.reaction >= 0 && m.reaction < 6) {
      if (!rate.last || now - rate.last > 350) { rate.last = now; this.all({ reaction: m.reaction, uid: u.id, name: u.name }) }
      return
    } else return
    s.serializeAttachment(u)
    this.state()
  }

  // The broadcaster's companion extension performs the action; everyone listening to that wave learns who asked.
  player(s, u, op, to, now) {
    if (!PLAYER_OPS.includes(op)) return
    const targetId = typeof to === 'string' && to ? to : (u.mode === 'tab' ? u.id : u.listenTo)
    const pair = targetId && this.find(targetId)
    const dj = pair?.[1]
    if (!dj || dj.mode !== 'tab' || !dj.control?.ops.includes(op)) return
    if (u !== dj && !dj.control.shared) return send(s, { room: { error: 'Треки сейчас переключает только автор эфира' } })
    if (now - (this.djPress.get(dj.id) || 0) < 700) return
    this.djPress.set(dj.id, now)
    for (const [ws, p] of this.users) {
      if (p === dj || p.listenTo === dj.id) send(ws, { player: op, target: dj.id, uid: u.id, name: u.name })
    }
  }

  relaySignal(s, u, m) {
    const pair = this.find(m.to)
    if (!pair || pair[0] === s) return
    const [ws, p] = pair
    const k = m.screen ? 'screen' : m.call ? 'call' : 'signal'
    const { sid, desc, ice, sending, token } = m[k]
    if (typeof sid !== 'string' || sid.length > 64 || (!desc && !ice)) return
    let offer
    if (k === 'signal') {
      const fromDj = !!(u.mode && p.playing && p.listenTo === u.id)
      const toDj = !!(p.mode && u.playing && u.listenTo === p.id)
      if (!fromDj && !toDj) return
      offer = fromDj
    } else {
      if (!u.voice || !p.voice || u.channel !== p.channel) return
      if (k === 'screen' && (!token || typeof sending !== 'boolean' || token !== (sending ? u.share : p.share))) return
      offer = k === 'screen' ? sending : u.id < p.id
    }
    if (desc && desc.type !== (offer ? 'offer' : 'answer')) return
    send(ws, { from: u.id, [k]: { sid, desc, ice, sending, token } })
  }

  webSocketClose(s) {
    const old = this.users.get(s)
    this.users.delete(s)
    if (s.readyState === 2) try { s.close(1000, 'bye') } catch {}
    if (!old) return
    this.djPress.delete(old.id)
    this.events.leave(old)
    if (old.host && this.users.size) {
      this.pending = old
      this.release = setTimeout(() => {
        this.pending = null
        if (!this.users.size) return
        const replacement = [...this.users].find(([, p]) => p.trusted)
        if (replacement) {
          const [next, p] = replacement
          p.host = true; p.playing = false; p.route = ''
          next.serializeAttachment(p)
          this.events.log('host', p)
        }
        this.state()
      }, old.mode ? 30000 : 4000)
    } else if (!this.users.size) {
      clearTimeout(this.release); this.pending = null
    }
    this.state()
  }

  webSocketError(s) { this.webSocketClose(s) }
}
