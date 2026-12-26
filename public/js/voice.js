import { S, emit, on, prefs, setPref, toast, chime, person } from './core.js'
import { send, live, command } from './net.js'
import { RTC, applyOutput } from './music.js'

export const V = { mic: null, joining: false, channel: '', muted: false, deaf: false, held: false, ctx: null, chain: null, share: '', since: 0, noise: 'idle' }
export const calls = new Map()
export const speaking = new Set()
export const hooks = { ended() {}, moved() {}, data() {}, gone() {} }

let master, nonce = 0, poll, reopening = false
const changed = () => emit('voice')
export const members = () => S.people.filter(p => p.voice && p.channel === V.channel)
export const peerPref = uid => prefs.peers[uid] || { v: 100, m: false }
export const micOpen = () => !!V.mic && !V.muted && !V.deaf && (!prefs.ptt || V.held)
export const canEnter = c => !!c && (!c.locked || S.host || c.allowed?.includes(S.id))

export function voiceState() {
  return { voice: !!V.mic, channel: V.channel || 'main', muted: !micOpen(), deaf: V.deaf, share: V.share }
}

function limiter(ctx) {
  const d = ctx.createDynamicsCompressor()
  d.threshold.value = -5; d.knee.value = 3; d.ratio.value = 18; d.attack.value = .003; d.release.value = .19
  return d
}

// ---------- microphone chain: source → RNNoise → gain → limiter → gate → output ----------
const modules = new WeakMap()
async function rnnoise(ctx) {
  if (!ctx.audioWorklet || ctx.sampleRate !== 48000) throw Error('unsupported')
  if (!modules.has(ctx)) modules.set(ctx, Promise.all([
    import('/noise/index.js'),
    fetch('/noise/rnnoise.wasm').then(r => { if (!r.ok) throw Error('wasm'); return r.arrayBuffer() }),
    ctx.audioWorklet.addModule('/noise/workletProcessor.js')
  ]))
  const [lib, wasmBinary] = await modules.get(ctx)
  const node = new lib.RnnoiseWorkletNode(ctx, { maxChannels: 1, wasmBinary })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish('timeout'), 4000)
    function finish(msg) {
      clearTimeout(timer); node.port.onmessage = node.onprocessorerror = null
      if (msg === 'ready') resolve(node)
      else { node.destroy(); reject(Error(String(msg))) }
    }
    node.port.onmessage = e => finish(e.data); node.onprocessorerror = () => finish('processor')
  })
}

function micOptions(fallback) {
  return {
    echoCancellation: prefs.echo, autoGainControl: prefs.agc, noiseSuppression: prefs.filter === 'native' || !!fallback, channelCount: 1,
    ...(prefs.mic ? { deviceId: { exact: prefs.mic } } : {})
  }
}
async function openMic(fallback) {
  try { return await navigator.mediaDevices.getUserMedia({ audio: micOptions(fallback), video: false }) } catch (e) {
    if (!prefs.mic || !['OverconstrainedError', 'NotFoundError'].includes(e.name)) throw e
    setPref('mic', '')
    toast('Выбранный микрофон не найден. Включён системный.', { icon: 'mic' })
    return navigator.mediaDevices.getUserMedia({ audio: micOptions(fallback), video: false })
  }
}

// Chrome keeps a worklet node, and its whole context, in memory until the processor itself returns false.
// It can only do that while it is still wired up and the context runs, so both are released a moment later.
const SETTLE = 300
const closeLater = ctx => { if (ctx) setTimeout(() => ctx.close().catch(() => {}), SETTLE * 2) }

