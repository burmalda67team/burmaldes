import { h, S, on, prefs, calm } from './core.js'
import { M } from './music.js'

const WAVES = Array.from({ length: 7 }, (_, i) => `<path d="M-10 ${22 + i * 13}q15 -13 30 0t30 0t30 0t30 0"/>`).join('')
const LABEL = `<svg viewBox="0 0 100 100" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="4.6" opacity=".9">${WAVES}</g></svg>`

// Gradient ids are per instance: a gradient defined inside a hidden section does not render elsewhere.
let arms = 0
const drawArm = () => { const n = 'a' + ++arms; return ARM.replace(/id="(\w+)"/g, `id="$1-${n}"`).replace(/url\(#(\w+)\)/g, `url(#$1-${n})`) }
const ARM = `<svg viewBox="-60 -90 120 470" aria-hidden="true"><defs>
<linearGradient id="tube"><stop stop-color="#57534f"/><stop offset=".22" stop-color="#d9d5cf"/><stop offset=".42" stop-color="#fffdf9"/><stop offset=".64" stop-color="#a7a29b"/><stop offset="1" stop-color="#3b3835"/></linearGradient>
<linearGradient id="steel" x2="1" y2="1"><stop stop-color="#f7f4ef"/><stop offset=".35" stop-color="#8d8882"/><stop offset=".55" stop-color="#4b4845"/><stop offset=".8" stop-color="#cfcac3"/><stop offset="1" stop-color="#75706a"/></linearGradient>
<linearGradient id="dark"><stop stop-color="#0d0d0e"/><stop offset=".3" stop-color="#4a4848"/><stop offset=".5" stop-color="#2b2a2b"/><stop offset="1" stop-color="#0c0c0d"/></linearGradient></defs>
<rect x="-17" y="-78" width="34" height="44" rx="5" fill="url(#dark)"/><path d="M-17 -68h34M-17 -62h34M-17 -56h34" stroke="#000" stroke-opacity=".5"/><rect x="-14" y="-36" width="28" height="7" rx="2" fill="url(#tube)"/>
<rect x="-5" y="-34" width="10" height="40" fill="url(#tube)"/>
<path d="M0 10V262q0 12 -5 20l-10 17" fill="none" stroke="#1b1a19" stroke-width="10.5" stroke-linecap="round"/>
<path d="M0 10V262q0 12 -5 20l-10 17" fill="none" stroke="#bdb8b1" stroke-width="8.5" stroke-linecap="round"/>
<path d="M-1.4 10V262q0 11 -5 19l-9 16" fill="none" stroke="#fffdf8" stroke-width="2.2" stroke-linecap="round"/>
<g transform="translate(-14 297) rotate(27)"><rect x="-7" y="-4" width="14" height="11" rx="2" fill="url(#tube)"/><path d="M-11 7h22l-2 42q0 4 -4 4h-10q-4 0 -4 -4z" fill="#1a1a1b"/><path d="M-11 7h22l-.4 8h-21.2z" fill="#3a393a"/><circle cx="-4" cy="21" r="2" fill="#aaa59e"/><circle cx="4" cy="21" r="2" fill="#aaa59e"/><rect x="-7" y="30" width="14" height="19" rx="1.5" class="cart"/><path d="M10 14q11 2 13 13" stroke="#9b968f" stroke-width="2.4" fill="none" stroke-linecap="round"/></g>
<circle r="24" fill="#111112"/><circle r="22" fill="url(#steel)"/><circle r="15" fill="#1c1c1d"/><circle r="9" fill="url(#steel)"/><circle r="3.4" fill="#1a1a1b"/></svg>`

// Contour lines of a swell: each line repeats the previous one with a slightly different height.
const COVER = `<svg viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round">${Array.from({ length: 23 }, (_, i) => {
  const y = 54 + i * 5.7, k = i / 22, pts = []
  for (let j = 0; j <= 44; j++) {
    const x = j / 44, env = Math.exp(-(((x - .5 - Math.sin(k * 5) * .09) / .2) ** 2))
    const lift = env * (15 + 15 * Math.sin(k * 7 + 1) ** 2) * (.62 + .38 * Math.sin(x * 21 + i * 1.3)) + Math.sin(x * 9 + i * .55) * 1.1
    pts.push((18 + x * 164).toFixed(1) + ' ' + (y - lift).toFixed(1))
  }
  return `<path opacity="${(.38 + .62 * Math.sin(k * Math.PI)).toFixed(2)}" d="M${pts.join('L')}"/>`
}).join('')}</g></svg><b>volna</b>`

function label() { return h('div', { class: 'disc-label', html: LABEL }) }
function setArt(el, url) {
  if (el.dataset.art === (url || '')) return
  el.dataset.art = url || ''
  el.querySelector('img')?.remove()
  if (!url) return
  const img = h('img', { alt: '', decoding: 'async', referrerPolicy: 'no-referrer', src: url })
  img.onerror = () => img.remove()
  el.append(img)
}

// Turns the record from a timer: a compositor animation would redraw the record, and the blurred
// panel under it, on every refresh of a 144 or 200 Hz display for no visible gain.
const TURN = 1800
function spinner(el, fps = 60) {
  const anim = el.animate([{ transform: 'rotate(0)' }, { transform: 'rotate(360deg)' }], { duration: TURN, iterations: Infinity })
  anim.pause()
  let rate = 0, goal = 0, timer = 0, frame = 0, last = 0, at = 0, shown = true
  const step = t => {
    frame = 0
    const dt = Math.max(0, Math.min(100, t - last)); last = t
    rate += (goal - rate) * (1 - Math.exp(-dt / (goal ? 420 : 620)))
    if (Math.abs(goal - rate) < .012) rate = goal
    at = (at + dt * rate) % TURN; anim.currentTime = at
    if (!rate && !goal) { clearInterval(timer); timer = 0 }
  }
  const go = () => {
    clearInterval(timer); cancelAnimationFrame(frame); timer = frame = 0
    if (!shown || document.hidden || calm()) { rate = calm() ? 0 : goal; return }
    if (!rate && !goal) return
    last = performance.now()
    // The timer sets the pace, the frame callback keeps each step aligned with the display.
    timer = setInterval(() => { frame ||= requestAnimationFrame(step) }, 1000 / fps - 1)
  }
  new IntersectionObserver(([e]) => { shown = e.isIntersecting; go() }).observe(el)
  document.addEventListener('visibilitychange', go)
  on('pref', k => { if (k === 'motion') go() })
  return on => { const g = on ? 1 : 0; if (g === goal) return; goal = g; go() }
}

export function createDeck(power) {
  const lab = label(), disc = h('div', { class: 'disc' }, lab), arm = h('div', { class: 'arm', html: drawArm() })
  const el = h('div', { class: 'deck' }, h('div', { class: 'platter' }), disc, h('div', { class: 'shine' }), h('div', { class: 'spindle' }), h('div', { class: 'arm-base' }), arm, power)
  const spin = spinner(disc)
  return { el, set(on, art) { el.classList.toggle('playing', on); spin(on); setArt(lab, art) } }
}
export function createSleeve() {
  const lab = label(), disc = h('div', { class: 'disc' }, lab), cover = h('div', { class: 'cover', html: COVER })
  const el = h('div', { class: 'sleeve' }, h('div', { class: 'peek' }, disc, h('div', { class: 'shine' })), cover)
  const spin = spinner(disc)
  return { el, set(on, art) { el.classList.toggle('playing', on); spin(on); setArt(lab, art); setArt(cover, art) } }
}
export function createMini() {
  const lab = label(), disc = h('div', { class: 'disc' }, lab), el = h('div', { class: 'mini-disc' }, disc, h('div', { class: 'shine' })), spin = spinner(disc, 30)
  return { el, set(on, art) { spin(on); setArt(lab, art) } }
}

// ---------- visualizer ----------
const clients = new Set()
let frame = 0, last = 0, colour = ''
const freq = new Uint8Array(256), wave = new Uint8Array(512), smooth = new Float32Array(64)
export let level = 0
const live = () => !!(M.analyser && !M.silent && (M.broadcasting || (M.playing && M.listenTo)))
function tick(t) {
  frame = 0
  if (t - last >= 15) {
    const dt = Math.min(60, t - last)
    last = t
    const on = live()
    let peak = 0
    if (on) { M.analyser.getByteFrequencyData(freq); M.analyser.getByteTimeDomainData(wave) }
    for (let i = 0; i < 64; i++) {
      const a = Math.floor(1.5 + 150 * (i / 64) ** 1.9), b = Math.max(a + 1, Math.floor(1.5 + 150 * ((i + 1) / 64) ** 1.9))
      let v = 0
      if (on) for (let j = a; j < b; j++) v = Math.max(v, freq[j])
      const goal = v / 255 * (.72 + i / 64 * .5)
      smooth[i] += (goal - smooth[i]) * (1 - Math.exp(-dt / (goal > smooth[i] ? 45 : 170)))
      peak = Math.max(peak, smooth[i])
    }
    level += (peak - level) * .16
    for (const c of clients) if (c.shown) c.draw(t)
    if (!on && peak < .004 && level < .004) return
  }
  schedule()
}
function schedule() { if (!frame && !document.hidden && !calm() && [...clients].some(c => c.shown)) frame = requestAnimationFrame(tick) }
const wake = () => { if (live()) schedule() }
on('music state view', wake)
document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(frame); frame = 0 } else wake() })
const readColour = () => { colour = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#e8966c' }
on('pref', k => { if (['accent', 'theme'].includes(k)) requestAnimationFrame(() => { readColour(); for (const c of clients) if (c.shown) c.draw(0) }) })

export function createViz(aura) {
  const cv = h('canvas', { class: 'viz', 'aria-hidden': 'true' }), g = cv.getContext('2d')
  let w = 0, hh = 0, dpr = 1, lastAura = -1
  const c = {
    shown: false,
    draw(t) {
      if (!w) return
      if (!colour) readColour()
      g.clearRect(0, 0, w * dpr, hh * dpr); g.save(); g.scale(dpr, dpr)
      if (prefs.viz === 'bars') {
        const n = Math.min(64, Math.floor(w / 9)), gap = w / n, mid = hh / 2
        g.fillStyle = colour
        g.beginPath()
        for (let i = 0; i < n; i++) {
          const v = smooth[Math.floor(Math.abs(i - n / 2) / (n / 2) * 52)], len = Math.max(3, v * hh * .92)
          g.roundRect(i * gap + gap / 2 - 1.75, mid - len / 2, 3.5, len, 1.75)
        }
        g.fill()
      } else {
        const mid = hh / 2, bands = [[0, 14, 1.3, .0011, 1, 2.4], [12, 34, 2.4, -.0016, .5, 1.6], [30, 60, 3.9, .0021, .28, 1.2]]
        g.lineCap = 'round'; g.strokeStyle = colour
        for (const [from, to, cycles, speed, alpha, width] of bands) {
          let e = 0
          for (let i = from; i < to; i++) e += smooth[i]
          e = e / (to - from) * hh * .62
          g.globalAlpha = alpha; g.lineWidth = width; g.beginPath()
          const pts = 40
          let px = 0, py = mid
          for (let i = 0; i <= pts; i++) {
            const k = i / pts, env = Math.sin(k * Math.PI) ** 1.4
            const y = mid + env * e * (Math.sin(k * 6.283 * cycles + t * speed * 2) * .7 + Math.sin(k * 6.283 * cycles * 1.7 - t * speed) * .3), x = k * w
            if (!i) g.moveTo(x, y)
            else g.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2)
            px = x; py = y
          }
          g.lineTo(px, py); g.stroke()
        }
      }
      g.restore()
      const q = Math.round(level * 50) / 50
      if (aura && q !== lastAura) { lastAura = q; aura.style.opacity = (.42 + q * .58).toFixed(2) }
    }
  }
  new ResizeObserver(([e]) => {
    dpr = Math.min(2, devicePixelRatio || 1); w = e.contentRect.width; hh = e.contentRect.height
    cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); c.draw(performance.now())
  }).observe(cv)
  new IntersectionObserver(([e]) => { c.shown = e.isIntersecting; if (c.shown) { c.draw(performance.now()); wake() } }).observe(cv)
  clients.add(c)
  return cv
}
