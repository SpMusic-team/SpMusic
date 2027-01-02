import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const {chromium} = createRequire(import.meta.url)(process.env.SPMUSIC_PLAYWRIGHT || 'playwright')
const browser = await chromium.launch({headless:true,channel:'msedge'})
try {
  const page=await browser.newPage({viewport:{width:720,height:1100},reducedMotion:'reduce'})
  page.setDefaultTimeout(16000)
  await page.addInitScript(()=>{
    window.commands=[]
    const entries=new Map()
    function playlist(path,id) {
      return {sourceKind:'folder',sourcePath:path,sourceName:id,directoryPath:path,directoryName:id,
        directoryPaths:[path],selectedIndex:0,tracks:[{sourcePath:path+'/song.mp3',id,fileName:'song.mp3',available:true}]}
    }
    localStorage.setItem('spmusic.track-ratings.v1',JSON.stringify({version:1,entries:[{trackId:'local',rating:5}]}))
    window.sourceInvoke=async (command,args)=>{
      window.commands.push(command)
      if(command==='audio_get_state')return {phase:'idle',currentTrackId:null,generation:null,volume:.5,durationMs:null,positionMs:0,error:null}
      if(command==='audio_get_current_track')return null
      if(command==='library_get_folders') return {revision:1,roots:[{path:'D:/Local',selected:true,directoryRules:[]}]}
      if(command==='library_scan_folder') return playlist('D:/Local','local')
      if(command==='library_get_playlists')return []
      if(command==='library_prepare_source'){window.progressive=args.progressive;return}
      if(command==='audio_load_and_play')return {requestId:args.input.requestId,trackId:'phone',fileName:'song.mp3',generation:1,
        state:{phase:'playing',currentTrackId:'phone',generation:1,volume:.5,positionMs:0,durationMs:180000,error:null}}
      if(command!=='library_sources')throw new Error(command)
      const input=args.input
      if(input.action==='cancel'){window.cancelScan();return}
      if(input.action==='scan'&&window.holdScan) {
        window.holdScan=false
        window.progressListener({payload:[args.job,'verify',3,12]})
        return new Promise((_,reject)=>{window.cancelScan=()=>reject('扫描已取消，原索引已保留')})
      }
      if(input.action==='scan') (window.reuse??=[]).push(input.reuse)
      const id=input.id ?? input.action
      let folder=null
      if(input.action==='remove') entries.delete(id)
      else if(input.action!=='list') {
        if(window.offline)throw new Error('设备离线')
        const path='D:/Cache/spmusic-source-v1/'+id
        const recognition=input.enabled??entries.get(id)?.recognition??false
        entries.set(id,{path,id,label:id,phone:id==='phone',count:1,revision:(input.revision??0)+1,recognition})
        if(!input.reuse && input.enabled!==false) folder=playlist(path,id)
      }
      const changes=input.action==='scan'?{id,added:0,updated:0,removed:0,unchanged:1}:null
      const positions=[]
      if (folder && entries.get(id).recognition) {
        const track=folder.tracks[0]
        track.fileName='renamed.mp3'
        positions.push([track.sourcePath,folder.sourcePath+'/Album/renamed.mp3',['abc',123]])
      }
      return {sources:[...entries.values()],playlist:folder,changes,positions}
    }
  })
  await page.route('**/src/features/player/services/audioCommands.ts*',async route=>{
    const response=await route.fetch()
    const body=(await response.text()).replace(/import \{ convertFileSrc, invoke \} from [^;]+;/,
      'const invoke=window.sourceInvoke,convertFileSrc=p=>p;')
      .replace(/import \{ listen \} from [^;]+;/,'const listen=async(name,cb)=>{if(name==="library_source_progress")window.progressListener=cb;return ()=>{}};')
    await route.fulfill({response,body})
  })
  // Use the exact module instances loaded by the app, even after Vite
  // has added HMR timestamps to imports in the running dev server.
  await page.route('**/src/features/player/services/libraryIdentity.ts*',async route=>{
    const response=await route.fetch()
    await route.fulfill({response,body:(await response.text())+'\nwindow.testIdentity={installIdentity,refreshDuplicates};\n'})
  })
  await page.route('**/src/features/player/model/folderHierarchy.ts*',async route=>{
    const response=await route.fetch()
    await route.fulfill({response,body:(await response.text())+'\nwindow.testParent=parentFolder;\n'})
  })
  await page.route('**/src/features/player/components/PlayerShell.tsx*',async route=>{
    const response=await route.fetch()
    await route.fulfill({response,body:(await response.text()).replace(/(\n\s*)viewModel,/, '$1viewModel: (window.vm = viewModel),')})
  })
  await page.goto(process.env.SPMUSIC_TEST_ORIGIN||'http://127.0.0.1:5173',{timeout:45000})
  const songs=ids=>page.waitForFunction(ids=>window.vm?.playlist.library.allSongs.map(s=>s.trackId).sort().join()===ids,ids)
  await songs('local')
  await page.locator('.window-settings-trigger').click()
  const pane=page.locator('.settings-pane[data-active=true]')
  await pane.getByText('媒体库',{exact:true}).click()
  await pane.getByText('手机与 WebDAV',{exact:true}).click()
  await pane.getByText('添加 WebDAV 文件夹',{exact:true}).click()
  await pane.getByLabel('目录地址').fill('https://example.org/music/')
  await pane.getByLabel('密码或应用专用密码').fill('fixture-secret')
  await pane.getByLabel('账号',{exact:true}).fill('sample')
  await pane.getByText('连接并添加',{exact:true}).click()
  await songs('local,webdav')
  await pane.getByText('选择手机文件夹',{exact:true}).click()
  await songs('local,phone,webdav')
  assert.equal(await page.evaluate(()=>window.commands.includes('library_prepare_source')),false)
  await page.evaluate(()=>{
    const library=window.vm.playlist.library
    const {scope,trackId}=library.allSongs.find(s=>s.trackId==='phone')
    library.onPlaySong(scope,trackId)
  })
  await page.waitForFunction(()=>window.commands.includes('audio_load_and_play'))
  assert.equal(await page.evaluate(()=>window.progressive),true)
  assert.deepEqual(await page.evaluate(()=>window.commands.filter(c=>['library_prepare_source','audio_load_and_play'].includes(c))),['library_prepare_source','audio_load_and_play'])
  const phone=pane.locator('article').filter({hasText:'phone'})
  await page.evaluate(()=>{window.holdScan=true})
  await phone.getByText('重新扫描').click()
  await pane.getByText(/正在核验内容 · 3 \/ 12/).waitFor()
  await pane.getByText('停止扫描').click()
  await pane.getByText('扫描已取消，原索引已保留').waitFor()
  await songs('local,phone,webdav')
  await phone.getByText('重新扫描').click()
  await phone.getByText(/新增 0 · 更新 0 · 移出索引 0 · 未变 1/).waitFor()
  await songs('local,phone,webdav')
  await page.evaluate(()=>{window.offline=true})
  await phone.getByText('重新扫描').click()
  await songs('local,webdav')
  await page.evaluate(()=>{window.offline=false})
  await phone.getByText('重新连接').click()
  await songs('local,phone,webdav')
  assert.deepEqual(await page.evaluate(()=>window.reuse),[true,true,false])
  await page.evaluate(()=>{
    const {installIdentity,refreshDuplicates}=window.testIdentity
    const rows=['local','phone','webdav'].map((id,i)=>[
      (i===0?'D:/Local':'D:/Cache/spmusic-source-v1/'+id)+'/song.mp3',
      'song-'+String(i+1).repeat(32),id])
    installIdentity({enabled:true,rows})
    refreshDuplicates([],[['abc',123,rows[0]]])
  })
  await phone.getByRole('checkbox').check()
  const count=n=>page.waitForFunction(n=>window.vm.playlist.library.allSongs.length===n,n)
  await count(2)
  assert.equal(await page.evaluate(()=>{
    return window.testParent('D:/Cache/spmusic-source-v1/phone/song.mp3')
  }),'D:/Cache/spmusic-source-v1/phone/Album')
  const dav=pane.locator('article').filter({hasText:'webdav'})
  await dav.getByRole('checkbox').check()
  await count(1)
  await page.evaluate(()=>{window.offline=true})
  await phone.getByText('重新扫描').click()
  await phone.getByText('重新连接').waitFor()
  await count(1)
  await page.evaluate(()=>{window.offline=false})
  await phone.getByText('重新连接').click()
  await phone.getByText('重新扫描').waitFor()
  await count(1)
  await dav.getByRole('checkbox').uncheck()
  await count(2)
  await phone.getByText('移除来源').click()
  await phone.getByText('确认移除').click()
  await songs('local,webdav')
  assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('fixture-secret')),false)
  assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('spmusic.track-ratings.v1')).entries[0].rating),5)
  assert.equal(await page.evaluate(()=>window.commands.includes('library_replace_folders')),false)
} finally {await browser.close()}