export async function createChain(ctx, stream) {
  let input, cleaner = null, closed = false
  const gain = ctx.createGain(), limit = limiter(ctx), out = ctx.createMediaStreamDestination(), monitor = ctx.createGain()
  gain.gain.value = prefs.boost / 100; monitor.gain.value = 0
  await ctx.audioWorklet.addModule('/gate.js')
  const gate = new AudioWorkletNode(ctx, 'gate', { channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1] })
  gate.port.postMessage(prefs.gate)
  gain.connect(limit).connect(gate); gate.connect(out); gate.connect(monitor).connect(ctx.destination)
  const wire = () => {
    if (!input) return
    input.disconnect(); cleaner?.disconnect()
    if (cleaner) input.connect(cleaner).connect(gain)
    else input.connect(gain)
  }
  const retire = node => {
    node.onprocessorerror = null; node.disconnect(); node.connect(out); node.destroy()
    setTimeout(() => { node.disconnect(); node.port.close() }, SETTLE)
  }
  const chain = {
    out, level: -100, open: false, onlevel: null, state: 'off',
    bind(s) { input?.disconnect(); input = ctx.createMediaStreamSource(s); wire() },
    boost(v) { gain.gain.setTargetAtTime(v / 100, ctx.currentTime, .02) },
    threshold(v) { gate.port.postMessage(v) },
    monitor(v) { monitor.gain.setTargetAtTime(v ? 1 : 0, ctx.currentTime, .02) },
    async noise(mode) {
      if (cleaner) { const old = cleaner; cleaner = null; wire(); retire(old) }
      chain.state = mode === 'native' ? 'native' : 'off'
      if (mode !== 'ai') return true
      try {
        const node = await rnnoise(ctx)
        if (closed || prefs.filter !== 'ai') { retire(node); return true }
        cleaner = node; chain.state = 'ai'
        node.onprocessorerror = () => { if (cleaner === node) { cleaner = null; chain.state = 'fallback'; wire(); emit('voice') } }
        wire()
        return true
      } catch (e) { console.warn('RNNoise', e.message); chain.state = 'fallback'; return false }
    },
    close() {
      closed = true
      if (cleaner) { retire(cleaner); cleaner = null }
      monitor.disconnect(); input?.disconnect()
      gate.port.onmessage = null; gate.port.postMessage('close')
      setTimeout(() => { for (const n of [gain, limit, gate]) n.disconnect(); gate.port.close() }, SETTLE)
      out.stream.getTracks().forEach(t => t.stop())
    }
  }
  gate.port.onmessage = ({ data }) => { chain.level = data[0]; chain.open = !!data[1]; chain.onlevel?.(chain.level, chain.open) }
  chain.bind(stream)
  return chain
}

function gateTracks() {
  const open = micOpen()
  for (const t of [V.mic?.getAudioTracks()[0], V.chain?.out.stream.getAudioTracks()[0]]) if (t) t.enabled = open
}
function publish() { gateTracks(); send(voiceState()); changed() }

