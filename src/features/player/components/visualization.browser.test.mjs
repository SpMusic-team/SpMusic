import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const service = (await (await fetch(origin + '/src/features/player/services/audioCommands.ts')).text())
  .replace(/import \{ convertFileSrc, invoke \} from [^;]+;/, `
    const convertFileSrc=path=>path
    const track={id:'song',sourcePath:'/music/song.flac',fileName:'song.flac',durationMs:180000,metadata:{title:'Song',artist:'Artist',album:'Album',coverArt:null}}
    const invoke=async (command,args)=>{
      if(command==='audio_visualization_pcm'){window.pcmEnabled=args.enabled;return}
      if(command==='audio_get_state')return {phase:'playing',generation:1,currentTrackId:'song',positionMs:1000,durationMs:180000,volume:.5,error:null,transportTransition:null,transportSettledRequestId:null}
      if(command==='audio_get_current_track')return track
      if(command==='audio_list_folder_tracks')return {directoryPath:'/music',directoryName:'Music',sourceKind:'folder',sourcePath:'/music',sourceName:'Music',selectedIndex:0,tracks:[{...track,available:true}]}
      return null
    }
  `)
  .replace(/import \{ listen \} from [^;]+;/, `
    const listen=async(name,cb)=>{
      if(name==='audio_state_changed')window.playbackPhase=phase=>cb({payload:{phase,generation:1,currentTrackId:'song',positionMs:1500,durationMs:180000,volume:.5,error:null,transportTransition:null,transportSettledRequestId:null}})
      if(name!=='audio_visualization_frame')return ()=>{}
      const timer=setInterval(()=>cb({payload:{trackId:'song',generation:1,pcm:Array.from({length:512},(_,i)=>Math.round(18000*Math.sin(i*.14))),bars:Array.from({length:48},(_,i)=>.45+.3*Math.sin(i/3))}}),33)
      return ()=>clearInterval(timer)
    }
  `)
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
try {
  const page = await browser.newPage({ viewport: { width: 1160, height: 740 } })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(15000)
  await page.route('**/src/features/player/services/audioCommands.ts*', route => route.fulfill({ contentType: 'text/javascript', body: service }))
  await page.addInitScript(() => localStorage.setItem('spmusic.player.startup-page.v1','player'))
  await page.goto(origin, { timeout: 45000 })
  const button = name => page.getByRole('button', { name, exact: true })
  const control = button('音频可视化')
  const shot = async name => {
    if (process.env.SPMUSIC_SCREENSHOT_DIR) await page.screenshot({path:process.env.SPMUSIC_SCREENSHOT_DIR + '/' + name + '.png'})
  }
  await control.click()
  await button('选择预设 spectrum-centered').waitFor()
  await page.locator('canvas.audio-visualization').waitFor()
  const panel = page.locator('.visualization-panel')
  const restingCover = page.locator('.cover-input-region')
  const assertAnchored = async () => {
    const cover = await restingCover.boundingBox()
    const box = await panel.boundingBox()
    assert.equal(box.x, Math.round(cover.x))
    assert.equal(box.y, Math.max(44, Math.round(cover.y)))
    assert.equal(box.width, Math.round(cover.width))
  }
  await page.waitForTimeout(400)
  await assertAnchored()
  // Hold the card mid-transition across several visualization measurements.
  const motion = await page.locator('.cover-frame').first().evaluateHandle(cover =>
    cover.closest('.track-card-plane').animate(
      { transform: ['translateX(90px) rotateY(25deg)'] }, { duration: 1, fill: 'forwards' },
    ))
  await page.waitForTimeout(150)
  await assertAnchored()
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.waitForTimeout(500)
  await assertAnchored()
  await motion.evaluate(animation => animation.cancel())
  await page.setViewportSize({ width: 1160, height: 740 })
  await page.locator('.visualization-layer[data-idle="true"]').waitFor()
  await page.waitForTimeout(600)
  await assertAnchored()
  const fade = await panel.evaluate(node => ({
    opacity: getComputedStyle(node).opacity,
    toolbar: Number(getComputedStyle(node.querySelector('.visualization-toolbar')).opacity),
    filter: getComputedStyle(node).backdropFilter,
  }))
  assert.equal(fade.opacity, '1')
  assert.ok(fade.toolbar > 0 && fade.toolbar < 1)
  assert.match(fade.filter, /blur\(/)
  assert.equal(
    await panel.evaluate(node => getComputedStyle(node).borderTopRightRadius),
    await page.locator('.cover-frame').first().evaluate(node => getComputedStyle(node).borderTopRightRadius),
  )
  await shot('fade')
  const shade = page.locator('.visualization-cover-shade')
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    await page.locator(`body[data-color-scheme="${colorScheme}"]`).waitFor()
    assert.equal(await shade.evaluate(node => getComputedStyle(node).backgroundColor),
      colorScheme === 'light' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)')
    assert.equal(await shade.evaluate(node => getComputedStyle(node).opacity), '0.75')
    assert.equal(await page.locator('.track-pill').first().evaluate(node => getComputedStyle(node).opacity), '0.25')
    await page.waitForFunction(scheme => {
      const canvas = document.querySelector('canvas.audio-visualization')
      const pixels = canvas.getContext('2d').getImageData(0, Math.floor(canvas.height / 2), canvas.width, 1).data
      return pixels.some((alpha, i) => i % 4 === 3 && alpha > 200 && (
        scheme === 'light'
          ? pixels[i - 3] < 150 && pixels[i - 2] < 150 && pixels[i - 1] < 150
          : pixels[i - 3] > 200 && pixels[i - 2] > 200 && pixels[i - 1] > 200
      ))
    }, colorScheme)
    await shot('fade-' + colorScheme)
  }
  await page.emulateMedia({ colorScheme: 'light' })
  const swipeTitle = async (distance, expected) => {
    const rect = await page.locator('.visualization-title').boundingBox()
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + distance, y, { steps: 6 })
    await page.mouse.up()
    await button('选择预设 ' + expected).waitFor()
    assert.equal(await page.locator('.visualization-list').count(), 0)
  }
  await swipeTitle(-14, 'spectrum-centered')
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.visualization-cover-shade')).opacity === '0')
  await swipeTitle(-80, 'spectrum-centered-narrow')
  await swipeTitle(80, 'spectrum-centered')
  await swipeTitle(80, '光轨')
  await swipeTitle(-80, 'spectrum-centered')
  await button('选择预设 spectrum-centered').click()
  await page.getByPlaceholder('搜索预设').fill('宽柱')
  await button('喜欢 居中宽柱').click()
  await page.getByRole('button',{name:/^spectrum-centered-wide/}).click()
  await button('收起预设').click()
  await control.click()
  await page.locator('.visualization-layer[data-fullscreen="true"][data-idle="true"]').waitFor()
  await page.waitForTimeout(600)
  await shot('full')
  assert.equal(await shade.count(), 0)
  await page.mouse.move(370,300)
  await button('选择预设 spectrum-centered-wide').click()
  await page.waitForTimeout(400)
  await shot('panel')
  for (const label of ['流体','星流','光轨','spectrum-quads-narrow','spectrum-dots','spectrum-centered-wide']) {
    await page.locator('.visualization-row button:first-child').filter({hasText:label}).click()
    await page.waitForTimeout(650)
    const canvas = page.locator('canvas.audio-visualization').last()
    const pixels = () => canvas.evaluate(c => {
      const data = c.getContext('2d').getImageData(0,0,c.width,c.height).data
      let sum = 0
      for(let i=3;i<data.length;i+=512)sum += data[i]
      return sum
    })
    const first = await pixels()
    assert.ok(first > 0,label)
    if (['流体','星流','光轨'].includes(label)) {
      await page.waitForTimeout(300)
      assert.notEqual(await pixels(),first,label)
    }
    await shot(label)
  }
  await page.keyboard.press('Escape')
  await button('切换预设方式 · 锁定').click({button:'right'})
  await page.getByText('根据曲目变化',{exact:true}).click()
  await button('切换预设方式 · 根据曲目变化').waitFor()
  await control.click({ button:'right' })
  await page.getByText('禁用可视化',{exact:true}).click()
  await page.locator('.visualization-layer').waitFor({state:'detached'})
  await control.click({ delay:650 })
  await page.getByText('可视化 · 淡出',{exact:true}).click()
  await button('选择预设 spectrum-centered-wide').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('.visualization-layer').waitFor({state:'detached'})
  await page.setViewportSize({width:400,height:830})
  await control.click()
  await button('选择预设 spectrum-centered-wide').click()
  await page.waitForTimeout(400)
  await shot('narrow')
  await button('收起预设').click()
  const assertRoundPlayButton = async phase => {
    const play = page.locator(`.control-primary[data-playback-state="${phase}"] .play-button`)
    await play.waitFor()
    const shape = await play.evaluate(button => {
      const rect = button.getBoundingClientRect()
      return [rect.width, rect.height, getComputedStyle(button).borderRadius]
    })
    assert.equal(shape[0], shape[1])
    assert.equal(shape[2], '50%')
  }
  await page.evaluate(()=>window.playbackPhase('paused'))
  await page.locator('canvas.audio-visualization').waitFor({state:'detached'})
  await page.waitForTimeout(500)
  await shot('paused')
  await assertRoundPlayButton('paused')
  assert.equal(await page.locator('.visualization-panel').evaluate(panel=>panel.inert),true)
  await page.evaluate(()=>window.playbackPhase('playing'))
  await page.locator('canvas.audio-visualization').waitFor()
  await assertRoundPlayButton('playing')
  await button('选择预设 spectrum-centered-wide').waitFor()
  await page.route('**/src/features/player/components/visualizationOptions.ts*',async route=>{
    const response=await route.fetch()
    const body=(await response.text()).replace(/import \{ invoke, isTauri \} from [^;]+;/,'const isTauri=()=>true,invoke=async()=>window.catalog;')
    await route.fulfill({response,body})
  })
  await page.addInitScript(()=>{
    window.catalog={folder:'D:/test',items:[{name:'Example.milk',text:'[preset00]\nfDecay=0.93\nnWaveMode=0\nfWaveAlpha=1.0\nwave_r=1.0\nwave_g=0.35\nwave_b=0.2\nfWaveScale=1.0'}],skipped:0}
    localStorage.setItem('spmusic.player.visualization.v1',JSON.stringify({preset:'milk:Example.milk'}))
    localStorage.setItem('spmusic.library.preferences.v1',JSON.stringify({
      '可视化/用户界面超时':500,'可视化/高清显示':true,'可视化/裁剪比率':true,
      '可视化/帧率限制':'30 FPS','可视化/严格':true,'可视化/隐藏不喜欢的预设':true,
      '可视化/媒体库界面的可视化':true,'可视化/显示专辑封面':false,'可视化/半透明界面下的柱状频谱可视化':false,
    }))
  })
  await page.reload()
  await button('选择预设 Example').waitFor()
  const milk = page.locator('canvas[data-preset="milk:Example.milk"]')
  await page.waitForFunction(()=>document.querySelector('canvas[id^=milk-canvas-]')?.getContext('webgl2')?.drawingBufferWidth > 0)
  await page.waitForTimeout(700)
  assert.equal(await milk.evaluate(c=>c.width===c.height),true)
  assert.equal(await page.locator('.player-stage').evaluate(node=>node.style.getPropertyValue('--viz-art')),'0')
  assert.equal(await page.evaluate(()=>window.pcmEnabled),true)
  await shot('projectM')
  await button('选择预设 Example').click()
  await button('不喜欢 Example').click()
  await button('收起预设').click()
  await button('选择预设 spectrum-centered').waitFor()
  assert.equal(await page.locator('.visualization-layer').getAttribute('data-immersive'),'true')
  await button('选择预设 spectrum-centered').click()
  await page.getByPlaceholder('搜索预设').waitFor()
  assert.equal(await button('不喜欢 Example').count(),0)
  await button('收起预设').click()
  await page.setViewportSize({width:1280,height:840})
  await page.locator('.window-leading button').first().click()
  await page.locator('.visualization-library canvas').waitFor()
  await page.waitForFunction(()=>window.pcmEnabled===false)
  await shot('library-spectrum')
  await page.locator('.playlist-playback-nav').getByRole('button',{name:'均衡器'}).click()
  await page.locator('.visualization-equalizer canvas').waitFor()
  await page.waitForTimeout(500)
  await shot('eq-spectrum')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
