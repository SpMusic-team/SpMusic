import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildSvgViewBoxTransform,
  createCustomIconPackTemplate,
  parseCustomIconPackJson,
  sanitizeCustomIconData,
  sanitizeCustomSvg,
  strokeScaleForWeight,
} from './svgSanitizer.ts'

test('sanitizeCustomSvg strips scripts, event handlers, and unsafe URLs while normalizing colors', () => {
  const dirty = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" onload="alert(1)">
      <script>alert('xss')</script>
      <style>.a{fill:red}</style>
      <foreignObject><div>bad</div></foreignObject>
      <path d="M5 4l14 8-14 8V4z" fill="#ff00aa" onclick="evil()" />
      <circle cx="12" cy="12" r="4" stroke="#112233" fill="none" stroke-width="2" />
    </svg>
  `
  const clean = sanitizeCustomSvg(dirty)
  assert.ok(clean)
  assert.equal(clean.viewBox, '0 0 24 24')
  assert.doesNotMatch(clean.body, /script|style|foreignObject|onclick|onload|alert/i)
  assert.match(clean.body, /fill="currentColor"/)
  assert.match(clean.body, /stroke="currentColor"/)
  assert.match(clean.body, /fill="none"/)
})

test('sanitizeCustomSvg preserves safe original colors when preserveColors is enabled', () => {
  const clean = sanitizeCustomSvg(
    '<svg viewBox="0 0 24 24"><path d="M5 4l14 8-14 8z" fill="#e11d48" stroke="url(#bad)"/></svg>',
    { preserveColors: true },
  )
  assert.ok(clean)
  assert.match(clean.body, /fill="#e11d48"/)
  assert.doesNotMatch(clean.body, /url\(/)
})

test('sanitizeCustomSvg rejects empty or non-graphic SVG payloads', () => {
  assert.equal(sanitizeCustomSvg(''), null)
  assert.equal(sanitizeCustomSvg('<svg><script>alert(1)</script></svg>'), null)
  assert.equal(sanitizeCustomSvg('<svg><image href="https://evil.test/a.png"/></svg>'), null)
})

test('buildSvgViewBoxTransform computes centered viewBox transform for scale, offset, rotate, and flip', () => {
  assert.equal(buildSvgViewBoxTransform({ viewBox: '0 0 24 24', body: '' }), '')
  const tf = buildSvgViewBoxTransform({
    viewBox: '0 0 24 24',
    body: '',
    scale: 1.2,
    offsetX: 10,
    offsetY: -5,
    rotate: 90,
    flipX: true,
  })
  assert.equal(tf, 'translate(14.4 10.8) rotate(90) scale(-1.2 1.2) translate(-12 -12)')
})

test('parseCustomIconPackJson and createCustomIconPackTemplate round-trip sanitized slots with visual adjustments', () => {
  const adjusted = sanitizeCustomIconData({
    viewBox: '0 0 24 24',
    body: '<path d="M6 4l14 8-14 8z" fill="#e11d48"/>',
    scale: 1.15,
    offsetX: 4,
    rotate: 90,
    flipX: true,
    colorMode: 'custom',
    customColor: '#e11d48',
    strokeWidthScale: 1.25,
    strokeCap: 'round',
    opacity: 0.85,
  })
  assert.ok(adjusted)
  const template = createCustomIconPackTemplate({ play: adjusted }, 'Test Pack')
  const parsed = parseCustomIconPackJson(template)
  assert.equal(parsed.importedCount, 1)
  assert.equal(parsed.skippedCount, 0)
  assert.equal(parsed.slots.play?.scale, 1.15)
  assert.equal(parsed.slots.play?.offsetX, 4)
  assert.equal(parsed.slots.play?.rotate, 90)
  assert.equal(parsed.slots.play?.flipX, true)
  assert.equal(parsed.slots.play?.colorMode, 'custom')
  assert.equal(parsed.slots.play?.customColor, '#e11d48')
  assert.equal(parsed.slots.play?.strokeWidthScale, 1.25)
  assert.equal(parsed.slots.play?.strokeCap, 'round')
  assert.equal(parsed.slots.play?.opacity, 0.85)
})

test('strokeScaleForWeight maps thin, regular, and bold predictably', () => {
  assert.ok(strokeScaleForWeight('thin') < 1)
  assert.equal(strokeScaleForWeight('regular'), 1)
  assert.ok(strokeScaleForWeight('bold') > 1)
})
