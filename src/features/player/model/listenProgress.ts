export type Sample = {
  identity: string
  playing: boolean
  position: number
  now: number
  duration: number
  threshold: string
}

export function createListenProgress() {
  let previous: Sample | undefined
  let seconds = 0
  let submitted = false
  let timestamp = 0
  return (sample: Sample) => {
    const last = previous
    if (last?.identity === sample.identity && last.playing && sample.playing && last.position === sample.position) return
    previous = sample
    if (!last || last.identity !== sample.identity) {
      seconds = 0
      submitted = false
      timestamp = 0
    }
    if (!sample.playing || submitted || !sample.identity) return
    if (!timestamp) timestamp = Math.floor(sample.now / 1000)
    if (!last?.playing || last.identity !== sample.identity) return
    const elapsed = (sample.now - last.now) / 1000
    const delta = sample.position - last.position
    // Credit continuous listening only. Scrubbing and clock jumps cannot earn time.
    if (elapsed <= 0 || delta <= 0 || delta > elapsed * 4 + 1) return
    seconds += Math.min(delta, elapsed)
    const half = sample.duration / 2
    const required = sample.threshold === '播放一半' ? half
      : sample.threshold === '播放 4 分钟' ? 240 : Math.min(half, 240)
    if (sample.duration <= 30 || seconds < required) return
    submitted = true
    return timestamp
  }
}
