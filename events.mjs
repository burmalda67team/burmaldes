export const clean = (v, n) => typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, n) : ''
const emit = (s, m) => { try { s.send(JSON.stringify({ room: m })) } catch {} }
const uuid = v => typeof v === 'string' && /^[a-f0-9-]{36}$/.test(v)
const seqOf = v => Number.isSafeInteger(v) && v > 0 ? v : 0

const BUILTIN = [['main', 'Общий'], ['game', 'Игровая'], ['lounge', 'Лаунж']]
const LEGACY_EMOJI = ['🔥', '❤️', '😍', '👏', '⚡', '🫶']
const EMOJI = /^(?:\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3|[0-9#*](?=\ufe0f?\u20e3))+$/u
const COLORS = ['copper', 'amber', 'rose', 'sage', 'ice', 'lilac', 'sand']
const KEEP_MESSAGES = 1000, PAGE = 40

export function artwork(v) {
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && u.hostname === 'avatars.yandex.net' && v.length < 300 ? u.href : ''
  } catch { return '' }
}

function trackLink(v) {
  try {
    const u = new URL(v)
    return u.protocol === 'https:' && !u.username && !u.password && u.href.length <= 400 ? u.href : ''
  } catch { return '' }
}

export class Events {
  constructor(room, env) {
    this.room = room; this.env = env
    this.q = (sql, ...args) => room.ctx.storage.sql.exec(sql, ...args).toArray()
    const { q } = this
    q('CREATE TABLE IF NOT EXISTS members (ticket TEXT PRIMARY KEY, uid TEXT, grantId TEXT, expires INTEGER)')
    q('CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, label TEXT, stamp INTEGER)')
    q("CREATE TABLE IF NOT EXISTS messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT, cid TEXT, name TEXT, body TEXT, stamp INTEGER, reply INTEGER, edited INTEGER DEFAULT 0, deleted INTEGER DEFAULT 0, pin INTEGER DEFAULT 0, reacts TEXT DEFAULT '{}', UNIQUE(uid,cid))")
    q('CREATE TABLE IF NOT EXISTS songs (seq INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT, name TEXT, text TEXT, done INTEGER DEFAULT 0)')
    q('CREATE TABLE IF NOT EXISTS votes (song INTEGER, uid TEXT, PRIMARY KEY(song,uid))')
    q('CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY,name TEXT UNIQUE)')

    // The previous Worker inserts into members, invites and channels positionally. Never add columns
    // to those three tables: new data lives in separate tables so a rollback keeps working.
    q('CREATE TABLE IF NOT EXISTS profiles (uid TEXT PRIMARY KEY, name TEXT, status TEXT DEFAULT \'\', color TEXT DEFAULT \'copper\', dnd INTEGER DEFAULT 0, avatar BLOB, mime TEXT, av INTEGER DEFAULT 0, seen INTEGER DEFAULT 0)')
    q('CREATE TABLE IF NOT EXISTS voice_meta (id TEXT PRIMARY KEY, name TEXT, locked INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0)')
    q('CREATE TABLE IF NOT EXISTS voice_access (channel TEXT, uid TEXT, PRIMARY KEY(channel,uid))')
    q('CREATE TABLE IF NOT EXISTS text_channels (id TEXT PRIMARY KEY, name TEXT, stamp INTEGER)')
    q('CREATE TABLE IF NOT EXISTS reads (uid TEXT, channel TEXT, seq INTEGER, PRIMARY KEY(uid,channel))')
    q('CREATE TABLE IF NOT EXISTS activity (seq INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT, uid TEXT, name TEXT, extra TEXT, stamp INTEGER)')
    this.addColumn('messages', 'channel', "TEXT DEFAULT 'general'")
    this.addColumn('messages', 'rx', "TEXT DEFAULT ''")
    this.addColumn('songs', 'link', "TEXT DEFAULT ''")
    this.addColumn('songs', 'state', "TEXT DEFAULT ''")
    this.addColumn('songs', 'stamp', 'INTEGER DEFAULT 0')
    q('CREATE INDEX IF NOT EXISTS messages_channel ON messages(channel, seq)')
    if (!q('SELECT id FROM text_channels LIMIT 1').length) {
      q('INSERT INTO text_channels VALUES (?,?,?)', 'general', 'общий', 1)
      q('INSERT INTO text_channels VALUES (?,?,?)', 'tracks', 'музыка', 2)
    }
    this.loadVoice(); this.loadTexts()
    this.limits = new Map()
  }

  addColumn(table, name, type) {
    if (!this.q('SELECT name FROM pragma_table_info(?) WHERE name=?', table, name).length) this.q(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
  }

  loadVoice() {
    const meta = new Map(this.q('SELECT * FROM voice_meta').map(r => [r.id, r]))
    const base = [...BUILTIN.map(([id, name]) => ({ id, name })), ...this.q('SELECT id,name FROM channels ORDER BY rowid')]
    this.voice = base.filter(c => !meta.get(c.id)?.hidden).map(c => ({ id: c.id, name: meta.get(c.id)?.name || c.name, locked: !!meta.get(c.id)?.locked }))
    this.accessList = new Map()
    for (const r of this.q('SELECT * FROM voice_access')) {
      if (!this.accessList.has(r.channel)) this.accessList.set(r.channel, new Set())
      this.accessList.get(r.channel).add(r.uid)
    }
  }
  loadTexts() { this.texts = this.q('SELECT id,name FROM text_channels ORDER BY stamp,rowid') }
  voiceList() { return this.voice.map(c => c.locked ? { ...c, allowed: [...this.accessList.get(c.id) || []] } : c) }
  canJoin(u, channel) {
    const c = this.voice.find(c => c.id === channel)
    return !!c && (!c.locked || u.host || !!this.accessList.get(channel)?.has(u.id))
  }
  grant(channel, uid) { this.q('INSERT OR IGNORE INTO voice_access VALUES (?,?)', channel, uid); this.loadVoice() }
  setMeta(id, field, value) {
    this.q('INSERT OR IGNORE INTO voice_meta(id) VALUES (?)', id)
    this.q(`UPDATE voice_meta SET ${field}=? WHERE id=?`, value, id)
  }

  rate(key, max, ms) {
    const now = Date.now()
    const r = this.limits.get(key) || { start: now, n: 0 }
    if (now - r.start >= ms) { r.start = now; r.n = 0 }
    if (this.limits.size > 512) this.limits.clear()
    this.limits.set(key, r)
    return ++r.n <= max
  }

  isMember(uid) { return this.q('SELECT uid FROM members WHERE uid=? AND expires>?', uid, Date.now()).length > 0 }

  async access(req) {
    const ticket = req.headers.get('Cookie')?.match(/(?:^|; *)volna_rc=([a-f0-9-]{36})(?:;|$)/)?.[1] || ''
    const member = this.q('SELECT * FROM members WHERE ticket=? AND expires>?', ticket, Date.now())[0]
    const url = new URL(req.url)
    const result = (status, value) => new Response(null, {
      status, headers: {
        'Cache-Control': 'no-store',
        ...(value === undefined ? {} : { 'Set-Cookie': 'volna_rc=' + value + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + (value ? 31536000 : 0) + (url.protocol === 'https:' ? '; Secure' : '') })
      }
    })
    if (url.pathname.startsWith('/avatar')) return this.avatar(req, url, member, result)
    if (url.pathname === '/live') {
      if (!member) return result(403)
      const sockets = this.room.ctx.getWebSockets()
      if (sockets.length >= 12 && !this.room.ctx.getWebSockets(member.uid).length) {
        const [client, full] = Object.values(new WebSocketPair())
        full.accept(); full.close(4004, 'full')
        return new Response(null, { status: 101, webSocket: client })
      }
      const [client, s] = Object.values(new WebSocketPair())
      this.room.ctx.acceptWebSocket(s, [member.uid, member.grantId || 'owner'])
      return new Response(null, { status: 101, webSocket: client })
    }
    const legacy = req.headers.get('Cookie')?.split(/; */).includes('volna=' + this.env.ROOM_CODE)
    let body = await req.text()
    if (body.length > 256) return result(413)
    if (!body && legacy && !member) body = this.env.ROOM_CODE
    if (!body) return result(member ? 204 : 401)
    if (body === 'logout') {
      if (member) this.revokeUser(member.uid)
      const out = result(204, '')
      out.headers.append('Set-Cookie', 'volna=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict')
      return out
    }
    if (!this.rate('login' + (req.headers.get('CF-Connecting-IP') || 'local'), 35, 60000)) return result(429)
    const invite = body.startsWith('invite:') ? body.slice(7) : ''
    if (body !== this.env.ROOM_CODE && !(uuid(invite) && this.q('SELECT id FROM invites WHERE id=?', invite).length)) return result(403)
    if (member) this.revokeUser(member.uid)
    const ticketNew = crypto.randomUUID()
    this.q('DELETE FROM members WHERE expires<=?', Date.now())
    this.q('INSERT INTO members VALUES(?,?,?,?)', ticketNew, crypto.randomUUID(), invite, Date.now() + 31536000000)
    this.q('DELETE FROM members WHERE ticket IN (SELECT ticket FROM members ORDER BY expires DESC LIMIT -1 OFFSET 512)')
    this.q('DELETE FROM profiles WHERE uid NOT IN (SELECT uid FROM members) AND uid NOT IN (SELECT uid FROM messages)')
    for (const table of ['reads', 'voice_access']) this.q(`DELETE FROM ${table} WHERE uid NOT IN (SELECT uid FROM members)`)
    const answer = result(204, ticketNew)
    if (legacy) answer.headers.append('Set-Cookie', 'volna=; Max-Age=0; Path=/; HttpOnly; SameSite=Strict')
    return answer
  }

  async avatar(req, url, member, result) {
    if (!member) return result(403)
    if (req.method === 'GET') {
      const uid = url.pathname.slice(8)
      const row = uuid(uid) && this.q('SELECT avatar,mime FROM profiles WHERE uid=?', uid)[0]
      if (!row?.avatar) return result(404)
      return new Response(row.avatar, {
        headers: {
          'Content-Type': row.mime, 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'same-origin'
        }
      })
    }
    if (!this.rate('avatar' + member.uid, 8, 60000)) return result(429)
    this.q('INSERT OR IGNORE INTO profiles(uid,name) VALUES (?,?)', member.uid, 'Гость')
    if (req.method === 'DELETE') this.q("UPDATE profiles SET avatar=NULL,mime='',av=0 WHERE uid=?", member.uid)
    else {
      const bytes = new Uint8Array(await req.arrayBuffer())
      if (bytes.length > 60000) return result(413)
      const text = (a, b) => String.fromCharCode(...bytes.slice(a, b))
      const mime = text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP' ? 'image/webp' : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? 'image/jpeg' : ''
      if (!mime) return result(415)
      this.q('UPDATE profiles SET avatar=?,mime=?,av=? WHERE uid=?', bytes.buffer, mime, Date.now(), member.uid)
    }
    this.sendProfile(member.uid)
    return result(204)
  }

  revokeUser(uid) {
    this.q('DELETE FROM members WHERE uid=?', uid)
    this.q('DELETE FROM voice_access WHERE uid=?', uid)
    this.loadVoice()
    this.all({ removed: uid })
    for (const ws of this.room.ctx.getWebSockets(uid)) { this.room.webSocketClose(ws); ws.close(4003, 'access ended') }
  }

  all(m) { this.room.all({ room: m }) }

  // Joins and leaves within a short window are usually reconnects, so they are not repeated in the feed.
  log(kind, u, extra = {}) {
    const last = this.q('SELECT kind,uid,stamp FROM activity WHERE uid=? AND kind=? ORDER BY seq DESC LIMIT 1', u.id, kind)[0]
    if (last && Date.now() - last.stamp < (kind === 'join' ? 120000 : 5000)) return
    const row = this.q('INSERT INTO activity(kind,uid,name,extra,stamp) VALUES (?,?,?,?,?) RETURNING *', kind, u.id, u.name, JSON.stringify(extra), Date.now())[0]
    if (row.seq % 20 === 0) this.q('DELETE FROM activity WHERE seq<=?', row.seq - 60)
    this.all({ activity: row })
  }

  profile(uid) { return this.q('SELECT uid,name,status,color,dnd,av,seen FROM profiles WHERE uid=?', uid)[0] }
  sendProfile(uid) { this.all({ profile: { ...this.profile(uid), member: this.isMember(uid) } }) }
  enter(uid, name) {
    this.q('INSERT OR IGNORE INTO profiles(uid,name,color) VALUES (?,?,?)', uid, name || 'Гость', COLORS[parseInt(uid.slice(0, 6), 16) % COLORS.length])
    this.q('UPDATE profiles SET seen=? WHERE uid=?', Date.now(), uid)
    if (name) this.q('UPDATE profiles SET name=? WHERE uid=?', name, uid)
    return this.profile(uid)
  }
  leave(u) {
    this.q('UPDATE profiles SET seen=? WHERE uid=?', Date.now(), u.id)
    this.sendProfile(u.id)
  }

  songs() {
    const select = 'SELECT songs.*, count(votes.uid) AS score FROM songs LEFT JOIN votes ON songs.seq=votes.song'
    return [
      ...this.q(select + " WHERE done=0 GROUP BY songs.seq ORDER BY CASE state WHEN 'now' THEN 0 WHEN 'next' THEN 1 ELSE 2 END, score DESC, songs.seq LIMIT 40"),
      ...this.q(select + ' WHERE done=1 GROUP BY songs.seq ORDER BY songs.stamp DESC, songs.seq DESC LIMIT 50')
    ]
  }
  queue(s, u, songs = this.songs()) { emit(s, { songs, mine: this.q('SELECT song FROM votes WHERE uid=?', u.id).map(r => r.song) }) }
  updateQueue() {
    this.q('DELETE FROM songs WHERE done=1 AND seq NOT IN (SELECT seq FROM songs WHERE done=1 ORDER BY stamp DESC, seq DESC LIMIT 50)')
    this.q('DELETE FROM votes WHERE song NOT IN (SELECT seq FROM songs)')
    const list = this.songs()
    for (const [s, u] of this.room.users) this.queue(s, u, list)
  }

  invites(s) { emit(s, { invites: this.q('SELECT invites.*, (SELECT count(*) FROM members WHERE grantId=invites.id) AS used FROM invites ORDER BY stamp DESC') }) }

  reactions(row) {
    if (row.rx) return JSON.parse(row.rx)
    const out = {}
    for (const [uid, n] of Object.entries(JSON.parse(row.reacts || '{}'))) if (LEGACY_EMOJI[n]) (out[LEGACY_EMOJI[n]] ||= []).push(uid)
    return out
  }
  row(r) {
    const { rx, reacts, ...m } = r
    m.reacts = this.reactions(r)
    if (m.reply) {
      const p = this.q('SELECT seq,uid,name,body,deleted FROM messages WHERE seq=?', m.reply)[0]
      m.quote = p ? { ...p, body: p.body.slice(0, 120) } : null
    }
    return m
  }
  page(s, { channel, before, from, search }) {
    if (!this.texts.some(t => t.id === channel)) return
    before = seqOf(before); from = seqOf(from)
    const top = before || Number.MAX_SAFE_INTEGER
    if (search) {
      const needle = search.toLowerCase()
      // SQLite lower() only folds ASCII, so Cyrillic search is filtered here.
      const hits = this.q('SELECT * FROM messages WHERE channel=? AND seq<? AND deleted=0 ORDER BY seq DESC', channel, top)
        .filter(r => r.body.toLowerCase().includes(needle) || r.name.toLowerCase().includes(needle))
      return emit(s, { found: hits.slice(0, 30).map(r => this.row(r)), channel, search, before, more: hits.length > 30 })
    }
    const rows = from
      ? this.q('SELECT * FROM messages WHERE channel=? AND seq>=? ORDER BY seq DESC', channel, Math.max(1, from - 12))
      : this.q('SELECT * FROM messages WHERE channel=? AND seq<? ORDER BY seq DESC LIMIT ?', channel, top, PAGE + 1)
    const more = from ? this.q('SELECT seq FROM messages WHERE channel=? AND seq<? LIMIT 1', channel, rows.at(-1)?.seq || 0).length > 0 : rows.length > PAGE
    emit(s, { page: (from ? rows : rows.slice(0, PAGE)).reverse().map(r => this.row(r)), channel, before, from, more })
  }
  pins(channel) { return this.q('SELECT * FROM messages WHERE channel=? AND pin=1 ORDER BY seq DESC', channel).map(r => this.row(r)) }
  unread(u) {
    const out = {}
    for (const { id } of this.texts) {
      let read = this.q('SELECT seq FROM reads WHERE uid=? AND channel=?', u.id, id)[0]?.seq
      if (read === undefined) {
        read = this.q('SELECT max(seq) n FROM messages WHERE channel=?', id)[0].n || 0
        this.q('INSERT INTO reads VALUES (?,?,?)', u.id, id, read)
      }
      const r = this.q('SELECT count(*) n, sum(instr(body,?)>0) m FROM messages WHERE channel=? AND seq>? AND uid!=? AND deleted=0', '@' + u.name, id, read, u.id)[0]
      out[id] = { read, n: r.n, m: r.m || 0 }
    }
    return out
  }

  welcome(s, u) {
    emit(s, {
      profiles: this.q('SELECT uid,name,status,color,dnd,av,seen,(uid IN (SELECT uid FROM members)) AS member FROM profiles ORDER BY seen DESC LIMIT 200'),
      texts: this.texts, unread: this.unread(u),
      history: this.q('SELECT * FROM activity ORDER BY seq DESC LIMIT 30').reverse()
    })
    for (const t of this.texts) emit(s, { pins: this.pins(t.id), channel: t.id })
    this.queue(s, u)
  }

  dispatch(s, u, m) {
    const { op, cid } = m
    const fail = error => emit(s, { error, cid, op })
    if (op === 'typing') {
      if (this.texts.some(t => t.id === m.channel) && this.rate('type' + u.id, 5, 10000)) this.all({ typing: u.id, channel: m.channel })
      return
    }
    if (op === 'read') {
      if (this.texts.some(t => t.id === m.channel) && seqOf(m.seq)) this.q('INSERT INTO reads VALUES (?,?,?) ON CONFLICT(uid,channel) DO UPDATE SET seq=max(seq,excluded.seq)', u.id, m.channel, m.seq)
      return
    }
    if (!this.rate(u.id, 48, 10000)) return fail('Слишком часто. Повторите через несколько секунд.')
    const handler = this['op_' + op]
    if (!handler) return fail('Неизвестное действие')
    if (HOST_ONLY.has(op) && !u.host) return fail('Это может только ведущий')
    return handler.call(this, m, u, s, fail)
  }

  op_profile(m, u, s, fail) {
    const name = clean(m.name, 24) || u.name
    const color = COLORS.includes(m.color) ? m.color : 'copper'
    if (!this.rate('profile' + u.id, 12, 20000)) return fail('Слишком часто меняете профиль')
    this.q('UPDATE profiles SET name=?,status=?,color=?,dnd=? WHERE uid=?', name, clean(m.status, 60), color, m.dnd === true ? 1 : 0, u.id)
    this.sendProfile(u.id)
    if (name !== u.name) { u.name = name; s.serializeAttachment(u); this.room.state() }
  }

  // Voice channels
  voiceName(v, except, fail) {
    const name = clean(v, 24)
    if (!name) return fail('Введите название')
    if (this.voice.some(c => c.id !== except && c.name.toLowerCase() === name.toLowerCase())) return fail('Такой канал уже есть')
    return name
  }
  op_createChannel(m, u, s, fail) {
    if (this.voice.length >= 12) return fail('Максимум 12 голосовых каналов')
    const name = this.voiceName(m.text, '', fail)
    if (!name) return
    const id = crypto.randomUUID()
    // A renamed or hidden channel may still hold this name in the legacy UNIQUE column.
    if (this.q('SELECT id FROM channels WHERE name=?', name).length) {
      this.q('INSERT INTO channels(id,name) VALUES (?,?)', id, name + ' ' + id.slice(0, 4))
      this.setMeta(id, 'name', name)
    } else this.q('INSERT INTO channels(id,name) VALUES (?,?)', id, name)
    if (m.locked === true) { this.setMeta(id, 'locked', 1); this.grant(id, u.id) }
    this.loadVoice(); this.room.state()
    emit(s, { created: id })
  }
  op_renameChannel(m, u, s, fail) {
    if (!this.voice.some(c => c.id === m.key)) return fail('Канал не найден')
    const name = this.voiceName(m.text, m.key, fail)
    if (!name) return
    this.setMeta(m.key, 'name', name)
    this.loadVoice(); this.room.state()
  }
  op_deleteChannel(m, u, s, fail) {
    if (m.key === 'main') return fail('Общий канал нельзя удалить')
    if (!this.voice.some(c => c.id === m.key)) return fail('Канал не найден')
    if ([...this.room.users.values()].some(p => p.voice && p.channel === m.key)) return fail('Сначала дождитесь выхода всех из канала')
    if (BUILTIN.some(([id]) => id === m.key)) this.setMeta(m.key, 'hidden', 1)
    else {
      this.q('DELETE FROM channels WHERE id=?', m.key)
      this.q('DELETE FROM voice_meta WHERE id=?', m.key)
    }
    this.q('DELETE FROM voice_access WHERE channel=?', m.key)
    this.loadVoice(); this.room.state()
  }
  op_lockChannel(m, u, s, fail) {
    if (!this.voice.some(c => c.id === m.key) || m.key === 'main') return fail('Общий канал остаётся открытым')
    this.setMeta(m.key, 'locked', m.value === true ? 1 : 0)
    if (m.value === true) {
      this.grant(m.key, u.id)
      for (const p of this.room.users.values()) if (p.voice && p.channel === m.key) this.grant(m.key, p.id)
    }
    this.loadVoice(); this.room.state()
  }
  op_grant(m, u, s, fail) {
    const c = this.voice.find(c => c.id === m.key)
    if (!c?.locked || !this.isMember(m.uid)) return fail('Канал уже открыт')
    if (!u.host && !(u.voice && u.channel === m.key)) return fail('Впускать могут ведущий и участники канала')
    this.grant(m.key, m.uid)
    const target = this.room.find(m.uid)
    if (target) emit(target[0], { granted: m.key })
    this.room.state()
  }
  op_ungrant(m, u, s, fail) {
    if (!this.accessList.get(m.key)?.has(m.uid)) return fail('У участника нет доступа')
    this.q('DELETE FROM voice_access WHERE channel=? AND uid=?', m.key, m.uid)
    this.loadVoice()
    const target = this.room.find(m.uid)
    if (target && target[1].voice && target[1].channel === m.key && !target[1].host) this.eject(target, 'Доступ к каналу закрыт')
    this.room.state()
  }
  op_knock(m, u, s, fail) {
    const c = this.voice.find(c => c.id === m.key)
    if (!c?.locked || this.canJoin(u, m.key)) return fail('Канал уже открыт для вас')
    if (!this.rate('knock' + u.id, 2, 30000)) return fail('Вы уже постучали. Подождите ответа.')
    let heard = 0
    for (const [ws, p] of this.room.users) if (p !== u && (p.host || (p.voice && p.channel === m.key))) { emit(ws, { knock: u.id, channel: m.key }); heard++ }
    emit(s, { note: heard ? 'Запрос отправлен' : 'Сейчас некому открыть канал' })
  }
  eject([ws, p], reason) {
    Object.assign(p, { voice: false, channel: '', share: '', silenced: false })
    ws.serializeAttachment(p)
    emit(ws, { force: 'leave', reason })
  }
  voiceTarget(m, fail) {
    const target = this.room.find(m.uid)
    return target?.[1].voice ? target : fail('Участник уже не в звонке')
  }
  op_voiceKick(m, u, s, fail) {
    const t = this.voiceTarget(m, fail)
    if (!t) return
    this.eject(t, 'Ведущий отключил вас от звонка'); this.room.state()
  }
  op_voiceMove(m, u, s, fail) {
    const t = this.voiceTarget(m, fail), c = this.voice.find(c => c.id === m.key)
    if (!t) return
    if (!c) return fail('Канал не найден')
    if (c.locked) this.grant(c.id, m.uid)
    Object.assign(t[1], { channel: c.id, share: '' })
    t[0].serializeAttachment(t[1])
    emit(t[0], { force: 'move', channel: c.id, reason: 'Ведущий перенёс вас в «' + c.name + '»' })
    this.room.state()
  }
  op_voiceMute(m, u, s, fail) {
    const t = this.voiceTarget(m, fail)
    if (!t) return
    t[1].silenced = m.value === true
    t[0].serializeAttachment(t[1]); this.room.state()
  }

  // Text channels
  op_createText(m, u, s, fail) {
    const name = clean(m.text, 24).toLowerCase().replace(/\s+/g, '-')
    if (!name || this.texts.some(t => t.name === name)) return fail('Выберите другое название')
    if (this.texts.length >= 12) return fail('Максимум 12 текстовых каналов')
    const id = crypto.randomUUID()
    this.q('INSERT INTO text_channels VALUES (?,?,?)', id, name, Date.now())
    this.loadTexts(); this.room.state(); emit(s, { createdText: id })
  }
  op_renameText(m, u, s, fail) {
    const name = clean(m.text, 24).toLowerCase().replace(/\s+/g, '-')
    if (!name || this.texts.some(t => t.name === name && t.id !== m.key)) return fail('Выберите другое название')
    this.q('UPDATE text_channels SET name=? WHERE id=?', name, String(m.key))
    this.loadTexts(); this.room.state()
  }
  op_deleteText(m, u, s, fail) {
    if (m.key === 'general') return fail('Основной канал нельзя удалить')
    if (!this.texts.some(t => t.id === m.key)) return fail('Канал не найден')
    for (const sql of ['DELETE FROM messages WHERE channel=?', 'DELETE FROM reads WHERE channel=?', 'DELETE FROM text_channels WHERE id=?']) this.q(sql, m.key)
    this.loadTexts(); this.room.state()
  }

  // Messages
  op_page(m, u, s) { this.page(s, { ...m, search: clean(m.search, 64) }) }
  op_send(m, u, s, fail) {
    if (!uuid(cidOf(m))) return
    const prior = this.q('SELECT * FROM messages WHERE uid=? AND cid=?', u.id, m.cid)[0]
    if (prior) return emit(s, { message: this.row(prior) })
    if (!this.texts.some(t => t.id === m.channel)) return fail('Канал удалён')
    if (!this.rate('msg' + u.id, 6, 5000)) return fail('Пауза на 5 секунд')
    const body = clean(m.text, 2001)
    if (!body || body.length > 2000) return fail('Сообщение должно содержать от 1 до 2000 знаков')
    const reply = seqOf(m.reply) && this.q('SELECT seq FROM messages WHERE seq=? AND channel=?', m.reply, m.channel).length ? m.reply : 0
    const row = this.q('INSERT INTO messages(uid,cid,name,body,stamp,reply,channel) VALUES(?,?,?,?,?,?,?) RETURNING *', u.id, m.cid, u.name, body, Date.now(), reply, m.channel)[0]
    if (row.seq % 25 === 0) this.q('DELETE FROM messages WHERE channel=? AND pin=0 AND seq<=(SELECT seq FROM messages WHERE channel=? ORDER BY seq DESC LIMIT 1 OFFSET ?)', m.channel, m.channel, KEEP_MESSAGES)
    this.all({ message: this.row(row) })
  }
  target(m, fail) {
    const row = this.q('SELECT * FROM messages WHERE seq=?', seqOf(m.seq))[0]
    return row && !row.deleted ? row : fail('Сообщение недоступно')
  }
  changed(seq) { this.all({ update: this.row(this.q('SELECT * FROM messages WHERE seq=?', seq)[0]) }) }
  op_pin(m, u, s, fail) {
    const row = this.target(m, fail)
    if (!row) return
    if (!row.pin && this.pins(row.channel).length >= 20) return fail('Можно закрепить до 20 сообщений')
    this.q('UPDATE messages SET pin=? WHERE seq=?', row.pin ? 0 : 1, row.seq)
    this.changed(row.seq); this.all({ pins: this.pins(row.channel), channel: row.channel })
  }
  op_delete(m, u, s, fail) {
    const row = this.target(m, fail)
    if (!row) return
    if (row.uid !== u.id && !u.host) return fail('Нет прав на это действие')
    this.q("UPDATE messages SET deleted=1,body='',reacts='{}',rx='',pin=0 WHERE seq=?", row.seq)
    this.changed(row.seq)
    if (row.pin) this.all({ pins: this.pins(row.channel), channel: row.channel })
  }
  op_edit(m, u, s, fail) {
    const row = this.target(m, fail), body = clean(m.text, 2000)
    if (!row) return
    if (row.uid !== u.id || !body) return fail('Нет прав на это действие')
    if (body !== row.body) this.q('UPDATE messages SET body=?,edited=1 WHERE seq=?', body, row.seq)
    this.changed(row.seq)
  }
  op_react(m, u, s, fail) {
    const row = this.target(m, fail)
    if (!row) return
    const emoji = typeof m.emoji === 'string' && m.emoji.length <= 24 && EMOJI.test(m.emoji) ? m.emoji : ''
    if (!emoji) return fail('Такая реакция не поддерживается')
    const all = this.reactions(row), list = all[emoji] || []
    if (list.includes(u.id)) all[emoji] = list.filter(x => x !== u.id)
    else {
      if (!all[emoji] && Object.keys(all).length >= 12) return fail('Достаточно реакций для одного сообщения')
      all[emoji] = [...list, u.id]
    }
    if (!all[emoji].length) delete all[emoji]
    this.q("UPDATE messages SET rx=?,reacts='{}' WHERE seq=?", JSON.stringify(all), row.seq)
    this.changed(row.seq)
  }

  // Song requests
  op_song(m, u, s, fail) {
    const link = trackLink(m.link), text = clean(m.text, 120)
    if (m.link && !link) return fail('Ссылка должна начинаться с https://')
    if (!text) return fail('Укажите артиста и трек')
    if (!this.rate('song' + u.id, 3, 30000)) return fail('Не более трёх заявок за 30 секунд')
    if (this.q('SELECT count(*) n FROM songs WHERE done=0')[0].n >= 40) return fail('Очередь заполнена')
    this.q('INSERT INTO songs(uid,name,text,link,stamp) VALUES(?,?,?,?,?)', u.id, u.name, text, link, Date.now())
    this.log('song', u, { text })
    this.updateQueue()
  }
  op_vote(m, u, s, fail) {
    if (!this.q('SELECT seq FROM songs WHERE seq=? AND done=0', seqOf(m.seq)).length) return fail('Трек уже не в очереди')
    if (!this.rate('vote' + u.id, 10, 5000)) return fail('Слишком много голосов подряд')
    if (m.value === true) this.q('INSERT OR IGNORE INTO votes VALUES(?,?)', m.seq, u.id)
    else this.q('DELETE FROM votes WHERE song=? AND uid=?', m.seq, u.id)
    this.updateQueue()
  }
  op_done(m) { this.q("UPDATE songs SET done=1,state='',stamp=? WHERE seq=?", Date.now(), seqOf(m.seq)); this.updateQueue() }
  op_now(m, u, s, fail) {
    if (!this.q('SELECT seq FROM songs WHERE seq=? AND done=0', seqOf(m.seq)).length) return fail('Трек уже не в очереди')
    this.q("UPDATE songs SET done=1,state='',stamp=? WHERE state='now' AND seq!=?", Date.now(), m.seq)
    this.q("UPDATE songs SET state='now' WHERE seq=?", m.seq)
    this.updateQueue()
  }
  op_next(m) {
    const was = this.q('SELECT state FROM songs WHERE seq=?', seqOf(m.seq))[0]?.state
    this.q("UPDATE songs SET state='' WHERE state='next'")
    if (was !== 'next') this.q("UPDATE songs SET state='next' WHERE seq=? AND done=0", seqOf(m.seq))
    this.updateQueue()
  }
  op_requeue(m, u, s, fail) {
    if (this.q('SELECT count(*) n FROM songs WHERE done=0')[0].n >= 40) return fail('Очередь заполнена')
    this.q('DELETE FROM votes WHERE song=?', seqOf(m.seq))
    this.q("UPDATE songs SET done=0,state='',stamp=? WHERE seq=?", Date.now(), seqOf(m.seq))
    this.updateQueue()
  }
  op_unsong(m, u, s, fail) {
    const row = this.q('SELECT * FROM songs WHERE seq=?', seqOf(m.seq))[0]
    if (!row || (row.uid !== u.id && !u.host)) return fail('Удалить заявку может автор или ведущий')
    this.q('DELETE FROM songs WHERE seq=?', row.seq); this.updateQueue()
  }
  op_clearHistory() { this.q('DELETE FROM songs WHERE done=1'); this.updateQueue() }

  // Room management
  op_invites(m, u, s) { this.invites(s) }
  op_invite(m, u, s, fail) {
    if (this.q('SELECT count(*) n FROM invites')[0].n >= 12) return fail('Сначала отзовите одно из приглашений')
    this.q('INSERT INTO invites VALUES(?,?,?)', crypto.randomUUID(), clean(m.label, 32) || 'Друзья', Date.now())
    this.invites(s)
  }
  op_revoke(m, u, s) {
    if (uuid(m.key)) {
      this.q('DELETE FROM invites WHERE id=?', m.key)
      for (const row of this.q('SELECT uid FROM members WHERE grantId=?', m.key)) this.revokeUser(row.uid)
    }
    this.invites(s)
  }
  op_remove(m, u, s, fail) {
    if (m.uid === u.id || !this.isMember(m.uid)) return fail('Участник уже вышел')
    this.revokeUser(m.uid)
    this.sendProfile(m.uid)
  }
  op_handoff(m, u, s, fail) {
    const target = this.room.find(m.uid)
    if (!target || target[1] === u) return fail('Участник вышел')
    const [next, h] = target
    if (!h.trusted) return fail('Для управления нужен вход по коду')
    Object.assign(u, { host: false, mode: '', start: 0, track: null })
    Object.assign(h, { host: true, playing: false, route: '' })
    s.serializeAttachment(u); next.serializeAttachment(h)
    this.room.state(); this.log('host', h)
  }
}

const cidOf = m => m.cid
const HOST_ONLY = new Set(['createChannel', 'renameChannel', 'deleteChannel', 'lockChannel', 'ungrant', 'voiceKick', 'voiceMove', 'voiceMute', 'createText', 'renameText', 'deleteText', 'pin', 'done', 'now', 'next', 'requeue', 'clearHistory', 'invites', 'invite', 'revoke', 'remove', 'handoff'])
