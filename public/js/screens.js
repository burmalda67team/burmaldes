import { S, emit, on, prefs, setPref, toast, chime, person, nameOf } from './core.js'
import { send } from './net.js'
import { RTC } from './music.js'
import { V, calls, hooks, members, voiceState } from './voice.js'

export const X = { capture: null, pending: false, presenter: '', layout: 'focus', hideOwn: false, step: 0 }
export const shares = new Map()
const links = new Map()
let nonce = 0, monitor, demand = () => 'off'
const changed = () => { settle(); emit('screens') }

export const canShare = () => !!navigator.mediaDevices?.getDisplayMedia
export const streamOf = uid => uid === S.id ? X.capture : shares.get(uid)
export function available() {
  const list = [...shares.keys()]
  if (X.capture && !X.hideOwn) list.push(S.id)
  return list
}

// Demonstration sound plays through one element for the selected presenter only, independent of the open tab.
const sound = new Audio()
export function volumeOf(uid) { return prefs.screenVolumes[uid] ?? 70 }
export function setVolume(uid, v) { setPref('screenVolumes', { ...prefs.screenVolumes, [uid]: v }); playSound() }
function playSound() {
  const stream = X.presenter !== S.id && shares.get(X.presenter), track = stream && stream.getAudioTracks()[0]
  if (sound.track !== track) {
    sound.track = track
    sound.srcObject = track ? new MediaStream([track]) : null
    if (track) sound.play().catch(() => {})
  }
  sound.volume = volumeOf(X.presenter) / 100; sound.muted = V.deaf
}
document.addEventListener('pointerdown', () => { if (sound.srcObject && sound.paused) sound.play().catch(() => {}) })
on('voice', () => { sound.muted = V.deaf })
on('pref', k => { if (k === 'out') sound.setSinkId?.(prefs.out).catch(() => {}) })

function settle() {
  // The chosen demonstration stays selected; a new one is only picked when there is nothing to show.
  const list = available()
  if (!list.includes(X.presenter)) X.presenter = shares.keys().next().value || list[0] || ''
  if (list.length < 2) X.layout = 'focus'
  playSound(); refreshDemand()
}
export function choose(uid) { X.presenter = uid; X.layout = 'focus'; changed() }
export function setLayout(v) { X.layout = v; changed() }
export function setHideOwn(v) { X.hideOwn = v; changed() }

// ---------- viewer demand ----------
export function setDemand(fn) { demand = fn }
export function refreshDemand() {
  for (const pid of shares.keys()) {
    const dc = calls.get(pid)?.dc, want = demand(pid)
    if (dc?.readyState !== 'open' || dc.asked === want) continue
    dc.asked = want; dc.send('view:' + want)
  }
}
hooks.data = (pid, data) => {
  if (data === 'open') { refreshDemand(); return }
  if (data === 'screen-ended') return drop('in:' + pid)
  if (typeof data === 'string' && data.startsWith('view:')) {
    const c = calls.get(pid), view = data.slice(5)
    if (!c || !['full', 'grid', 'mini', 'off'].includes(view)) return
    c.view = view; tune(links.get('out:' + pid))
  }
}
hooks.gone = pid => { drop('in:' + pid); drop('out:' + pid) }
hooks.moved = hooks.ended = () => endAll()

