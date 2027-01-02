import { useRef, useState } from 'react'
import { Check, ChevronRight, X } from 'lucide-react'
import { emptyRegistry, fileLimit, install, parsePack, type AccentPack, type InstalledPack, type Registry } from '@/features/plugins/accentPack'
import { changePlugins, useAccentPlugins } from '@/features/plugins/useAccentPlugins'
import { PressFeedbackButton } from './PressFeedbackButton'
import { PluginConfig } from './PluginConfig'
import { ListenBrainzPlugin } from './ListenBrainzPlugin'
import { pluginPages } from './pluginPages'
import '../styles/player/settings-plugins.css'

const example: AccentPack = { api: 1, id: 'local.iris', name: '鸢尾紫', light: '#6745BA', dark: '#B59AFF' }

function Swatch({ pack }: { pack: InstalledPack }) {
  const colors = pack.config ?? pack
  return <span className="plugin-swatch" aria-hidden style={{ background: `linear-gradient(120deg, ${colors.light} 50%, ${colors.dark} 50%)` }} />
}

export function PluginSettings({ page, packId, navigate, still }: { page: string; packId?: string; navigate: (page: string) => void; still: boolean }) {
  const registry = useAccentPlugins()
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const Button = still ? 'button' : PressFeedbackButton
  const packages = registry?.packages ?? []
  const active = packages.find(pack => pack.id === registry?.active)

  function save(change: (current: Registry) => Registry) {
    try {
      changePlugins(current => change(current ?? emptyRegistry))
      setError('')
      setRemoving('')
      return true
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法保存插件。')
      return false
    }
  }

  function add(pack: AccentPack) {
    if (save(current => install(current, pack))) navigate('已安装插件')
  }

  async function importFile(file: File) {
    if (file.size > fileLimit) return setError('文件过大，请选择不超过 16 KB 的配色包。')
    try {
      const source = await file.text()
      if (input.current) add(parsePack(JSON.parse(source)))
    } catch (cause) {
      setError(cause instanceof SyntaxError ? '文件不是有效的 JSON。' : cause instanceof Error ? cause.message : '无法读取文件。')
    }
  }

  function row(title: string, description: string, onClick: () => void, pack?: AccentPack) {
    return <div className="appearance-link" key={title} data-setting={title}>
      <Button className="appearance-line" aria-label={title} onClick={onClick}>
        {pack && <Swatch pack={pack}/>}
        <span className="appearance-label"><span className="appearance-title">{title}</span><small>{description}</small></span>
      </Button>
    </div>
  }

  function confirmRemoval(title: string, remove: () => void) {
    return <div className="appearance-choice">
      <span className="appearance-title">{title}</span>
      <div role="group" aria-label={title}>
        <Button onClick={() => setRemoving('')}>取消</Button>
        <Button onClick={remove}>确认移除</Button>
      </div>
    </div>
  }

  const selected = packages.find(pack => pack.id === packId)
  function toggle(pack: InstalledPack) {
    save(current => ({ ...current, active: current.active === pack.id ? null : pack.id }))
  }

  const summary = active ? `已启用 ${active.name} · 共 ${packages.length} 个` : `共 ${packages.length} 个，尚未启用`
  const hasExample = packages.some(pack => pack.id === example.id)
  if (page === 'ListenBrainz') return <ListenBrainzPlugin/>
  return <div className="plugin-settings">
    {error && <div className="appearance-note" role="alert">{error}</div>}
    {!registry ? <>
      <div className="appearance-note" role="alert">无法读取插件记录。已暂停所有配色包，当前主题不受影响。</div>
      {removing ? confirmRemoval('清空本机插件记录？', () => save(() => emptyRegistry))
        : row('重置插件', '清空本机的配色包和启用记录', () => setRemoving('reset'))}
    </> : <>
      {selected && <PluginConfig pack={selected} enabled={active === selected} toggle={() => toggle(selected)} save={save} still={still}/>}
      {pluginPages[page]?.map(item => {
        if (item.kind === 'heading') return <h3 key={item.title}>{item.title}</h3>
        if (item.kind === 'hint') return <div key={item.title} className="appearance-hint"><aside>{item.title}</aside></div>
        return row(item.title, item.description ?? summary, () => navigate(item.title), item.title === '已安装插件' ? active : undefined)
      })}
      {page === '安装插件' && <>
        <h3>本地安装</h3>
        <input ref={input} type="file" hidden accept=".json,application/json" aria-label="配色包文件" onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void importFile(file)
        }}/>
        <Button className="appearance-line" aria-label="选择本地文件" onClick={() => input.current?.click()}>
          <span className="appearance-label"><span className="appearance-title">选择本地文件</span>
            <small>支持 JSON 配色包，最大 16 KB。安装后需手动启用。</small>
          </span>
        </Button>
        <h3>示例配色包</h3>
        {row('鸢尾紫', hasExample ? '已安装 · 前往管理' : '点击安装 · 亮色 #6745BA / 暗色 #B59AFF', () => hasExample ? navigate('已安装插件') : add(example), example)}
        <div className="appearance-note">文件格式 · API 1<pre>{JSON.stringify(example, null, 2)}</pre></div>
      </>}
      {page === '已安装插件' && <>
        {!packages.length && <div className="appearance-note">尚未安装插件</div>}
        {!!packages.length && <h3>配色包 · 同时只能启用一个</h3>}
        {packages.map(pack => <div key={pack.id} data-setting={pack.name}>
          <div className="plugin-entry">
            <Button className="appearance-line" aria-label={pack.name + ' 配置'} onClick={() => navigate('插件配置 › ' + pack.id)}>
              <Swatch pack={pack}/>
              <span className="appearance-label"><span className="appearance-title">{pack.name}</span>
                <small>{pack.id}</small></span>
              <ChevronRight className="plugin-chevron" aria-hidden size={30}/>
            </Button>
            <span className="plugin-divider" aria-hidden/>
            <Button className="appearance-line" role="switch" aria-checked={active === pack} aria-label={pack.name}
              onClick={() => toggle(pack)}>
              <span className="plugin-track" aria-hidden>
                {active === pack ? <Check size={16}/> : <X size={16}/>}
              </span>
            </Button>
          </div>
          {removing === pack.id ? confirmRemoval(`卸载「${pack.name}」？`, () => save(current => ({
            packages: current.packages.filter(item => item.id !== pack.id),
            active: current.active === pack.id ? null : current.active,
          }))) : <div className="appearance-choice"><div role="group" aria-label={pack.name}>
            <Button onClick={() => setRemoving(pack.id)}>卸载</Button>
          </div></div>}
        </div>)}
        {row('安装插件', '添加本地配色包或试用示例', () => navigate('安装插件'))}
      </>}
      {page === '插件权限' && <>
        {row('ListenBrainz', '读取所选 ZIP 和本机听歌历史，连接后从 ListenBrainz 拉取记录', () => navigate('ListenBrainz'))}
        <h3>外观访问</h3>
        <div className="appearance-hint"><aside>配色包只能改变强调色，无法执行脚本、联网、读取曲库或控制播放。停用即可撤销效果。</aside></div>
        {packages.map(pack => <div className="appearance-line" key={pack.id}>
          <Swatch pack={pack}/><span className="appearance-label"><span className="appearance-title">{pack.name}</span>
          <small>{active === pack ? '已启用 · 更改强调色' : '已停用 · 未应用配色'}</small></span>
        </div>)}
        {row('已安装插件', packages.length ? '管理启用状态或卸载插件' : '暂无插件使用权限', () => navigate('已安装插件'))}
      </>}
    </>}
  </div>
}
