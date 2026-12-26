// Links Volna tabs with Yandex Music tabs. Zen reports no tab id for some tabs, so everything goes through ports.
// The browser may unload this script at any time: pages then reconnect and repeat their state, so nothing is stored here.
const rooms = new Set(), players = new Map()
const newest = list => list.sort((a, b) => b[1].at - a[1].at)[0]
const current = () => newest([...players].filter(([, s]) => s.track))?.[1]
const now = () => ({ track: current()?.track || null, control: current()?.control || null })
const publish = () => { for (const p of rooms) p.postMessage(now()) }
const PRESS = ['prev', 'toggle', 'next']
const toRooms = m => { for (const p of rooms) p.postMessage({ bridge: m }) }

function start(m, room, retry = true) {
  const player = newest([...players])?.[0]
  if (player) player.postMessage(m)
  // Right after a wake-up the music tab may still be reconnecting.
  else if (retry) setTimeout(() => start(m, room, false), 700)
  else if (rooms.has(room)) room.postMessage({ bridge: { id: m.id, op: 'error', reason: 'notab' } })
}

chrome.runtime.onConnect.addListener(port => {
  if (port.name === 'room') {
    rooms.add(port); port.postMessage(now())
    port.onDisconnect.addListener(() => rooms.delete(port))
    port.onMessage.addListener(m => { if (m.op === 'start') start(m, port); else if (PRESS.includes(m.op)) newest([...players])?.[0]?.postMessage({ op: m.op }); else for (const p of players.keys()) p.postMessage(m) })
  }
  if (port.name === 'player') {
    const state = { track: null, control: null, at: 0 }
    players.set(port, state)
    port.onDisconnect.addListener(() => { players.delete(port); if (state.track) publish() })
    port.onMessage.addListener(m => {
      if (m.at) state.at = m.at
      if ('track' in m) { state.track = m.track; state.control = m.control }
      if ('track' in m || m.at) publish()
      if (m.tap) toRooms(m.tap)
    })
  }
})