const BITRATE = { 480: 1e6, 720: 2.2e6, 1080: 4e6, 1440: 7e6 }
const STEPS = [[1, 1, 60], [.65, 1, 30], [.42, 1.5, 20], [.28, 2, 15], [.18, 3, 10]]
const VIEWS = { full: [1, 60], grid: [1.5, 30], mini: [3, 12], off: [4, 1] }
function tune(p) {
  if (!p?.video || !p.sending) return
  const view = calls.get(p.pid)?.view || 'full', params = p.video.getParameters(), enc = params.encodings?.[0]
  if (!enc) return
  const { height, fps } = prefs.share, [rate, scale, cap] = STEPS[p.step], [vs, vf] = VIEWS[view]
  enc.active = view !== 'off'
  enc.maxBitrate = Math.round((BITRATE[height] || 4e6) * (fps > 30 ? 1.5 : 1) * rate / vs ** 1.6)
  enc.scaleResolutionDownBy = Math.max(1, scale * vs)
  enc.maxFramerate = Math.min(fps, cap, vf)
  params.degradationPreference = prefs.share.hint === 'motion' ? 'maintain-framerate' : 'maintain-resolution'
  p.video.setParameters(params).catch(() => {})
}
// Browsers already lower the bitrate under congestion. This also lowers size and frame rate, so text stays readable.
async function watchQuality() {
  let worst = 0
  for (const p of links.values()) {
    if (!p.sending || p.pc.connectionState !== 'connected') continue
    if (performance.now() - p.since > 12000 && ['full', 'grid'].includes(calls.get(p.pid)?.view || 'full')) {
      const stats = await p.pc.getStats().catch(() => null)
      let bad = false
      stats?.forEach(r => {
        if (r.type === 'outbound-rtp' && r.kind === 'video' && ['bandwidth', 'cpu'].includes(r.qualityLimitationReason)) bad = true
        if (r.type === 'remote-inbound-rtp' && r.kind === 'video' && r.fractionLost > .08) bad = true
      })
      p.bad = bad ? p.bad + 1 : 0; p.good = bad ? 0 : p.good + 1
      if (p.bad >= 2 && p.step < 4) { p.step++; p.bad = 0; tune(p) }
      if (p.good >= 5 && p.step > 0) { p.step--; p.good = 0; tune(p) }
    }
    worst = Math.max(worst, p.step)
  }
  if (worst !== X.step) { X.step = worst; emit('screens') }
}

