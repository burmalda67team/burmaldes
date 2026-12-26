const text = (v, n) => typeof v === 'string' ? v.slice(0, n) : ''
let port, track = null, control = null, at = 0

function connect() {
  // After the extension is updated this script is orphaned and the call throws.
  try { port = chrome.runtime.connect({ name: 'player' }) } catch { port = null; return }
  port.onMessage.addListener(m => postMessage({ source: 'volna-tap-control', ...m }, location.origin))
  port.onDisconnect.addListener(() => setTimeout(connect, 50))
  port.postMessage({ track, control, at })
}
const tell = m => { try { port?.postMessage(m) } catch {} }

addEventListener('message', e => {
  const m = e.data
  if (e.source !== window || !m) return
  if (m.source === 'volna-now-playing') {
    const t = m.track
    track = t ? { title: text(t.title, 200), artist: text(t.artist, 200), art: text(t.art, 300) } : null
    control = { ops: (m.control?.ops || []).map(op => text(op, 10)), paused: !!m.control?.paused }
    tell({ track, control })
  }
  if (m.source !== 'volna-tap') return
  if (m.op === 'play') tell({ at: at = Date.now() })
  else tell({ tap: { id: text(m.id, 40), op: text(m.op, 10), reason: text(m.reason, 10), desc: m.desc && { type: 'offer', sdp: text(m.desc.sdp, 20000) } } })
})
connect()
addEventListener('load', () => tell({ tap: { op: 'ready' } }))
addEventListener('pageshow', e => { if (e.persisted && !port) connect() })