// ---------- joining and leaving ----------
export async function join(channel = 'main') {
  if (V.joining || V.channel === channel && V.mic) return
  if (!live()) return toast('Нет соединения с комнатой.', { icon: 'offline', tone: 'bad' })
  const target = S.channels.find(c => c.id === channel)
  if (!target) return
  if (!canEnter(target)) return command('knock', { key: channel })
  if (V.mic) return move(channel)
  const token = ++nonce
  const stale = () => token !== nonce || !S.connected
  V.joining = true; V.channel = channel; changed()
  let stream
  try {
    const ctx = V.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' })
    if (prefs.out) applyOutput(ctx)
    await ctx.resume()
    stream = await openMic()
    if (stale()) { stream.getTracks().forEach(t => t.stop()); if (token === nonce) leave(true); return }
    const chain = await createChain(ctx, stream)
    const clean = await chain.noise(prefs.filter)
    if (stale()) { chain.close(); stream.getTracks().forEach(t => t.stop()); if (token === nonce) leave(true); return }
    V.mic = stream; V.chain = chain
    master = ctx.createGain(); master.connect(limiter(ctx)).connect(ctx.destination)
    applyMaster(); watchMic(stream)
    if (!clean) stream.getAudioTracks()[0].applyConstraints(micOptions(true)).catch(() => {})
    chain.onlevel = (level, open) => mark(S.id, micOpen() && open && level > -52)
    V.joining = false; V.since = Date.now()
    clearInterval(poll); poll = setInterval(listen, 120)
    publish(); chime('join')
  } catch (e) {
    if (token !== nonce) return
    stream?.getTracks().forEach(t => t.stop())
    leave(true)
    toast(e.name === 'NotAllowedError' ? 'Разрешите доступ к микрофону в настройках сайта и повторите.' : e.name === 'NotFoundError' ? 'Микрофон не найден. Подключите его и повторите.' : 'Не удалось открыть микрофон. Возможно, его занимает другая программа.', { icon: 'micOff', tone: 'bad', ms: 8000 })
  }
}
function watchMic(stream) {
  stream.getAudioTracks()[0].onended = () => { if (V.mic === stream) { leave(); toast('Микрофон отключился, звонок завершён.', { icon: 'micOff', tone: 'bad' }) } }
}
function move(channel) {
  hooks.moved()
  for (const pid of [...calls.keys()]) hang(pid)
  V.channel = channel; V.since = Date.now(); speaking.clear()
  publish(); chime('join')
}
export function forced(m) {
  if (m.force === 'leave') { if (V.mic || V.joining) leave(true); toast(m.reason, { icon: 'phoneOff' }) }
  if (m.force === 'move' && V.mic && V.channel !== m.channel) { move(m.channel); toast(m.reason, { icon: 'move' }) }
}
export function leave(quiet = false) {
  nonce++
  const was = !!V.mic
  hooks.ended()
  for (const pid of [...calls.keys()]) hang(pid)
  clearInterval(poll)
  V.mic?.getTracks().forEach(t => { t.onended = null; t.stop() })
  V.chain?.close(); closeLater(V.ctx)
  Object.assign(V, { mic: null, ctx: null, chain: null, joining: false, muted: false, deaf: false, held: false, share: '', since: 0, channel: '' })
  master = null; speaking.clear(); emit('speaking')
  if (was) send(voiceState())
  if (was && !quiet) chime('leave')
  changed()
}

export function toggleMic() {
  if (!V.mic) return
  if (V.deaf) { V.deaf = false; V.muted = false; applyMaster() } else V.muted = !V.muted
  chime(V.muted ? 'off' : 'on'); publish()
}
export function toggleDeaf() {
  if (!V.mic) return
  V.deaf = !V.deaf; applyMaster(); chime(V.deaf ? 'off' : 'on'); publish()
}
export function talk(value) {
  if (!prefs.ptt || !V.mic || V.held === value) return
  V.held = value; publish()
}
function applyMaster() { if (master) master.gain.setTargetAtTime(V.deaf ? 0 : prefs.voices / 100, V.ctx.currentTime, .02) }
function applyPeer(pid) {
  const p = calls.get(pid), own = peerPref(pid)
  if (p?.mix) p.mix.gain.setTargetAtTime(own.m || person(pid)?.silenced ? 0 : own.v / 100, V.ctx.currentTime, .015)
}
export function setPeer(uid, patch) {
  const all = { ...prefs.peers, [uid]: { ...peerPref(uid), ...patch } }
  const keys = Object.keys(all)
  for (const k of keys.slice(0, Math.max(0, keys.length - 100))) delete all[k]
  setPref('peers', all); applyPeer(uid)
}

on('pref', k => {
  if (k === 'voices') applyMaster()
  if (k === 'boost') V.chain?.boost(prefs.boost)
  if (k === 'gate') V.chain?.threshold(prefs.gate)
  if (k === 'out') applyOutput(V.ctx)
  if (k === 'ptt' && V.mic) { V.held = false; publish() }
  if (['filter', 'echo', 'agc', 'mic'].includes(k)) reopen()
})
// Constraint changes reopen the device, because browsers ignore most of them on a live track.
async function reopen() {
  if (!V.mic || reopening) { reopening = reopening && 'again'; return }
  reopening = true
  const before = V.mic, chain = V.chain
  try {
    const clean = await chain.noise(prefs.filter)
    if (V.mic !== before) return
    const stream = await openMic(!clean)
    if (V.mic !== before) { stream.getTracks().forEach(t => t.stop()); return }
    V.mic = stream; chain.bind(stream); watchMic(stream); gateTracks()
    before.getTracks().forEach(t => { t.onended = null; t.stop() })
  } catch { toast('Устройство недоступно. Остался прежний микрофон.', { icon: 'micOff', tone: 'bad' }) } finally {
    const again = reopening === 'again'
    reopening = false; changed()
    if (again) reopen()
  }
}

