import { colors, frequencies, newBand, presets, validPreset, type Band, type Preset } from '../model/equalizer'

function clamp(value: number, low: number, high: number): number {
  if (!Number.isFinite(value)) return low
  return Math.min(high, Math.max(low, value))
}

function round2(value: number): number {
  return Math.round(value * 100) / 100
}

function cleanName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim().slice(0, 80)
  return trimmed || fallback
}

// In SpMusic dsp.rs: gainDb = level * 0.15 (0..100 maps linearly to 0..15 dB).
function gainToToneLevel(gainDb: number): number {
  return round2(clamp(gainDb / 0.15, 0, 100))
}

function mapFilterType(raw: number): number {
  // Poweramp filter types: 0 low-pass, 1 high-pass, 2 band-pass, 3 peaking, 4 low-shelf, 5 high-shelf.
  // SpMusic filters: ['低通', '高通', '带通', '峰值带宽', '低架', '高架', '带通（APO）']
  switch (raw) {
    case 0: return 0
    case 1: return 1
    case 2: return 2
    case 3: return 3
    case 4: return 4
    case 5: return 5
    case 6: return 6
    default: return 3
  }
}

function mapChannel(raw: number): number {
  // Poweramp channels: 0 = L+R, 1 = L, 2 = R (or bitmask 1/2/3).
  if (raw === 1) return 1
  if (raw === 2) return 2
  return 0
}

function makeBand(hz: number, gain: number, q = 1.5, filter = 2, channel = 0, color = 0): Band {
  return {
    hz: Math.round(clamp(hz, 10, 24000)),
    gain: round2(clamp(gain, -15, 15)),
    q: round2(clamp(q, 0.1, 20)),
    channel: mapChannel(channel),
    filter: mapFilterType(filter),
    color: Number.isInteger(color) && colors[color] ? color : 0,
    locked: false,
  }
}

/** Parse Poweramp binary PaP\x01 eq_presets.data_blob. */
export function parsePowerampEqBlob(blob: Uint8Array | null, name: string, parametricHint = false): Preset | null {
  if (!blob || blob.length < 12) return null
  if (blob[0] !== 0x50 || blob[1] !== 0x61 || blob[2] !== 0x50 || blob[3] !== 0x01) return null
  const view = new DataView(blob.buffer, blob.byteOffset, blob.byteLength)
  const count = view.getUint16(4, true)
  const flags = view.getUint16(6, true)
  const preamp = round2(clamp(view.getFloat32(8, true), -15, 15))
  const parametric = parametricHint || (flags & 1) !== 0
  if (count === 0) {
    const empty: Preset = { name: cleanName(name, 'Poweramp 预设'), graphic: !parametric, gain: preamp, bass: 0, treble: 0, bands: parametric ? [] : frequencies.map(hz => newBand(hz, 0)) }
    return validPreset(empty) ? empty : null
  }
  const bodyBytes = blob.length - 12
  const stride = Math.floor(bodyBytes / count)
  if (stride < 12) return null

  let bass = 0
  let treble = 0
  const bands: Band[] = []
  for (let i = 0; i < count && bands.length < 32; i++) {
    const offset = 12 + i * stride
    if (offset + 12 > blob.length) break
    const type = view.getUint8(offset)
    const chOrFlags = view.getUint8(offset + 1)
    const gain = view.getFloat32(offset + 4, true)
    const hz = view.getUint32(offset + 8, true)
    if (i === 0 && type === 0 && hz > 0 && hz <= 500) {
      bass = gainToToneLevel(gain)
      continue
    }
    if (i === 1 && type === 1 && hz >= 1000) {
      treble = gainToToneLevel(gain)
      continue
    }
    const q = stride >= 16 ? view.getFloat32(offset + 12, true) : 1.5
    const safeQ = Number.isFinite(q) && q >= 0.1 && q <= 20 ? q : 1.5
    const color = stride >= 20 ? view.getUint8(offset + 16) % colors.length : 0
    const channel = !parametric && chOrFlags === 0x10 ? 0 : chOrFlags & 3
    if (hz >= 10 && hz <= 24000) {
      bands.push(makeBand(hz, gain, safeQ, parametric ? type : 2, channel, color))
    }
  }

  const graphic = !parametric && bands.length > 0
  const preset: Preset = {
    name: cleanName(name, 'Poweramp 预设'),
    graphic,
    gain: preamp,
    bass,
    treble,
    bands: graphic || bands.length ? bands : [],
  }
  return validPreset(preset) ? preset : null
}

