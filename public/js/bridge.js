// Firefox and Zen cannot capture a tab or its sound, so there the companion extension taps the player in the
// Yandex Music tab and hands the sound over through a peer connection that never leaves the browser.
export const tabCapture = () => !!navigator.mediaDevices?.getSupportedConstraints?.().suppressLocalAudioPlayback
export const companion = () => !!document.documentElement.dataset.companion
export const companionAudio = () => document.documentElement.dataset.companion === '2'

export const pressPlayer = op => postMessage({ source: 'volna-page', id: '', op }, location.origin)

const REASONS = {
  none: 'Расширение Volna не отвечает. Обновите эту вкладку и повторите.',
  notab: 'Вкладка Яндекс Музыки не найдена. Откройте music.yandex.ru, включите трек и повторите.',
  reload: 'Обновите вкладку Яндекс Музыки, включите трек и повторите.',
  old: 'Обновите браузер: эта версия не умеет передавать звук плеера.'
}
export const gathered = (pc, ms = 2500) => pc.iceGatheringState === 'complete' ? Promise.resolve() : new Promise(resolve => {
  const timer = setTimeout(resolve, ms)
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(timer); resolve() } })
})

export function openBridge({ tune, onstream, onend }) {
  let pc, id = '', closed = false, timer, lostAt = 0, settle
  const post = m => postMessage({ source: 'volna-page', id, ...m }, location.origin)
  const drop = () => { if (pc) { pc.ontrack = pc.onconnectionstatechange = null; pc.close(); pc = null } }

  function connect() {
    drop(); id = crypto.randomUUID()
    return new Promise((resolve, reject) => {
      const limit = setTimeout(() => settle?.('none'), 9000)
      settle = reason => { clearTimeout(limit); settle = null; reason ? reject(Error(REASONS[reason] || REASONS.none)) : resolve() }
      post({ op: 'start' })
    })
  }
  // A page reload in the music tab breaks the link, so give the listener's host time to press play again.
  function again() {
    if (closed) return
    lostAt ||= performance.now()
    if (performance.now() - lostAt > 60000) { close(); return onend() }
    clearTimeout(timer)
    timer = setTimeout(() => connect().then(() => { lostAt = 0 }, again), 1500)
  }
  async function answer(offer) {
    const own = pc = new RTCPeerConnection()
    own.ontrack = e => { if (pc === own) onstream(new MediaStream([e.track])) }
    own.onconnectionstatechange = () => {
      if (pc !== own) return
      if (own.connectionState === 'connected') settle?.('')
      if (['failed', 'disconnected'].includes(own.connectionState)) settle ? settle('none') : again()
    }
    await own.setRemoteDescription(offer)
    await own.setLocalDescription(await own.createAnswer())
    await gathered(own)
    if (pc === own) post({ op: 'answer', desc: tune({ type: 'answer', sdp: own.localDescription.sdp }) })
  }
  function heard(e) {
    const m = e.data
    if (e.source !== window || e.origin !== location.origin || m?.source !== 'volna-bridge' || closed) return
    if (m.op === 'ready') { if (!settle && pc?.connectionState !== 'connected') again(); return }
    if (m.id !== id) return
    if (m.op === 'offer') answer(m.desc).catch(() => settle?.('none'))
    if (m.op === 'error') settle?.(m.reason)
  }
  function close() {
    if (closed) return
    post({ op: 'stop' })
    closed = true; clearTimeout(timer); settle?.('none'); drop(); removeEventListener('message', heard)
  }
  addEventListener('message', heard)
  return { start: connect, close }
}
