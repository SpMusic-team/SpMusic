import type { Preset } from './spectrum'

// Audio bands control warp, travel speed and individual highlights independently.
const fragment = `#version 300 es
precision highp float;
uniform vec2 size;
uniform float t, bass, mid, treble;
uniform float bands[48];
out vec4 pixel;
const float tau = 6.2831853;

float hash(float x) { return fract(sin(x*125.187)*4375.33); }

float liquid(vec2 p) {
  vec2 q = p * (3.4 + bass);
  for (int i=1; i<=6; i++) {
    float k = float(i);
    q += (1.35 + 0.55*mid) / k * sin(k*q.yx + t*vec2(.57,-.44) + k*.64);
    q = mat2(.8,.6,-.6,.8)*q;
  }
  float z = sin(q.x+q.y+t*.48) + .52*cos(q.y*2.5-t);
  float edge = abs(z - .24*sin(t*.35));
  return .13/(.16+edge) + .58*exp(-edge*edge*46.) + .23*exp(-abs(edge-.43)*14.);
}

float rays(vec2 p) {
  p -= .23*vec2(sin(t*.55),cos(t*.32));
  float r = length(p)+.001;
  float angle = atan(p.y,p.x)/tau+.5;
  float intensity = 0.;
  for (int j=0; j<4; j++) {
    float k = float(j);
    float a = fract(angle+.05*sin(t*.51+k)+.025*r)*128.;
    float seed = floor(a)+k*128.;
    float f = fract(hash(seed)+t*(.21+hash(seed+3.)*.23));
    float distance = .036*exp(f*4.);
    float energy = bands[int(mod(seed,48.))];
    vec2 d = vec2((fract(a)-.5)*4., (r-distance)/(distance*(.09+energy*.5)));
    intensity += exp(-dot(d,d))*(.3+1.7*energy)*smoothstep(.02,.38,f);
  }
  float stream = pow(.5+.5*sin(angle*tau*5.+r*1.7-t*.74),6.);
  return intensity*(.35+stream) + stream*.22*mid + .09*bass/(.06+r);
}

float orbit(vec2 p) {
  float intensity = 0.;
  for (int i=0; i<32; i++) {
    float a = float(i)/32.*tau;
    float phase = a+t*.73;
    float z = .58*cos(phase)+.34*sin(phase*3.+t*.32);
    vec2 pos = vec2(.86*sin(phase),.45*cos(phase*2.+t*.64)) / (1.42-z*.5);
    float d = length(p-pos)*(.99-z*.55)/(.014+.056*bands[i]);
    intensity += (.25+.7*bands[i])*(exp(-d*d)+.095/(.15+d*d*.12));
  }
  return intensity;
}

void main() {
  vec2 p = (gl_FragCoord.xy-.5*size)/min(size.x,size.y)*1.65;
  float v = EFFECT(p);
  pixel = vec4(vec3(1.),clamp(v*(.6+.57*bass+.32*treble),0.,1.));
}`

export function createEffect(preset: Preset, hd: boolean) {
  const buffer = document.createElement('canvas')
  const gl = buffer.getContext('webgl2', { antialias: false, premultipliedAlpha: false })
  if (!gl) return
  const program = gl.createProgram()
  if (!program) return
  function attach(type: number, source: string) {
    if (!gl || !program) return
    const shader = gl.createShader(type)
    if (!shader) return
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  attach(gl.VERTEX_SHADER, `#version 300 es
    void main() {
      vec2 p = vec2(gl_VertexID==1?3.:-1., gl_VertexID==2?3.:-1.);
      gl_Position = vec4(p,0.,1.);
    }`)
  attach(gl.FRAGMENT_SHADER, fragment.replace('EFFECT', preset.name))
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error('可视化着色器编译失败', gl.getProgramInfoLog(program))
    gl.deleteProgram(program)
    return
  }
  gl.useProgram(program)
  const location = (name: string) => gl.getUniformLocation(program, name)
  const time = location('t'), size = location('size'), bands = location('bands')
  const bass = location('bass'), mid = location('mid'), treble = location('treble')
  let clock = 0
  return {
    dispose() {
      gl.deleteProgram(program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    },
    draw(ctx: CanvasRenderingContext2D, levels: Float32Array, dt: number, color: string, highlight: string) {
      const { width, height } = ctx.canvas
      const scale = Math.min(1, (hd ? 2048 : 1024) / Math.max(width, height))
      const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
      if (buffer.width !== w || buffer.height !== h) {
        buffer.width = w
        buffer.height = h
        gl.viewport(0, 0, w, h)
      }
      let low = 0, middle = 0, high = 0
      for (let i = 0; i < 16; i++) {
        low += levels[i] / 16
        middle += levels[i + 16] / 16
        high += levels[i + 32] / 16
      }
      clock += dt * (.00048 + low * .0015)
      gl.uniform1f(time, clock)
      gl.uniform2f(size, w, h)
      gl.uniform1f(bass, low)
      gl.uniform1f(mid, middle)
      gl.uniform1f(treble, high)
      gl.uniform1fv(bands, levels)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      ctx.clearRect(0, 0, width, height)
      ctx.drawImage(buffer, 0, 0, width, height)
      ctx.globalCompositeOperation = 'source-in'
      const gradient = ctx.createLinearGradient(0, 0, width, height)
      gradient.addColorStop(0, color)
      gradient.addColorStop(.5 + .24 * Math.sin(clock), highlight)
      gradient.addColorStop(1, color)
      ctx.fillStyle = gradient
      ctx.fillRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'source-over'
    },
  }
}
