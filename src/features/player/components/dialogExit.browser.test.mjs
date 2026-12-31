import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const entry = await (await fetch(origin + '/src/main.tsx')).text()
const react = entry.match(/"(\/node_modules\/\.vite\/deps\/react\.js[^"]*)"/)[1]
const client = entry.match(/"(\/node_modules\/\.vite\/deps\/react-dom_client\.js[^"]*)"/)[1]
const fixture = `
import React from '${react}'
import ReactDOM from '${client}'
import {AppearanceProvider} from '/src/features/appearance/components/AppearanceProvider.tsx'
import {useSystemIcons} from '/src/features/appearance/hooks/useAppearance.ts'
import {TooltipProvider} from '/src/components/ui/tooltip.tsx'
import {OpenTrackInfo} from '/src/features/player/hooks/openTrackInfo.ts'
import {MoreActionsMenu} from '/src/features/player/components/MoreActionsMenu.tsx'
import {TrackInfoDialog} from '/src/features/player/components/TrackInfoDialog.tsx'
import '/src/index.css'
import '/src/features/player/styles/player.css'

const h = React.createElement
function Fixture() {
  const icons = useSystemIcons()
  const [open, setOpen] = React.useState(false)
  const [target, setTarget] = React.useState(null)
  const track = {id:'fixture', title:'Test', artist:'Artist', album:'Album', lyrics:[],
    durationSeconds:180, sourcePath:'https://example.test/stream'}
  return h(OpenTrackInfo.Provider, {value:setTarget},
    h(MoreActionsMenu, {open, onOpenChange:setOpen, track, likeIcon:icons.like, dislikeIcon:icons.dislike}),
    target && h(TrackInfoDialog, {target, count:0, onClose:()=>setTarget(null)}))
}
ReactDOM.createRoot(document.querySelector('#root')).render(h(AppearanceProvider, null, h(TooltipProvider, null, h(Fixture))))
`
const browser = await chromium.launch({channel:process.env.SPMUSIC_BROWSER_CHANNEL || 'msedge'})
try {
  const page = await browser.newPage({reducedMotion:'no-preference'})
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => console.error(error))
  const html = (await (await fetch(origin)).text()).replace(/src="\/src\/[^"]+"/, 'src="/__dialog_exit.js"')
  await page.route('**/__dialog_exit.js', route => route.fulfill({contentType:'text/javascript', body:fixture}))
  await page.route('**/__dialog_exit', route => route.fulfill({contentType:'text/html', body:html}))
  await page.goto(origin + '/__dialog_exit')
  await page.locator('.more-button').click()
  await page.getByText('信息 / 标签', {exact:true}).click()
  await page.locator('.more-actions-menu').waitFor({state:'detached'})
  const shade = page.locator('.track-info-shade')
  await shade.evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished))
    // The panel is still sliding out when the shorter backdrop fade finishes.
    el.addEventListener('animationend', () => {
      window.exitOpacity = getComputedStyle(el).opacity
    }, {once:true})
  })
  await page.mouse.click(5, 5)
  await shade.waitFor({state:'detached'})
  assert.equal(await page.evaluate(() => window.exitOpacity), '0', 'backdrop stays transparent until unmount')
} finally {
  await browser.close()
}