// ---------- speaking indicators ----------
function mark(uid, value) {
  if (speaking.has(uid) === value) return
  value ? speaking.add(uid) : speaking.delete(uid)
  emit('speaking')
}
const samples = new Float32Array(512)
function listen() {
  if (document.hidden) return
  for (const [pid, p] of calls) {
    if (!p.meter) continue
    p.meter.getFloatTimeDomainData(samples)
    let sum = 0
    for (const x of samples) sum += x * x
    const loud = sum > .12 && !person(pid)?.muted
    if (loud) p.loudAt = performance.now()
    mark(pid, loud || performance.now() - (p.loudAt || -1e4) < 260)
  }
  for (const uid of speaking) if (uid !== S.id && !calls.has(uid)) mark(uid, false)
}
export const linkState = uid => uid === S.id ? 'connected' : calls.get(uid)?.pc.connectionState || 'new'

// ---------- peer connections ----------
export function hang(pid) {
  const p = calls.get(pid)
  if (!p) return
  calls.delete(pid)
  clearTimeout(p.timeout); clearTimeout(p.grace)
  p.meter?.disconnect(); p.input?.disconnect(); p.mix?.disconnect()
  if (p.sound) { p.sound.pause(); p.sound.srcObject = null }
  if (p.dc) p.dc.onopen = p.dc.onmessage = null
  p.pc.onicecandidate = p.pc.onconnectionstatechange = p.pc.ontrack = p.pc.ondatachannel = null
  p.pc.close()
}
function peer(pid, sid) {
  hang(pid)
  const pc = new RTCPeerConnection(RTC), p = { pc, sid, queue: [], local: [], sent: false }
  calls.set(pid, p)
  const alive = () => calls.get(pid) === p
  p.emit = packet => { if (alive()) send({ to: pid, call: { sid, ...packet } }) }
  pc.onicecandidate = ({ candidate }) => { if (candidate) p.sent ? p.emit({ ice: candidate }) : p.local.push(candidate) }
  p.describe = async desc => {
    await pc.setLocalDescription(desc)
    p.emit({ desc: pc.localDescription }); p.sent = true
    for (const ice of p.local) p.emit({ ice })
    p.local = []
  }
  pc.ontrack = e => {
    if (!alive() || e.track.kind !== 'audio') return
    const stream = new MediaStream([e.track])
    p.sound = new Audio(); p.sound.muted = true; p.sound.srcObject = stream
    p.input = V.ctx.createMediaStreamSource(stream); p.mix = V.ctx.createGain(); p.meter = V.ctx.createAnalyser(); p.meter.fftSize = 512
    p.input.connect(p.meter); p.input.connect(p.mix).connect(master)
    applyPeer(pid); p.sound.play().catch(() => {})
  }
  const bind = dc => {
    p.dc = dc
    dc.onopen = () => { if (alive()) hooks.data(pid, 'open') }
    dc.onmessage = e => { if (alive()) hooks.data(pid, e.data) }
  }
  if (S.id < pid) bind(pc.createDataChannel('voice-room'))
  else pc.ondatachannel = e => bind(e.channel)
  const track = V.chain.out.stream.getAudioTracks()[0], sender = pc.addTrack(track, V.chain.out.stream)
  const retry = () => { if (alive() && S.connected && V.mic && !p.grace && S.id < pid) call(pid) }
  if (S.id < pid) p.timeout = setTimeout(retry, 20000)
  pc.onconnectionstatechange = () => {
    if (!alive()) return
    if (pc.connectionState === 'connected') {
      clearTimeout(p.timeout)
      const params = sender.getParameters()
      if (params.encodings?.[0]) { params.encodings[0].maxBitrate = 64000; sender.setParameters(params).catch(() => {}) }
    } else if (['failed', 'disconnected'].includes(pc.connectionState)) { clearTimeout(p.timeout); p.timeout = setTimeout(retry, 5000) }
    changed()
  }
  return p
}
async function call(pid) {
  try { const p = peer(pid, crypto.randomUUID()); await p.describe(await p.pc.createOffer()) } catch (e) { console.warn('voice', e.name) }
}
export async function signal(pid, { sid, desc, ice }) {
  if (!V.mic || !members().some(u => u.id === pid)) return
  try {
    let p = calls.get(pid)
    if (desc?.type === 'offer' && pid < S.id) p = peer(pid, sid)
    if (!p || sid !== p.sid) return
    if (desc) {
      await p.pc.setRemoteDescription(desc)
      for (const c of p.queue) await p.pc.addIceCandidate(c)
      p.queue = []
      if (desc.type === 'offer') await p.describe(await p.pc.createAnswer())
    } else if (ice) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(ice)
      else p.queue.push(ice)
    }
  } catch (e) { console.warn('voice', e.name) }
}
let known = new Set()
export function sync() {
  const list = members()
  if (!V.mic || !list.some(p => p.id === S.id)) { known = new Set(); return }
  for (const [pid, p] of calls) {
    const u = person(pid)
    if (!u) {
      // The person lost the room socket; the direct link may outlive it, so keep the audio for a while.
      p.wasAway = true
      if (!p.grace) {
        const expire = () => {
          if (calls.get(pid) !== p) return
          if (p.pc.connectionState === 'connected' && p.dc?.readyState === 'open') { p.grace = setTimeout(expire, 10000); return }
          hang(pid); hooks.gone(pid); changed()
        }
        p.grace = setTimeout(expire, 30000)
      }
      continue
    }
    clearTimeout(p.grace); p.grace = null
    const state = p.pc.connectionState
    if (!u.voice || u.channel !== V.channel || ['closed', 'failed'].includes(state) || (state !== 'connected' && p.wasAway)) hang(pid)
    else applyPeer(pid)
    p.wasAway = false
  }
  const now = new Set(list.map(u => u.id))
  if (known.size) {
    if ([...now].some(u => !known.has(u) && u !== S.id)) chime('join')
    else if ([...known].some(u => !now.has(u) && u !== S.id)) chime('leave')
  }
  known = now
  for (const u of list) if (S.id < u.id && !calls.has(u.id)) call(u.id)
}