/** Parse legacy Poweramp text eq_presets._data format (e.g. "preamp=0;bass=0;treble=0;0=5.85;..."). */
export function parsePowerampEqText(data: string, name: string, parametricHint = false): Preset | null {
  if (!data || !data.trim()) return null
  const pairs = new Map<string, number>()
  for (const part of data.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const k = part.slice(0, eq).trim().toLowerCase()
    const v = Number(part.slice(eq + 1).trim())
    if (Number.isFinite(v)) pairs.set(k, v)
  }
  if (!pairs.size) return null
  const preamp = round2(clamp(pairs.get('preamp') ?? 0, -15, 15))
  const bassRaw = pairs.get('bass') ?? 0
  const trebleRaw = pairs.get('treble') ?? 0
  // Legacy text bass/treble are usually 0..1 floats (0..100%) or dB values.
  const bass = bassRaw <= 1 && bassRaw >= 0 ? round2(bassRaw * 100) : gainToToneLevel(bassRaw)
  const treble = trebleRaw <= 1 && trebleRaw >= 0 ? round2(trebleRaw * 100) : gainToToneLevel(trebleRaw)
  const numericBands = [...pairs.entries()]
    .filter(([k]) => /^\d+$/.test(k))
    .sort((a, b) => Number(a[0]) - Number(b[0]))
  const bands: Band[] = []
  if (numericBands.length) {
    const maxCount = Math.min(numericBands.length, 32)
    for (let i = 0; i < maxCount; i++) {
      const hz = maxCount === frequencies.length
        ? frequencies[i]
        : Math.round(20 * 800 ** (i / Math.max(1, maxCount - 1)))
      bands.push(makeBand(hz, numericBands[i][1], 1.5, 2, 0, 0))
    }
  }
  const graphic = !parametricHint && bands.length > 0
  const preset: Preset = {
    name: cleanName(name, 'Poweramp 预设'),
    graphic,
    gain: preamp,
    bass,
    treble,
    bands: graphic ? bands : parametricHint ? bands : [],
  }
  return validPreset(preset) ? preset : null
}

/** Parse Poweramp reverb_presets._data into a 7-element [0..1] array. */
export function parsePowerampReverb(data: string): number[] | null {
  if (!data || !data.trim()) return null
  const values = new Map<number, number>()
  for (const part of data.split(';')) {
    const eq = part.indexOf('=')
    if (eq <= 0) continue
    const idx = Number(part.slice(0, eq).trim())
    const raw = part.slice(eq + 1).trim()
    if (!raw) continue
    const val = Number(raw)
    if (Number.isInteger(idx) && idx >= 1 && idx <= 7 && Number.isFinite(val)) {
      values.set(idx, clamp(val, 0, 1))
    }
  }
  if (values.size < 7) return null
  const result: number[] = []
  for (let i = 1; i <= 7; i++) {
    const v = values.get(i)
    if (v === undefined) return null
    result.push(v)
  }
  return result
}

