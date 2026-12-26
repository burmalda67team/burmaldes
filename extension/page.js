// Runs in the page world: neither Media Session metadata nor the detached <audio> player is visible to isolated content scripts.
(() => {
  // ---------- what is playing ----------
  const largest = art => [...art || []].sort((a, b) => parseInt(b.sizes) - parseInt(a.sizes))[0]?.src || ''
  // The site registers these for the keyboard's media keys, so calling them is the same as pressing a key.
  const handlers = {}, setHandler = window.MediaSession?.prototype.setActionHandler
  if (setHandler) MediaSession.prototype.setActionHandler = function (action, fn) { handlers[action] = fn; return setHandler.apply(this, arguments) }
  let players = [], last = ''
  const paused = () => !players.some(r => { const el = r.deref(); return el && !el.paused && !el.ended })
  function report() {
    const m = navigator.mediaSession?.metadata
    const track = m?.title ? { title: m.title, artist: m.artist || '', art: largest(m.artwork) } : null
    const ops = [handlers.previoustrack && 'prev', handlers.play && handlers.pause && 'toggle', handlers.nexttrack && 'next'].filter(Boolean)
    const now = { track, control: { ops, paused: paused() } }, key = JSON.stringify(now)
    if (key === last || (!track && !last)) return
    last = key
    postMessage({ source: 'volna-now-playing', ...now }, location.origin)
  }
  setInterval(report, 1000)
  function press(op) {
    const action = { prev: 'previoustrack', next: 'nexttrack', toggle: paused() ? 'play' : 'pause' }[op]
    handlers[action]?.({ action })
    setTimeout(report, 250)
  }

  // ---------- sound for browsers without tab capture ----------
  const late = document.readyState !== 'loading'
  const P = HTMLMediaElement.prototype, play = P.play, streams = new WeakMap()
  let capture = null
  const say = m => postMessage({ source: 'volna-tap', ...m }, location.origin)

  function known(el) {
    players = players.filter(r => r.deref())
    if (!players.some(r => r.deref() === el)) players.push(new WeakRef(el))
    say({ op: 'play' })
    if (capture) tap(el)
  }
  P.play = function () { known(this); return play.apply(this, arguments) }
  addEventListener('play', e => { if (e.target instanceof HTMLMediaElement) known(e.target) }, true)

  function tap(el) {
    const c = capture
    c.ctx.resume().catch(() => {})
    if (c.taps.has(el)) return
    let stream = streams.get(el), input
    if (!stream) streams.set(el, stream = el.captureStream())
    // Every new track file gives the captured stream a new audio track.
    const wire = () => {
      const track = stream.getAudioTracks().filter(t => t.readyState === 'live').pop()
      if (!track || input?.track === track) return
      input?.node.disconnect()
      const node = c.ctx.createMediaStreamSource(new MediaStream([track]))
      node.connect(c.out); input = { track, node }
    }
    stream.addEventListener('addtrack', wire)
    c.taps.set(el, () => { stream.removeEventListener('addtrack', wire); input?.node.disconnect() })
    wire()
  }
  function release() {
    if (!capture) return
    const c = capture
    capture = null
    clearTimeout(c.timer)
    for (const off of c.taps.values()) off()
    c.pc.onconnectionstatechange = null; c.pc.close(); c.ctx.close().catch(() => {})
  }
  async function start(id) {
    release()
    if (!P.captureStream) return say({ id, op: 'error', reason: 'old' })
    if (late && !players.length) return say({ id, op: 'error', reason: 'reload' })
    const ctx = new AudioContext({ sampleRate: 48000 }), out = ctx.createMediaStreamDestination(), pc = new RTCPeerConnection()
    const c = capture = { id, ctx, out, pc, taps: new Map(), timer: 0 }
    for (const r of players) { const el = r.deref(); if (el) tap(el) }
    const [track] = out.stream.getAudioTracks()
    track.contentHint = 'music'
    pc.addTrack(track, out.stream)
    pc.onconnectionstatechange = () => {
      clearTimeout(c.timer)
      if (pc.connectionState === 'failed') release()
      if (pc.connectionState === 'disconnected') c.timer = setTimeout(() => { if (capture === c) release() }, 10000)
    }
    await pc.setLocalDescription(await pc.createOffer())
    if (pc.iceGatheringState !== 'complete') await new Promise(done => {
      setTimeout(done, 2500)
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done() })
    })
    if (capture === c) say({ id, op: 'offer', desc: { type: 'offer', sdp: pc.localDescription.sdp } })
  }
  addEventListener('message', e => {
    const m = e.data
    if (e.source !== window || m?.source !== 'volna-tap-control') return
    if (['prev', 'next', 'toggle'].includes(m.op)) return press(m.op)
    if (m.op === 'start') start(m.id).catch(() => say({ id: m.id, op: 'error', reason: 'none' }))
    if (capture?.id !== m.id) return
    if (m.op === 'answer') capture.pc.setRemoteDescription(m.desc).catch(() => {})
    if (m.op === 'stop') release()
  })
})()
