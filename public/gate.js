// Voice activity gate and level meter. Runs on the audio thread, so background-tab timer throttling cannot clip speech.
class Gate extends AudioWorkletProcessor {
  constructor() {
    super()
    this.threshold = -100; this.hold = 0; this.gain = 1; this.sum = 0; this.n = 0; this.peak = 0
    this.port.onmessage = ({ data }) => {
      if (data === 'close') this.closed = true
      else this.threshold = data
    }
  }
  process([input], [output]) {
    if (this.closed) return false
    const a = input[0], b = output[0]
    if (!a) return true
    let sum = 0
    for (let i = 0; i < a.length; i++) sum += a[i] * a[i]
    const db = 10 * Math.log10(sum / a.length + 1e-10)
    if (db >= this.threshold) this.hold = sampleRate * .28
    else if (this.hold > 0) this.hold -= a.length
    const target = this.threshold <= -100 || this.hold > 0 ? 1 : 0
    const k = target ? .02 : .0015
    for (let i = 0; i < a.length; i++) { this.gain += (target - this.gain) * k; b[i] = a[i] * this.gain }
    this.sum += sum; this.n += a.length
    if (this.n >= 2400) {
      this.port.postMessage([10 * Math.log10(this.sum / this.n + 1e-10), target])
      this.sum = 0; this.n = 0
    }
    return true
  }
}
registerProcessor('gate', Gate)
