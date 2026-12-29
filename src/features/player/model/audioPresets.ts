import { newBand, presets, resizeBands, validPreset, type Preset } from './equalizer'
import type { PreviewValues } from '../components/settingsPreferences'

export function layout(curve:Preset, values:PreviewValues):Preset {
  if (!curve.graphic) return curve
  const prefix = '图形均衡器频段/'
  const custom = values[prefix+'自定义频段'] === true
  const count = Number(values[prefix+(custom?'自定义频段数量':'频段数量')] ?? 10)
  const low = Number(values[prefix+'起始频率'] ?? 20)
  const high = Number(values[prefix+'结束频率'] ?? 16000)
  if (!Number.isInteger(count) || count<5 || count>32 || !(low>=10 && high<=20000 && high>low)) return curve
  const bands = resizeBands(curve.bands,count)
  return {...curve,bands:custom ? bands.map((band,i)=>({...band,hz:Math.round(low*(high/low)**(i/(count-1)))})) : bands}
}
export function parsePresets(text:string,name:string):Preset[] {
  if (name.toLowerCase().endsWith('.json')) {
    const input = JSON.parse(text)
    const entries = Array.isArray(input) ? input : [input]
    if (!entries.length || entries.length>500 || !entries.every(validPreset)) throw Error('预设文件无效')
    return entries.map(p=>({...p,assigned:undefined}))
  }
  const curve:Preset = {...presets[0],name:'AutoEq · '+name.replace(/\.txt$/i,'').slice(0,70),bands:[]}
  for (const line of text.split(/\r?\n/).map(l=>l.trim())) {
    if (!line || line.startsWith('#') || /^Filter \d+: OFF/i.test(line)) continue
    const pre = /^Preamp:\s*([-+.\d]+)\s*dB$/i.exec(line)
    if (pre) { curve.gain=Number(pre[1]); continue }
    const band = /^Filter\s+\d+:\s+ON\s+(PK|LSC?|HSC?)\s+Fc\s+([.\d]+)\s+Hz\s+Gain\s+([-+.\d]+)\s+dB\s+Q\s+([.\d]+)$/i.exec(line)
    if (!band) throw Error('无法解析 AutoEq 滤波器：'+line.slice(0,60))
    const filter = ({P:2,L:4,H:5})[band[1][0].toUpperCase()]!
    curve.bands.push({...newBand(Number(band[2]),Number(band[3])),filter,q:Number(band[4])})
  }
  if (!curve.bands.length || !validPreset(curve)) throw Error('频段数量、增益或 Q 值超出均衡器范围')
  return [curve]
}
export function presetAction(action:string,payload?:Preset[]|string) {
  window.dispatchEvent(new CustomEvent('spmusic-presets',{detail:{action,payload}}))
}