document.addEventListener('pointerdown', () => { for (const p of calls.values()) if (p.sound?.paused) p.sound.play().catch(() => {}) })
addEventListener('blur', () => talk(false))
document.addEventListener('visibilitychange', () => { if (document.hidden) talk(false) })
navigator.mediaDevices?.addEventListener?.('devicechange', () => emit('devices'))

// ---------- microphone test outside a call ----------
export async function micTest(onlevel) {
  if (V.chain) {
    const chain = V.chain, before = chain.onlevel
    chain.onlevel = (l, o) => { before?.(l, o); onlevel(l, o) }
    return { chain, stop() { chain.monitor(false); chain.onlevel = before } }
  }
  const ctx = new AudioContext({ sampleRate: 48000 })
  let stream
  try {
    await ctx.resume()
    if (prefs.out) applyOutput(ctx)
    stream = await openMic()
    const chain = await createChain(ctx, stream)
    await chain.noise(prefs.filter)
    chain.onlevel = onlevel
    const follow = k => { if (k === 'boost') chain.boost(prefs.boost); if (k === 'gate') chain.threshold(prefs.gate); if (k === 'filter') chain.noise(prefs.filter) }
    const off = on('pref', follow)
    let running = true
    return { chain, stop() { if (!running) return; running = false; off(); chain.close(); stream.getTracks().forEach(t => t.stop()); closeLater(ctx) } }
  } catch (e) { stream?.getTracks().forEach(t => t.stop()); ctx.close(); throw e }
}
export async function devices() {
  const list = await navigator.mediaDevices?.enumerateDevices().catch(() => []) || []
  const pick = kind => list.filter(d => d.kind === kind && d.deviceId && !['default', 'communications'].includes(d.deviceId) && d.label).map(d => [d.deviceId, d.label])
  return { inputs: pick('audioinput'), outputs: pick('audiooutput') }
}
