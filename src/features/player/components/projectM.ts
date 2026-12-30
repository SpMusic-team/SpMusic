import scriptUrl from '@koel-project/projectm-wasm/koel_projectm.js?url'
import wasmUrl from '@koel-project/projectm-wasm/koel_projectm.wasm?url'

type Engine = {
  HEAPU8: Uint8Array
  HEAPF32: Float32Array
  _malloc: (bytes:number) => number
  _free: (pointer:number) => void
  _koel_projectm_init: (selector:number,width:number,height:number) => number
  _koel_projectm_load_preset: (text:number) => void
  _koel_projectm_resize: (width:number,height:number) => void
  _koel_projectm_add_pcm: (samples:number,count:number) => void
  _koel_projectm_render: () => void
  _koel_projectm_destroy: () => void
}
type Factory = (args:{ locateFile: () => string, canvas:HTMLCanvasElement }) => Promise<Engine>
let factory: Promise<Factory> | undefined
let sequence = 0

function load() {
  factory ??= new Promise<Factory>((resolve,reject) => {
    const script = document.createElement('script')
    script.src = scriptUrl
    script.onload = () => resolve((window as Window & {KoelProjectM?:Factory}).KoelProjectM!)
    script.onerror = () => { factory = undefined; reject(new Error('无法加载 projectM')) }
    document.head.append(script)
  })
  return factory
}

export async function startProjectM(canvas:HTMLCanvasElement, milk:string, signal:AbortSignal) {
  const create = await load()
  if (signal.aborted) return
  const engine = await create({canvas, locateFile: () => wasmUrl})
  if (signal.aborted) return
  canvas.id = 'milk-canvas-' + ++sequence
  const encode = (value:string) => {
    const bytes = new TextEncoder().encode(value + '\0')
    const ptr = engine._malloc(bytes.length)
    engine.HEAPU8.set(bytes,ptr)
    return ptr
  }
  const selector = encode('#' + canvas.id)
  const result = engine._koel_projectm_init(selector,canvas.width,canvas.height)
  engine._free(selector)
  if (result !== 0) {
    engine._koel_projectm_destroy()
    throw new Error('当前设备无法初始化 projectM WebGL 2')
  }
  const samples = engine._malloc(512 * 4)
  signal.addEventListener('abort', () => {
    engine._free(samples)
    engine._koel_projectm_destroy()
  },{once:true})
  const data = encode(milk)
  try { engine._koel_projectm_load_preset(data) }
  finally { engine._free(data) }
  return {
    resize: () => engine._koel_projectm_resize(canvas.width,canvas.height),
    feed(pcm: number[]) {
      const count = Math.min(512,pcm.length)
      for (let i=0;i<count;i++) engine.HEAPF32[samples/4+i] = pcm[i]/32768
      engine._koel_projectm_add_pcm(samples,count)
    },
    paint: () => engine._koel_projectm_render(),
  }
}
