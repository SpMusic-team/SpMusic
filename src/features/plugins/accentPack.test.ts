import assert from 'node:assert/strict'
import test from 'node:test'
import { configure, emptyRegistry, install, parsePack, parseRegistry } from './accentPack.ts'

const valid = { api: 1, id: 'local.test', name: ' 蓝 ', light: '#224466', dark: '#66BBff' }
const pack = parsePack(valid)

test('配色包只接受版本 1 的声明式颜色字段', () => {
  assert.equal(pack.name, '蓝')
  for (const patch of [{ api: 2 }, { id: '../x' }, { name: ' ' }, { name: 'a\nb' },
    { dark: 'url(x)' }, { light: '#abc' }, { script: 'test' }, { permissions: [] }]) {
    assert.throws(() => parsePack({ ...valid, ...patch }))
  }
})

test('安装不启用、不覆盖，限制数量并拒绝损坏的注册表', () => {
  const registry = install(emptyRegistry, pack)
  assert.equal(registry.active, null)
  assert.throws(() => install(registry, pack))
  assert.throws(() => install({ packages: Array(32).fill(pack), active: null }, { ...pack, id: 'other' }))
  assert.deepEqual(parseRegistry(null), emptyRegistry)
  const active = { ...registry, active: pack.id }
  assert.deepEqual(parseRegistry(JSON.stringify(active)), active)
  for (const source of ['{', JSON.stringify({ ...registry, active: 'missing' }),
    JSON.stringify({ ...registry, packages: [pack, pack] }), JSON.stringify({ ...registry, packages: [{}] })]) {
    assert.equal(parseRegistry(source), null)
  }
})

test('同名插件按 ID 保存配置，重载保留并可恢复默认', () => {
  const registry = install(install(emptyRegistry, pack), { ...pack, id: 'other' })
  const config = { light: '#ABCDEF', dark: '#123456' }
  const changed = configure(registry, 'other', config)
  assert.deepEqual(parseRegistry(JSON.stringify(changed)), changed)
  assert.equal(changed.packages[0].config, undefined)
  assert.deepEqual(changed.packages[1].config, config)
  assert.equal(configure(changed, 'other', pack).packages[1].config, undefined)
  assert.throws(() => parsePack({ ...pack, config }))
  assert.throws(() => configure(registry, pack.id, { ...config, dark: 'red' }))
})
