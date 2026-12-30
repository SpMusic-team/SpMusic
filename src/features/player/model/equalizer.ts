export const frequencies = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]
/** Keep the existing levels when changing the graphic layout. */
export function resizeBands(bands:Band[],count:number) {
  if(count===bands.length) return bands
  return Array.from({length:count},(_,i)=>{
    const hz=count===10 ? frequencies[i] : Math.round(20*800**(i/(count-1)))
    const pos=i*(bands.length-1)/(count-1)
    const low=bands[Math.floor(pos)].gain
    const high=bands[Math.ceil(pos)].gain
    return newBand(hz,Number((low+(high-low)*(pos%1)).toFixed(1)))
  })
}
export const filters = ['低通', '高通', '带通', '峰值带宽', '低架', '高架', '带通（APO）']
export const channels = ['L+R', 'L', 'R']
export const colors = ['#203fa2','#095864','#724081','#8e395e','#824923','#345837']
export function newBand(hz: number, gain = 0) {
  return { hz, gain, q: 1.5, channel: 0, filter: 2, color: 0, locked: false }
}
export type Band = ReturnType<typeof newBand>
export type Curve = { graphic: boolean; bands: Band[]; gain: number; bass: number; treble: number }
export type Preset = Curve & { name: string; assigned?: string }
function preset(name: string, gains?: number[]): Preset {
  return { name, graphic: !!gains, gain: 0, bass: 0, treble: 0,
    bands: gains ? frequencies.map((hz, i) => newBand(hz, gains[i])) : [] }
}
export const presets = [
  preset('参数均衡器'), preset('图形均衡器', Array(10).fill(0)),
  preset('低音',[6,5,3,1,0,-1,-1,0,0,0]), preset('中音',[-3,-2,0,2,4,4,2,0,-2,-3]),
  preset('高音',[0,0,0,-1,-1,0,1,3,5,6]), preset('摇滚',[5,3,1,-2,-3,-1,2,4,5,5]),
  preset('古典',[3,2,1,0,-2,-2,0,2,3,4]), preset('流行',[0,2,4,4,2,0,-1,-1,0,1]),
  preset('电子',[5,4,1,0,-2,0,1,3,4,5]), preset('爵士',[3,2,0,2,-1,-1,0,2,3,4]),
]
export const reverbLabels = ['潮湿混响','预延时','过滤器','预延时混合','淡入淡出','大小','混合']
export const spaces: Record<string, number[]> = {
  体育馆:[.6,.5,.42,.24,.75,.92,.48], 回音:[.5,.7,.34,.75,.6,.54,.55],
  场景:[.4,.2,.45,.3,.42,.38,.35], 大礼堂:[.58,.4,.28,.33,.65,.8,.4],
  小房间:[.24,.08,.55,.18,.12,.15,.22], 录音室:[.15,.05,.35,.12,.18,.24,.15],
  礼堂:[.52,.28,.38,.25,.47,.68,.42],
}
export const toneDefaults = { balance: 0, stereo: 0, speed: 1, tempo: false, mono: false, volume: 0 }
export const storageKey = 'spmusic.equalizer.v1'
export const defaults = {
  curve: presets[0], fallback: undefined as Preset | undefined, bank: [] as Preset[], auto: true, locked: false, eq: true, tone: true, limiter: true,
  mix: toneDefaults, reverb: false, room: Array<number>(7).fill(0), rooms: {} as Record<string, number[]>,
}
function within(n: number, low: number, high: number) {
  return Number.isFinite(n) && n >= low && n <= high
}
export function validPreset(p: Preset) {
  return !!p && typeof p.name === 'string' && p.name.trim().length > 0 && p.name.length <= 80
    && (p.assigned === undefined || typeof p.assigned === 'string')
    && typeof p.graphic === 'boolean' && within(p.gain,-15,15) && within(p.bass,0,100) && within(p.treble,0,100)
    && Array.isArray(p.bands) && p.bands.length <= 32 && (!p.graphic || p.bands.length > 0)
    && p.bands.every(b => b && within(b.hz,10,24000) && within(b.gain,-15,15) && within(b.q,.1,20)
      && typeof b.locked === 'boolean' && [b.color,b.channel,b.filter].every(Number.isInteger)
      && !!colors[b.color] && !!channels[b.channel] && !!filters[b.filter])
}
export function readEqualizer(raw?: string): typeof defaults {
  try {
    const s: typeof defaults = JSON.parse(raw ?? localStorage.getItem(storageKey) ?? 'null')
    const room = (v: number[]) => Array.isArray(v) && v.length === 7 && v.every(n => within(n,0,1))
    if (s && validPreset(s.curve) && (s.fallback === undefined || validPreset(s.fallback)) && Array.isArray(s.bank) && s.bank.every(validPreset)
      && room(s.room) && Object.values(s.rooms).every(room) && within(s.mix.speed,.5,2)
      && within(s.mix.balance,-1,1) && within(s.mix.stereo,0,100) && within(s.mix.volume,0,100)
      && [s.eq,s.auto,s.locked,s.tone,s.limiter,s.mix.tempo,s.mix.mono,s.reverb].every(v => typeof v === 'boolean')) return s
  } catch { /* Invalid or missing local preview state. */ }
  return defaults
}
