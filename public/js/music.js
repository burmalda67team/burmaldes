import { S, emit, prefs, on, toast } from './core.js'
import { send, sendBinary, live } from './net.js'
import { tabCapture, companionAudio, openBridge } from './bridge.js'

export const RTC = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] }

// Music is a separate audio graph from voice: no gain control, suppression or limiter ever touches it.
export const M = { playing: false, busy: false, silent: false, route: '', session: 0, stream: null, output: null, analyser: null, ctx: null, stats: null }
let gain, codec, source, node, bridge, relayBus, relayNeeded = false, stamp = 0, next = 0, fallback, watch
const peers = new Map()

export const active = () => S.host ? !!S.mode : M.playing
export const reconnectingGuests = () => S.host && [...peers.values()].some(p => p.grace)
const changed = () => emit('music')

function dropPeer(pid) {
  const p = peers.get(pid)
  if (!p) return
  peers.delete(pid)
  for (const t of [p.retry, p.grace, p.watch]) clearTimeout(t)
  clearInterval(p.stats)
  if (p.audio) { p.audio.pause(); p.audio.srcObject = null }
  p.source?.disconnect(); p.bus?.disconnect()
  p.pc.onicecandidate = p.pc.onconnectionstatechange = p.pc.ontrack = null
  p.pc.close()
}
function resetLinks() {
  for (const pid of [...peers.keys()]) dropPeer(pid)
  clearTimeout(fallback)
  M.route = ''; M.stats = null; relayNeeded = false
  if (relayBus) relayBus.gain.value = 0
}
function openBus(bus, enabled) {
  if (!bus || !M.ctx) return
  const now = M.ctx.currentTime
  bus.gain.cancelScheduledValues(now); bus.gain.setValueAtTime(0, now)
  if (enabled) bus.gain.linearRampToValueAtTime(1, now + .025)
}
// Exactly one of the two paths is audible at any time, which is what prevents doubled sound.
function useRoute(value) {
  if (S.host || !M.playing || !S.mode || M.route === value) return
  M.route = value
  openBus(relayBus, value === 'relay')
  for (const p of peers.values()) openBus(p.bus, value === 'direct')
  send({ route: value }); changed()
}
function waitForAudio() {
  clearTimeout(fallback)
  fallback = setTimeout(() => { if (M.route !== 'direct') useRoute('relay') }, 12000)
}

export function syncLinks(m) {
  if (M.session !== m.start) {
    resetLinks(); M.session = m.start
    if (!S.host && M.playing && S.mode) waitForAudio()
  }
  if (!S.mode || !S.host) return
  const listeners = m.people.filter(p => p.playing && !p.host)
  const needed = listeners.some(p => p.route === 'relay')
  if (needed !== relayNeeded) node?.port.postMessage(needed)
  relayNeeded = needed
  for (const [pid, p] of peers) {
    if (listeners.some(u => u.id === pid)) {
      clearTimeout(p.grace); p.grace = null
      if (['failed', 'closed'].includes(p.pc.connectionState)) dropPeer(pid)
    } else if (m.people.some(u => u.id === pid)) dropPeer(pid)
    else if (!p.grace) {
      const expire = () => {
        if (peers.get(pid) !== p) return
        if (p.pc.connectionState === 'connected' && p.dc?.readyState === 'open') p.grace = setTimeout(expire, 12000)
        else { dropPeer(pid); changed() }
      }
      p.grace = setTimeout(expire, 15000)
    }
  }
  if (M.output) for (const p of listeners) if (!peers.has(p.id)) offer(p.id)
}

function musicSDP(desc, bitrate = 128000) {
  const opus = desc.sdp.match(/a=rtpmap:(\d+) opus\/48000/i)?.[1]
  const sdp = opus ? desc.sdp.split('\r\n').map(l => l.startsWith('a=fmtp:' + opus + ' ') ? l + `;stereo=1;sprop-stereo=1;maxaveragebitrate=${bitrate};usedtx=0` : l).join('\r\n') : desc.sdp
  return { type: desc.type, sdp }
}

