// Firefox match patterns have no ports, so other local sites on 127.0.0.1 are turned away here.
if (location.protocol === 'https:' || location.port === '8794') {
  let port, track = null, control = null
  const show = () => postMessage({ source: 'volna-companion', track, control }, location.origin)

  function connect() {
    // After the extension is updated this script is orphaned and the call throws.
    try { port = chrome.runtime.connect({ name: 'room' }) } catch { port = null; return }
    port.onMessage.addListener(m => {
      if (m.bridge) return postMessage({ source: 'volna-bridge', ...m.bridge }, location.origin)
      // A reconnect starts with an empty list of players, so an empty title only counts once it has lasted.
      clearTimeout(connect.timer)
      if (m.track) { track = m.track; control = m.control; show() } else if (track) connect.timer = setTimeout(() => { track = control = null; show() }, 1500)
    })
    port.onDisconnect.addListener(() => setTimeout(connect, 50))
  }
  addEventListener('message', e => {
    const m = e.data
    if (e.source !== window || m?.source !== 'volna-page' || !['start', 'answer', 'stop', 'prev', 'toggle', 'next'].includes(m.op)) return
    try { port?.postMessage({ id: String(m.id), op: m.op, desc: m.desc && { type: 'answer', sdp: String(m.desc.sdp) } }) } catch {}
  })
  const mark = () => { document.documentElement.dataset.companion = '2' }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', mark)
  else mark()
  // Module scripts have run by the load event, so the page is already listening.
  if (document.readyState === 'complete') connect()
  else addEventListener('load', connect)
}
