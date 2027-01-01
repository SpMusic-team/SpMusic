import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const { chromium } = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const origin = process.env.SPMUSIC_TEST_ORIGIN || 'http://127.0.0.1:5173'
const browser = await chromium.launch({channel:'msedge',headless:true,ignoreDefaultArgs:['--hide-scrollbars'],args:['--disable-features=OverlayScrollbar']})
try {
  const page = await browser.newPage({ viewport:{width:1280,height:720} })
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.setDefaultTimeout(6000)
  await page.goto(origin+'/?recap=demo')
  const click = name => page.getByRole('button',{name,exact:true}).click()
  const show = async n=>{
    await page.locator('.rr[data-page="'+n+'"] section').waitFor()
    await page.waitForTimeout(380)
  }
  const next = async n=>{await click('下一页');await show(n)}
  await click('查看报告')
  await show(1)
  // Check mid-animation too. Translated sections used to create a temporary scrollbar.
  const sizes=await page.locator('.rr-stage').evaluate(async stage=>{
    const samples=new Set()
    for(const index of [1,4,11,0]){
      document.querySelectorAll('.rr-progress button')[index].click()
      const start=performance.now()
      do{
        await new Promise(requestAnimationFrame)
        samples.add([stage.clientWidth,stage.clientHeight,stage.scrollWidth-stage.clientWidth].join(','))
      }while(performance.now()-start<510)
    }
    return [...samples]
  })
  assert.equal(sizes.length,1)
  assert.ok(sizes[0].endsWith(',0'))
  await click('展开报告')
  await show(2)
  await page.locator('.rr-columns button').nth(6).click()
  await page.locator('.rr-chart .rr-link').click()
  await show(3)
  assert.equal(await page.locator('.rr-calendar button').count(),365)
  await page.locator('.rr-chart .rr-link').click()
  assert.match(await page.locator('dialog').innerText(),/7 月/)
  await page.keyboard.press('Escape')
  await next(4)
  await page.locator('.rr-columns button').nth(9).click()
  await next(5)
  await page.locator('.rr-four button').nth(2).click()
  await page.locator('.rr-chart .rr-link').click()
  assert.match(await page.locator('dialog').innerText(),/秋季/)
  await click('关闭面板')
  await next(6)
  await click('看看这一天')
  assert.match(await page.locator('dialog').innerText(),/12 次/)
  await click('关闭面板')
  await next(7)
  for (const n of [8,9,10]){
    await next(n)
    await click('查看年度榜单')
    assert.ok(await page.locator('dialog .rr-row').count()>0)
    await click('关闭面板')
  }
  await next(11)
  await click('曲风')
  await page.locator('.rr-history').first().click()
  await click('查看 2022')
  await show(1)
  assert.equal(await page.locator('.rr-year').innerText(),'2022')
  await click('退出报告')
  await show(11)
  await next(12)
  await page.locator('.rr-candidates strong').nth(1).click()
  const selected=await page.locator('.rr-candidates [aria-pressed=true] strong').innerText()
  await click('用这一首')
  await show(13)
  assert.ok((await page.locator('.rr-last').innerText()).includes(selected))
  await click('再看一次')
  await show(1)
  await click('目录')
  await page.locator('dialog .rr-option').nth(8).click()
  await show(9)
  await click('阅读设置')
  await page.getByRole('switch').first().click()
  await click('关闭面板')
  await page.setViewportSize({width:390,height:844})
  for (let i=0;i<13;i++){
    await page.locator('.rr-progress button').nth(i).click()
    await page.waitForTimeout(100)
    assert.equal(await page.locator('.rr').getAttribute('data-page'),String(i+1))
    const overflow=await page.locator('.rr-stage').evaluate(el=>el.scrollWidth-el.clientWidth)
    assert.ok(overflow<=1,'page '+(i+1)+' overflows by '+overflow)
  }
  assert.deepEqual(errors,[])
} finally {await browser.close()}