function link(pid, sid) {
  dropPeer(pid)
  const pc = new RTCPeerConnection(RTC), p = { pc, sid, queue: [], local: [], sent: false }
  peers.set(pid, p)
  const alive = () => peers.get(pid) === p
  if (S.host) p.dc = pc.createDataChannel('room')
  else pc.ondatachannel = e => { p.dc = e.channel }
  p.signal = data => { if (alive()) send({ to: pid, signal: { sid, ...data } }) }
  pc.onicecandidate = e => {
    if (!e.candidate || !alive()) return
    const ice = e.candidate.toJSON()
    p.sent ? p.signal({ ice }) : p.local.push(ice)
  }
  p.describe = async d => {
    await pc.setLocalDescription(musicSDP(d))
    p.signal({ desc: pc.localDescription }); p.sent = true
    for (const ice of p.local) p.signal({ ice })
    p.local = []
  }
  p.retryLater = () => {
    if (!alive() || p.retry) return
    if (!S.host) useRoute('relay')
    else p.retry = setTimeout(() => { p.retry = null; if (alive() && S.connected && S.mode && M.output && !p.grace) offer(pid) }, 6000)
  }
  pc.onconnectionstatechange = () => {
    if (!alive()) return
    clearTimeout(p.watch)
    if (pc.connectionState === 'disconnected') p.watch = setTimeout(p.retryLater, 3500)
    if (pc.connectionState === 'failed') p.retryLater()
    if (pc.connectionState === 'connected') { clearTimeout(p.retry); p.retry = null }
  }
  if (S.host) p.watch = setTimeout(() => { if (alive() && pc.connectionState !== 'connected') p.retryLater() }, 19000)
  else pc.ontrack = e => { if (alive() && M.ctx && e.track.kind === 'audio') receive(p, e, alive) }
  return p
}

function receive(p, e, alive) {
  try { e.receiver.jitterBufferTarget = 180 } catch {}
  clearInterval(p.stats)
  p.source?.disconnect(); p.bus?.disconnect()
  if (p.audio) { p.audio.pause(); p.audio.srcObject = null }
  const stream = new MediaStream([e.track])
  // Chrome only pulls remote audio into WebAudio while the stream is attached to a media element.
  p.audio = new Audio(); p.audio.muted = true; p.audio.srcObject = stream; p.audio.play().catch(() => {})
  p.source = M.ctx.createMediaStreamSource(stream)
  const bus = p.bus = M.ctx.createGain(); bus.gain.value = 0
  if (M.route === 'direct') openBus(bus, true)
  p.source.connect(bus); bus.connect(gain); bus.connect(M.analyser)
  let last = 0, time = performance.now(), steady = 0
  p.stats = setInterval(async () => {
    const stats = await p.pc.getStats().catch(() => null)
    if (!stats || !alive() || p.bus !== bus) return
    let packets = 0, rtt = 0
    stats.forEach(r => {
      if (r.type === 'inbound-rtp' && r.kind === 'audio') { packets += r.packetsReceived; p.lost = Math.max(0, r.packetsLost || 0); p.jitter = Math.round(1000 * (r.jitter || 0)) }
      if (r.type === 'candidate-pair' && r.nominated && r.currentRoundTripTime) rtt = Math.round(r.currentRoundTripTime * 1000)
    })
    M.stats = { lost: p.lost || 0, jitter: p.jitter || 0, rtt, packets }
    if (packets > last) {
      steady = packets - last >= 5 ? steady + 1 : 0
      time = performance.now(); last = packets
      if (M.route !== 'relay' || steady >= 4) useRoute('direct')
    } else {
      steady = 0
      if (performance.now() - time > 4500 && last) useRoute('relay')
    }
  }, 500)
}

async function offer(pid) {
  try {
    const p = link(pid, crypto.randomUUID()), track = M.output.getAudioTracks()[0]
    track.contentHint = 'music'
    p.pc.addTrack(track, M.output)
    await p.describe(await p.pc.createOffer())
  } catch (e) { console.warn('music', e.message) }
}
export async function signal(pid, { sid, desc, ice }) {
  if (!S.mode || (!S.host && !M.playing)) return
  try {
    let p = peers.get(pid)
    if (!S.host && desc?.type === 'offer') p = link(pid, sid)
    if (!p || sid !== p.sid) return
    if (desc) {
      await p.pc.setRemoteDescription(desc)
      for (const c of p.queue) await p.pc.addIceCandidate(c)
      p.queue = []
      if (!S.host) await p.describe(await p.pc.createAnswer())
    } else if (ice) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(ice)
      else p.queue.push(ice)
    }
  } catch (e) { console.warn('music', e.message); if (!S.host) useRoute('relay') }
}
export function relayFrame(data) {
  if (M.playing && S.mode && M.route === 'relay' && codec?.state === 'configured') codec.decode(new EncodedAudioChunk({ type: 'key', timestamp: stamp += 20000, data }))
}

