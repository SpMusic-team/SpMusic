import { useState } from 'react'
import { color, configure, type InstalledPack, type Registry } from '@/features/plugins/accentPack'
import { ColorPickerPopover } from './ColorPicker'
import { PressFeedbackButton } from './PressFeedbackButton'

type Props = {
  pack: InstalledPack
  enabled: boolean
  toggle: () => void
  save: (change: (current: Registry) => Registry) => boolean
  still: boolean
}

export function PluginConfig({ pack, enabled, toggle, save, still }: Props) {
  const Button = still ? 'button' : PressFeedbackButton
  const initial = pack.config ?? pack
  const [draft, setDraft] = useState({ light: initial.light, dark: initial.dark })
  const [notice, setNotice] = useState('')
  const valid = color(draft.light) && color(draft.dark)
  const dirty = draft.light !== initial.light || draft.dark !== initial.dark

  function commit(reset: boolean) {
    const next = reset ? { light: pack.light, dark: pack.dark } : draft
    setNotice('')
    if (save(current => configure(current, pack.id, next))) {
      setDraft(next)
      setNotice(reset ? '已恢复插件默认配色' : '配置已保存')
    }
  }

  return <>
    <h3>{pack.name}</h3>
    <Button className="appearance-line" role="switch" aria-label="启用插件" aria-checked={enabled} onClick={toggle}>
      <span className="appearance-label"><span className="appearance-title">启用插件</span>
        <small>{enabled ? '配色已应用到当前主题' : '已停用，配置将在启用后生效'}</small></span><i/>
    </Button>
    <h3>强调色</h3>
    {(['light', 'dark'] as const).map(key => {
      const label = key === 'light' ? '亮色模式' : '暗色模式'
      function update(value: string) {
        setNotice('')
        setDraft({ ...draft, [key]: value })
      }
      return <div key={key} className="appearance-line plugin-color" role="group" aria-label={label}>
        <span className="appearance-title">{label}</span>
        <input type="text" aria-label={label} spellCheck={false} maxLength={7} value={draft[key]}
          aria-invalid={!color(draft[key])} onChange={event => update(event.target.value)}/>
        <ColorPickerPopover
          ariaLabel={label + '取色器'}
          value={color(draft[key]) ? draft[key] : initial[key]}
          allowAlpha={false}
          onChange={update}
        />
      </div>
    })}
    <div className="appearance-choice">
      <div role="group" aria-label="配色操作">
        <Button disabled={!dirty || !valid} onClick={() => commit(false)}>保存配置</Button>
        <Button disabled={!dirty && !pack.config} onClick={() => commit(true)}>恢复默认值</Button>
      </div>
      <small role="status">{!valid ? '请输入 # 和六位十六进制颜色值' : dirty ? '返回将放弃未保存的修改' : notice}</small>
    </div>
    <h3>插件信息</h3>
    <div className="appearance-note">{pack.id} · API {pack.api}<small>资源插件 · 仅更改强调色</small></div>
  </>
}