// ---------- capture ----------
const constraints = ({ height, fps }) => ({ height: { ideal: height, max: height }, width: { max: Math.round(height * 2.4) }, frameRate: { ideal: fps, max: fps } })
export async function start() {
  if (!V.mic || X.capture || X.pending) return
  const gen = ++nonce, o = prefs.share
  X.pending = true; changed()
  try {
    const s = await navigator.mediaDevices.getDisplayMedia({ video: constraints(o), audio: o.audio ? { suppressLocalAudioPlayback: false, echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false, systemAudio: 'exclude', selfBrowserSurface: 'exclude', surfaceSwitching: 'include' })
    if (gen !== nonce || !V.mic || !S.connected) { s.getTracks().forEach(t => t.stop()); return }
    X.capture = s; V.share = crypto.randomUUID(); X.step = 0
    const [track] = s.getVideoTracks()
    track.contentHint = o.hint
    track.onended = () => { if (X.capture === s) stop() }
    if (o.audio && !s.getAudioTracks().length) toast('Экран передаётся без звука. Чтобы передать звук, выберите вкладку браузера.', { icon: 'volumeOff' })
    clearInterval(monitor); monitor = setInterval(watchQuality, 3000)
    send(voiceState()); chime('share')
  } catch (e) { if (e.name !== 'NotAllowedError') toast('Не удалось показать экран. Попробуйте Chrome или Edge на компьютере.', { icon: 'screenOff', tone: 'bad' }) } finally { if (gen === nonce) { X.pending = false; changed() } }
}
export function stop() {
  nonce++; X.pending = false; clearInterval(monitor)
  const live = X.capture
  X.capture = null; V.share = ''; X.step = 0
  live?.getTracks().forEach(t => { t.onended = null; t.stop() })
  for (const [key, p] of links) if (p.sending) drop(key, true)
  if (live) {
    for (const p of calls.values()) if (p.dc?.readyState === 'open') p.dc.send('screen-ended')
    send(voiceState())
  }
  changed()
}
export async function applyShare() {
  if (!X.capture) return
  const [track] = X.capture.getVideoTracks()
  track.contentHint = prefs.share.hint
  await track.applyConstraints(constraints(prefs.share)).catch(() => {})
  for (const p of links.values()) tune(p)
}
function endAll() {
  if (X.capture || X.pending) stop()
  for (const key of [...links.keys()]) drop(key, true)
  shares.clear(); X.presenter = ''; X.hideOwn = false; changed()
}

// ---------- peer connections ----------
function drop(key, quiet) {
  const p = links.get(key)
  if (!p) return
  links.delete(key); clearTimeout(p.timer)
  p.pc.onicecandidate = p.pc.onconnectionstatechange = p.pc.ontrack = null
  p.pc.close()
  if (!p.sending) { shares.delete(p.pid); const dc = calls.get(p.pid)?.dc; if (dc) dc.asked = '' }
  if (!quiet) changed()
}
function peer(pid, sid, sending, token) {
  const key = (sending ? 'out:' : 'in:') + pid
  drop(key, true)
  const pc = new RTCPeerConnection(RTC), p = { pc, sid, pid, token, sending, queue: [], local: [], sent: false, step: 0, bad: 0, good: 0, since: performance.now() }
  links.set(key, p)
  const alive = () => links.get(key) === p
  p.emit = data => { if (alive()) send({ to: pid, screen: { sid, token, sending, ...data } }) }
  pc.onicecandidate = e => { if (e.candidate) p.sent ? p.emit({ ice: e.candidate }) : p.local.push(e.candidate) }
  p.describe = async d => {
    await pc.setLocalDescription(d)
    p.emit({ desc: pc.localDescription }); p.sent = true
    for (const ice of p.local) p.emit({ ice })
    p.local = []
  }
  if (!sending) {
    const stream = new MediaStream()
    pc.ontrack = e => {
      if (!alive()) return
      stream.addTrack(e.track)
      if (stream.getVideoTracks().length) {
        const fresh = !shares.has(pid)
        shares.set(pid, stream); changed()
        if (fresh && !p.announced) { p.announced = true; emit('newshare', pid) }
      }
      e.track.onended = () => { if (alive() && e.track.kind === 'video') drop(key) }
    }
  } else {
    for (const t of X.capture.getTracks()) { const s = pc.addTrack(t, X.capture); if (t.kind === 'video') p.video = s }
    p.timer = setTimeout(() => { if (alive() && S.connected && X.capture) offer(pid) }, 21000)
  }
  pc.onconnectionstatechange = () => {
    if (!alive()) return
    if (pc.connectionState === 'connected') { clearTimeout(p.timer); p.since = performance.now(); if (sending) tune(p) }
    if (['failed', 'disconnected'].includes(pc.connectionState)) {
      clearTimeout(p.timer)
      p.timer = setTimeout(() => {
        if (!alive()) return
        if (sending && S.connected && X.capture && members().some(u => u.id === pid)) offer(pid)
        else drop(key)
      }, 8000)
    }
  }
  return p
}
async function offer(pid) {
  try { const p = peer(pid, crypto.randomUUID(), true, V.share); await p.describe(await p.pc.createOffer()) } catch (e) { console.warn('screen', e.name) }
}
export async function signal(pid, { sid, token, sending, desc, ice }) {
  const member = members().find(u => u.id === pid)
  if (!V.mic || !member || !token || (sending ? member.share !== token : V.share !== token)) return
  try {
    let p = links.get((sending ? 'in:' : 'out:') + pid)
    if (desc?.type === 'offer' && sending) p = peer(pid, sid, false, token)
    if (!p || p.sid !== sid || p.token !== token) return
    if (desc) {
      await p.pc.setRemoteDescription(desc)
      for (const c of p.queue) await p.pc.addIceCandidate(c)
      p.queue = []
      if (desc.type === 'offer') await p.describe(await p.pc.createAnswer())
    } else if (ice) {
      if (p.pc.remoteDescription) await p.pc.addIceCandidate(ice)
      else p.queue.push(ice)
    }
  } catch (e) { console.warn('screen', e.name) }
}
export function sync() {
  const list = members()
  for (const [key, p] of links) {
    const u = list.find(u => u.id === p.pid)
    if (!person(p.pid) && calls.has(p.pid)) { p.wasAway = true; continue }
    const state = p.pc.connectionState
    if (!u || ['closed', 'failed'].includes(state) || (p.wasAway && state !== 'connected') || p.token !== (p.sending ? V.share : u.share)) drop(key, true)
    p.wasAway = false
  }
  if (V.mic && X.capture && list.some(u => u.id === S.id && u.share === V.share)) {
    for (const u of list) if (u.id !== S.id && !links.has('out:' + u.id)) offer(u.id)
  }
  changed()
}
export const labelOf = uid => uid === S.id ? 'Ваш экран' : nameOf(uid)
export const debug = links