export function cleanup() {
  M.silent = false; clearInterval(watch)
  resetLinks()
  bridge?.close(); bridge = null
  M.output?.getTracks().forEach(t => t.stop())
  M.stream?.getTracks().forEach(t => { t.onended = null; t.stop() })
  M.output = M.stream = relayBus = null
  M.playing = false
  if (codec && codec.state !== 'closed') codec.close()
  if (node) node.port.onmessage = null
  M.ctx?.close()
  M.ctx = M.analyser = gain = codec = node = source = null
  next = stamp = 0
  changed()
}
export function stop() {
  cleanup()
  if (S.host) { S.mode = ''; S.started = 0; S.track = null }
  send(S.host ? { mode: '' } : { playing: false })
  emit('state')
}
function fail(e) {
  stop()
  if (e.name === 'NotAllowedError') return toast('Вы не выбрали вкладку. Эфир не начат.', { icon: 'music' })
  toast(e.message || 'Не удалось открыть звук. Попробуйте Chrome, Edge или Opera.', { icon: 'volumeOff', tone: 'bad', ms: 8000 })
}

export function setVolume(v) {
  if (gain) gain.gain.setTargetAtTime(v / 100, M.ctx.currentTime, .015)
}
on('pref', k => {
  if (k === 'volume') setVolume(prefs.volume)
  if (k === 'out') applyOutput(M.ctx)
})
export function applyOutput(ctx) {
  if (!ctx?.setSinkId) return
  ctx.setSinkId(prefs.out).catch(() => { if (prefs.out) toast('Устройство вывода недоступно. Звук идёт на системное.', { icon: 'head', tone: 'bad' }) })
}

function testTone(ctx) {
  const buffer = ctx.createBuffer(2, 48000 * 12, 48000)
  for (let c = 0; c < 2; c++) {
    const a = buffer.getChannelData(c)
    for (let i = 0; i < a.length; i++) {
      const t = i / 48000, k = Math.floor(t / .375), u = t - k * .375, root = [50, 46, 53, 48][Math.floor(k / 8)]
      const f = n => 440 * 2 ** ((root + n - 69) / 12) * 6.283185, n = [12, 19, 22, 26, 31, 26, 22, 19][k % 8]
      const env = Math.min(1, u * 160, (.375 - u) * 120)
      a[i] = env * (.22 * Math.sin(f(n + c * .04) * u) * Math.exp(-6 * u) + .17 * Math.sin(f(-12) * u) + .06 * Math.sin(f(n + 12) * u) * Math.exp(-12 * u) + (k % 2 ? 0 : .26 * Math.sin(330 * u - 7 * Math.exp(-40 * u)) * Math.exp(-16 * u)))
    }
  }
  const s = ctx.createBufferSource()
  s.buffer = buffer; s.loop = true; s.start()
  return s
}

async function companionSource(ctx) {
  const input = ctx.createGain()
  let current, element
  const link = bridge = openBridge({
    // Heard only inside this browser, so it can afford a bitrate that adds no audible loss before the real encoding.
    tune: desc => musicSDP(desc, 320000),
    onstream: stream => {
      current?.disconnect()
      element ||= new Audio(); element.muted = true; element.srcObject = stream; element.play().catch(() => {})
      current = ctx.createMediaStreamSource(stream); current.connect(input)
    },
    onend: () => { if (bridge === link) { stop(); toast('Вкладка Яндекс Музыки закрыта. Эфир завершён.', { icon: 'music' }) } }
  })
  await link.start()
  return input
}

