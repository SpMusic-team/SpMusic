import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import ts from 'typescript'

const source = fs.readFileSync(new URL('./libraryPreferences.ts', import.meta.url),'utf8')
const js = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext}}).outputText
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(js).toString('base64')
test('library preferences persist independently, respect thresholds and forget completed tracks', async () => {
  const data = new Map()
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}})
  const prefs = await import(moduleUrl)
  const duration = 45 * 60000
  assert.equal(prefs.longEnough(duration-1),false)
  prefs.rememberTime('a',duration,15000,false)
  prefs.saveLibraryPreferences({'媒体库/音轨进度保存与恢复':false,'其他/临时':true,'队列/添加时总是清空':true})
  assert.equal(prefs.resumeTime('a'),undefined)
  const next = await import(moduleUrl+'#reload')
  assert.deepEqual(next.libraryPreferences(),{'媒体库/音轨进度保存与恢复':false,'队列/添加时总是清空':true})
  next.saveLibraryPreferences({})
  assert.equal(next.resumeTime('a'),15000)
  next.rememberTime('a',duration,duration,true)
  assert.equal(next.resumeTime('a'),undefined)
})