function powerampJsonToPreset(entry: unknown): Preset | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null
  const obj = entry as Record<string, unknown>
  if (validPreset(obj as unknown as Preset)) {
    const p = obj as unknown as Preset
    return { ...p, name: cleanName(p.name, '导入预设'), assigned: undefined }
  }
  if (!Array.isArray(obj.bands)) return null
  const name = cleanName(obj.name, 'Poweramp 预设')
  const parametric = Boolean(obj.parametric)
  const preamp = typeof obj.preamp === 'number' ? round2(clamp(obj.preamp, -15, 15)) : 0
  let bass = 0
  let treble = 0
  const bands: Band[] = []
  for (let i = 0; i < obj.bands.length && bands.length < 32; i++) {
    const raw = obj.bands[i]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const b = raw as Record<string, unknown>
    const gain = typeof b.gain === 'number' ? b.gain : 0
    const hz = typeof b.frequency === 'number' ? b.frequency : typeof b.hz === 'number' ? b.hz : 0
    const type = typeof b.type === 'number' ? b.type : 3
    const bName = typeof b.name === 'string' ? b.name.toLowerCase() : ''
    if (bName === 'bass' || (i === 0 && type === 0 && hz > 0 && hz <= 500 && bName !== 'band')) {
      bass = gainToToneLevel(gain)
      continue
    }
    if (bName === 'treble' || (i === 1 && type === 1 && hz >= 1000 && bName !== 'band')) {
      treble = gainToToneLevel(gain)
      continue
    }
    if (hz < 10 || hz > 24000) continue
    const q = typeof b.q === 'number' ? b.q : 1.5
    const ch = typeof b.channels === 'number' ? b.channels : typeof b.channel === 'number' ? b.channel : 0
    const colorIdx = typeof b.color === 'number'
      ? Math.abs(Math.trunc(b.color)) % colors.length
      : 0
    const filter = parametric ? (type === 0 ? 4 : type === 1 ? 5 : type === 2 ? 0 : type === 3 ? 3 : type === 4 ? 1 : type) : 2
    bands.push(makeBand(hz, gain, q, filter, ch, colorIdx))
  }
  const graphic = !parametric && bands.length > 0
  const preset: Preset = {
    name,
    graphic,
    gain: preamp,
    bass,
    treble,
    bands: graphic || parametric ? bands : [],
  }
  return validPreset(preset) ? preset : null
}

/** Parse either a single SpMusic Preset JSON, a Poweramp EQ JSON object, or an array of Poweramp EQ presets. */
export function parsePowerampEqJson(raw: string): Preset[] {
  const parsed: unknown = JSON.parse(raw)
  const items = Array.isArray(parsed) ? parsed : [parsed]
  const results: Preset[] = []
  for (const item of items) {
    const preset = powerampJsonToPreset(item)
    if (preset) results.push(preset)
    if (results.length >= 256) break
  }
  return results
}

// Check numbered copies too, including after deletion of an earlier copy.
export function resolvePresetName<T>(raw: string, entries: Map<string, T>, matches: (item: T) => boolean) {
  const base = raw.trim().slice(0, 64) || 'Poweramp 预设'
  const prefix = base + ' ('
  for (const [name, item] of entries) {
    if (name !== base && !(name.startsWith(prefix) && /^[1-9]\d*\)$/.test(name.slice(prefix.length)))) continue
    if (matches(item)) return { name, existing: item, renamed: false }
  }
  let name = base
  for (let i = 1; entries.has(name) || Object.hasOwn(Object.prototype, name); i++) name = prefix + i + ')'
  return { name, existing: undefined, renamed: name !== base }
}

function sameCurve(a: Preset, b: Preset) {
  return a.graphic === b.graphic && a.gain === b.gain && a.bass === b.bass && a.treble === b.treble
    && a.bands.length === b.bands.length && a.bands.every((band, i) => {
      const other = b.bands[i]
      return band.hz === other.hz && band.gain === other.gain && band.q === other.q
        && band.filter === other.filter && band.channel === other.channel
        && band.color === other.color && band.locked === other.locked
    })
}

export function mergePowerampPresets(bank: Preset[], incoming: Preset[]) {
  const entries = new Map([...presets, ...bank].map(p => [p.name, p]))
  const added: Preset[] = []
  let conflicts = 0
  const resolved = incoming.map(preset => {
    const { name, existing, renamed } = resolvePresetName(preset.name, entries, p => sameCurve(preset, p))
    if (existing) return existing
    if (renamed) conflicts++
    const item = { ...preset, name, assigned: undefined }
    entries.set(name, item)
    added.push(item)
    return item
  })
  return { added, resolved, conflicts, reused: resolved.length - added.length }
}