async function broadcast(test, ctx) {
  if (!test && !tabCapture()) {
    if (!companionAudio()) throw Error(navigator.mediaDevices?.getDisplayMedia ? 'В этом браузере звук передаёт расширение Volna. Установите его и обновите вкладку.' : 'Вести эфир можно с компьютера: в Chrome, Edge, Opera, Zen или Firefox.')
    const input = await companionSource(ctx)
    if (!S.host || M.ctx !== ctx) { if (M.ctx === ctx) stop(); return false }
    source = input
  } else if (!test) {
    const music = { autoGainControl: false, echoCancellation: false, noiseSuppression: false, channelCount: 2 }
    const selected = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: { ...music, suppressLocalAudioPlayback: false }, selfBrowserSurface: 'exclude', systemAudio: 'exclude', surfaceSwitching: 'exclude' })
    if (!S.host || M.ctx !== ctx) { selected.getTracks().forEach(t => t.stop()); return false }
    M.stream = selected
    const [video] = selected.getVideoTracks(), [audio] = selected.getAudioTracks()
    if (video?.getSettings().displaySurface !== 'browser' || !audio) throw Error('Нужна вкладка со звуком: выберите вкладку и включите «Поделиться звуком».')
    video.enabled = false
    video.onended = audio.onended = () => { if (M.stream === selected) stop() }
    audio.contentHint = 'music'
    await audio.applyConstraints(music).catch(() => {})
    source = ctx.createMediaStreamSource(new MediaStream([audio]))
  } else { source = testTone(ctx); source.connect(gain) }
  const destination = ctx.createMediaStreamDestination()
  source.connect(destination); source.connect(M.analyser)
  M.output = destination.stream
  if (window.AudioEncoder) {
    await ctx.audioWorklet.addModule('/audio.js')
    if (M.ctx !== ctx) return false
    codec = new AudioEncoder({ error: fail, output: chunk => { const bytes = new Uint8Array(chunk.byteLength); chunk.copyTo(bytes); sendBinary(bytes) } })
    codec.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2, bitrate: 64000 })
    node = new AudioWorkletNode(ctx, 'capture', { numberOfOutputs: 0, channelCount: 2, channelCountMode: 'explicit' })
    node.port.onmessage = ({ data }) => {
      if (!relayNeeded || codec?.state !== 'configured' || codec.encodeQueueSize > 8) return
      const frame = new AudioData({ format: 'f32', sampleRate: 48000, numberOfFrames: 960, numberOfChannels: 2, timestamp: stamp, data })
      stamp += 20000; codec.encode(frame); frame.close()
    }
    source.connect(node)
  }
  send({ mode: test ? 'demo' : 'tab' })
  return true
}

export async function begin(test = false) {
  if (M.busy) return
  if (active()) return stop()
  if (!live()) return toast('Нет соединения с комнатой.', { icon: 'offline', tone: 'bad' })
  M.busy = true; changed()
  try {
    if (!window.RTCPeerConnection) throw Error('Откройте комнату в свежем Chrome, Edge или Opera.')
    const ctx = M.ctx = new AudioContext({ sampleRate: 48000 }), ready = ctx.resume()
    gain = ctx.createGain(); gain.gain.value = prefs.volume / 100; gain.connect(ctx.destination)
    M.analyser = ctx.createAnalyser(); M.analyser.fftSize = 512; M.analyser.smoothingTimeConstant = .78
    if (prefs.out) applyOutput(ctx)
    if (S.host) {
      if (await broadcast(test, ctx)) watchSilence()
    } else {
      await ready
      relayBus = ctx.createGain(); relayBus.gain.value = 0; relayBus.connect(gain); relayBus.connect(M.analyser)
      if (window.AudioDecoder) {
        codec = new AudioDecoder({ error: fail, output: frame => {
          if (M.ctx !== ctx) return frame.close()
          const b = ctx.createBuffer(frame.numberOfChannels, frame.numberOfFrames, frame.sampleRate)
          for (let j = 0; j < b.numberOfChannels; j++) frame.copyTo(b.getChannelData(j), { planeIndex: j, format: 'f32-planar' })
          frame.close()
          if (next > ctx.currentTime + .65) return
          if (next < ctx.currentTime + .005) next = ctx.currentTime + .22
          const s = ctx.createBufferSource(); s.buffer = b; s.connect(relayBus); s.start(next); next += b.duration
        } })
        codec.configure({ codec: 'opus', sampleRate: 48000, numberOfChannels: 2 })
      }
      M.playing = true; send({ playing: true })
      if (S.mode) waitForAudio()
      watchSilence()
    }
  } catch (e) { fail(e) } finally { M.busy = false; changed() }
}

function watchSilence() {
  clearInterval(watch)
  const freq = new Uint8Array(M.analyser.frequencyBinCount)
  let quiet = 0
  watch = setInterval(() => {
    if (!M.analyser || !S.mode) { quiet = 0; if (M.silent) { M.silent = false; changed() } return }
    M.analyser.getByteFrequencyData(freq)
    let peak = 0
    for (const v of freq) if (v > peak) peak = v
    quiet = peak > 6 ? 0 : quiet + 1
    const silent = quiet >= 8
    if (silent !== M.silent) { M.silent = silent; changed() }
  }, 750)
}
export function resumeContext() { if (M.ctx?.state === 'suspended') M.ctx.resume().catch(() => {}) }

export function helloFields() {
  return { mode: S.host ? S.mode : '', currentSession: M.session, playing: M.playing, route: M.route, broadcast: !!(S.host && S.mode && M.output) }
}
