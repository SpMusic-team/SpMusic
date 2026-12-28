import { useEffect, useRef, useState } from 'react'
import type { TrackAnalysis, TrackInfo } from '../services/audioCommands'

import { formatCompactDuration as clockTime } from '../model/trackUtils'

const palette = [[5, 3, 17], [45, 8, 86], [121, 23, 110], [200, 56, 78], [249, 135, 19], [255, 249, 129]]
function Spectrum({ data }: { data: TrackAnalysis }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [channel, setChannel] = useState(0)
  const height = 160
  const width = data.spectra[0].length / height
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx || !width) return
    const pixels = ctx.createImageData(width, height)
    const [left, right = left] = data.spectra
    for (let x = 0; x < width; x++) for (let y = 0; y < height; y++) {
      const i = x * height + y
      const value = channel ? data.spectra[channel - 1][i] : Math.max(left[i], right[i])
      const level = value / 255 * (palette.length - 1)
      const j = Math.min(Math.floor(level), palette.length - 2)
      const offset = ((height - y - 1) * width + x) * 4
      for (let k = 0; k < 3; k++) pixels.data[offset + k] = palette[j][k] + (palette[j + 1][k] - palette[j][k]) * (level - j)
      pixels.data[offset + 3] = 255
    }
    ctx.putImageData(pixels, 0, 0)
  }, [channel, data, width])
  return <section><small>频谱图</small>
    {['全部', 'L', 'R'].slice(0, data.spectra.length + 1).map((name, i) =>
      <button key={name} aria-pressed={channel === i} onClick={() => setChannel(i)}>{name}</button>)}
    {width ? <div className="ti-plot">
      <div>{[20000, 10000, 5000, 2000, 1000, 500, 200, 100, 50].filter(f => f <= data.rate / 2).map(f =>
        <span key={f} style={{ bottom: 100 * Math.log(f / 20) / Math.log(data.rate / 40) + '%' }}>{f >= 1000 ? f / 1000 + 'k' : f}</span>)}</div>
      <canvas ref={ref} width={width} height={height} aria-label="音频频谱图" />
      <div><span>0</span><span>−60</span><span>−120</span></div>
      <div>{[0, 0.5, 1].map(t => <span key={t}>{clockTime(t * data.frames / data.rate)}</span>)}</div>
    </div> : <p>音频过短，无法绘制频谱。</p>}
  </section>
}

export function AnalysisView({ data: d, info, format }: { data: TrackAnalysis; info: TrackInfo; format: string }) {
  const db = (n: number) => n.toFixed(1) + ' dB'
  const position = (t: number) => clockTime(t) + '.' + Math.floor(t * 10) % 10
  const measured = (v: number | null, unit: string) => v == null ? '–' : v.toFixed(1) + ' ' + unit
  const timed = (v: [number, number] | null) => v && <>{measured(v[0], 'LUFS')}<br />位于 {position(v[1])}</>
  const gain = d.loudness == null ? null : -18 - d.loudness
  const range = Math.round(d.levels.reduce((sum, row) => sum + row[2], 0) / d.levels.length)
  const cell = (label: string, value: React.ReactNode) => <div key={label}><small>{label}</small>{value}</div>
  return <div className="ti-analysis">
    <section>{cell('编解码器', format.toUpperCase() + (['flac', 'alac', 'ape'].includes(format) ? ', 无损' : ''))}
      <div className="ti-three">
        {cell('采样率', d.rate / 1000 + ' kHz')}{cell('奈奎斯特频率', d.rate / 2000 + ' kHz')}{cell('频谱截止', (d.cutoff / 1000).toFixed(1) + ' kHz')}
        {cell('位深度', info.bits ? info.bits + ' bit' : '–')}{cell('解码格式', '16 位整数')}{cell('比特率', info.bitrate ? info.bitrate + ' kbps' : '–')}
        {cell('频道', d.channels === 2 ? '立体声' : d.channels + ' 声道')}
        {d.channels >= 2 && <>{cell('立体声', '相关性 ' + d.correlation.toFixed(2))}<div />
          {cell('平衡', Math.abs(d.balance) < 0.5 ? '居中' : (d.balance > 0 ? '右 ' : '左 ') + db(Math.abs(d.balance)))}
          {cell('侧/中', db(d.side))}<div /></>}
        {cell('时长', clockTime(d.frames / d.rate))}{cell('大小', (info.size / 1e6).toFixed(2) + ' MB')}{cell('采样', d.frames.toLocaleString())}
      </div>
    </section>
    <section className="ti-three">
      {cell('开头静音', d.start.toFixed(2) + ' s')}{cell('结尾静音', d.end.toFixed(2) + ' s')}<div />
      {cell('中间静音', d.gap < 0.1 ? '无' : d.gap.toFixed(2) + ' s')}
    </section>
    <Spectrum data={d} />
    <section className="ti-three">{['低音', '中音', '高音', '次声'].map((label, i) => cell(label, db(d.bands[(i + 1) % 4])))}</section>
    <section className="ti-three">
      {cell('峰值', <>{d.peak.toFixed(2)} dBFS<br />位于 {position(d.peak_time)}</>)}
      {cell('真峰值', <>{d.true_peak[0].toFixed(2)} dBTP<br />位于 {position(d.true_peak[1])}</>)}{cell('DC 偏移', d.dc.toFixed(4) + '%')}
      {cell('RMS', d.rms.toFixed(1) + ' dBFS')}{cell('动态范围', <span title="按最响的 20% 三秒片段估算">DR{range}</span>)}
    </section>
    <section>{cell('各声道', d.levels.map(([peak, rms, dr], i) =>
      <div key={i}>{d.channels === 1 ? '单声道' : i ? 'R' : 'L'} 峰值 {peak.toFixed(1)}，RMS {rms.toFixed(1)} dBFS<br />
        峰值因数 {db(peak - rms)}，DR{dr}</div>))}</section>
    <section className="ti-three">
      {cell('响度', measured(d.loudness, 'LUFS'))}{cell('范围', measured(d.range, 'LU'))}
      {cell('PLR', d.loudness == null ? '–' : db(d.true_peak[0] - d.loudness))}
      {cell('最大瞬时响度', timed(d.momentary) ?? '–')}{cell('最大短期响度', timed(d.short) ?? '–')}<div />
      {cell('建议音轨增益', gain == null ? '–' : db(gain))}{cell('标签音轨增益', info.gain == null ? '无标签' : db(info.gain))}<div />
      {cell('峰值余量', db(-1 - d.true_peak[0]))}{cell('建议增益后', gain == null ? '–' : measured(d.true_peak[0] + gain, 'dBTP'))}
      {cell('标签增益后', info.gain == null ? '无标签' : measured(d.true_peak[0] + info.gain, 'dBTP'))}
      {cell('削波', d.clipped ? d.clipped + ' 帧满幅' : '无')}
    </section>
  </div>
}
