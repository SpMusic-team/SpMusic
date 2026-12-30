import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppearance } from '@/features/appearance/hooks/useAppearance'
import { builtinAppearanceIds } from '@/features/appearance/model/builtinAppearances'
import {
  cloneAppearance,
  deserializeAppearanceTheme,
  serializeAppearanceTheme,
} from '@/features/appearance/model/appearanceThemeCodec'
import { inferThemeCapabilities } from '@/features/appearance/model/themeDraft'
import type { AppearanceResource } from '@/features/appearance/model/appearanceTypes'
import { PressFeedbackButton } from './PressFeedbackButton'

function downloadThemeFile(fileName: string, content: string) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ThemeActionControl({
  title,
  onChanged,
  onRequestDelete,
}: {
  title: string
  onChanged: () => void
  onRequestDelete: () => void
}) {
  const { appearance, activeThemeId, saveAndApplyAppearance } = useAppearance()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const isBuiltin = builtinAppearanceIds.has(activeThemeId)

  if (title === '复制当前主题') {
    return (
      <PressFeedbackButton
        className="appearance-line"
        aria-label={title}
        onClick={() => {
          const copy = cloneAppearance(appearance)
          copy.id = `custom-${Date.now()}`
          copy.name = `${appearance.name} 副本`
          saveAndApplyAppearance(copy)
          onChanged()
          toast.success(`已创建主题副本“${copy.name}”`)
        }}
      >
        <span className="appearance-label">
          <span className="appearance-title">{title}</span>
          <small>基于“{appearance.name}”创建一个可自由编辑和删除的用户主题</small>
        </span>
      </PressFeedbackButton>
    )
  }

  if (title === '删除当前主题') {
    return (
      <PressFeedbackButton
        className="appearance-line"
        aria-label={title}
        disabled={isBuiltin}
        onClick={onRequestDelete}
      >
        <span className="appearance-label">
          <span className="appearance-title">{title}</span>
          <small>{isBuiltin ? '内置主题不可删除，请先复制副本或切换到自定义主题' : `从本地主题库永久移除“${appearance.name}”`}</small>
        </span>
      </PressFeedbackButton>
    )
  }

  if (title === '导入主题文件') {
    return (
      <>
        <input
          ref={fileInputRef}
          className="sr-only"
          type="file"
          accept="application/json,.json"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.currentTarget.value = ''
            if (!file) return
            void file.text().then((text) => {
              const result = deserializeAppearanceTheme(text)
              if (!result.ok) {
                toast.error(result.error ?? '主题文件无效，未能导入')
                return
              }
              const imported = cloneAppearance(result.appearance)
              if (builtinAppearanceIds.has(imported.id)) {
                imported.id = `imported-${Date.now()}`
              }
              if (imported.metadata.tier !== 'standard') {
                imported.metadata.riskAcknowledged = false
              }
              saveAndApplyAppearance(imported)
              onChanged()
              toast.success(
                result.warnings.length
                  ? `已导入主题“${imported.name}”（含 ${result.warnings.length} 条兼容性修正）`
                  : `已导入并应用主题“${imported.name}”`,
              )
            }).catch(() => {
              toast.error('无法读取所选主题文件')
            })
          }}
        />
        <PressFeedbackButton
          className="appearance-line"
          aria-label={title}
          onClick={() => fileInputRef.current?.click()}
        >
          <span className="appearance-label">
            <span className="appearance-title">{title}</span>
            <small>选择本地 .json 主题配置文件并导入到主题库</small>
          </span>
        </PressFeedbackButton>
      </>
    )
  }

  if (title === '导出当前主题') {
    return (
      <PressFeedbackButton
        className="appearance-line"
        aria-label={title}
        onClick={() => {
          const slug = appearance.id.replace(/[^a-z0-9-_]+/gi, '-') || 'theme'
          downloadThemeFile(`spmusic-theme-${slug}.json`, serializeAppearanceTheme(appearance))
          toast.success(`已导出主题“${appearance.name}”`)
        }}
      >
        <span className="appearance-label">
          <span className="appearance-title">{title}</span>
          <small>将当前主题配色、排版和外观参数导出为 .json 文件</small>
        </span>
      </PressFeedbackButton>
    )
  }

  return null
}

export function ThemeCssEditorControl({ onChanged }: { onChanged: () => void }) {
  const { appearance, saveAndApplyAppearance } = useAppearance()
  const [customCss, setCustomCss] = useState(appearance.advanced.customCss)
  const [layoutCss, setLayoutCss] = useState(appearance.experimental.layoutCss)
  const [resourcesText, setResourcesText] = useState(() => JSON.stringify(appearance.experimental.resources, null, 2))
  const [lastId, setLastId] = useState(appearance.id)
  const [error, setError] = useState<string | null>(null)

  if (appearance.id !== lastId) {
    setLastId(appearance.id)
    setCustomCss(appearance.advanced.customCss)
    setLayoutCss(appearance.experimental.layoutCss)
    setResourcesText(JSON.stringify(appearance.experimental.resources, null, 2))
    setError(null)
  }

  const tier = appearance.metadata.tier
  const confirmed = tier === 'standard' || appearance.metadata.riskAcknowledged
  const canEditAdvanced = tier !== 'standard' && confirmed
  const canEditExperimental = tier === 'experimental' && confirmed

  function applyCss() {
    setError(null)
    let parsedResources: AppearanceResource[] = appearance.experimental.resources
    if (canEditExperimental) {
      try {
        const parsed: unknown = JSON.parse(resourcesText || '[]')
        if (!Array.isArray(parsed)) throw new Error('资源列表必须是 JSON 数组')
        parsedResources = parsed as AppearanceResource[]
      } catch (reason: unknown) {
        setError(reason instanceof Error ? reason.message : '资源 JSON 解析失败')
        return
      }
    }
    const next = cloneAppearance(appearance)
    next.advanced.customCss = customCss
    next.experimental.layoutCss = layoutCss
    next.experimental.resources = parsedResources
    next.metadata.capabilities = inferThemeCapabilities(next)
    const validated = deserializeAppearanceTheme(serializeAppearanceTheme(next))
    if (!validated.ok) {
      setError(validated.error ?? '样式校验失败')
      return
    }
    saveAndApplyAppearance(validated.appearance)
    onChanged()
    toast.success(
      validated.warnings.length
        ? `自定义样式已保存（${validated.warnings[0]}）`
        : '自定义样式已保存并生效',
    )
  }

  return (
    <div className="theme-css-native">
      <label className="theme-css-field">
        <span className="appearance-title">自定义 CSS</span>
        <small>使用 @scope 限制在应用内，禁止 javascript: 与 expression()。</small>
        <textarea
          aria-label="自定义 CSS"
          disabled={!canEditAdvanced}
          value={customCss}
          placeholder=".player-shell { /* 在此输入自定义样式 */ }"
          onChange={(event) => setCustomCss(event.target.value)}
        />
      </label>

      {tier === 'experimental' ? (
        <>
          <label className="theme-css-field">
            <span className="appearance-title">实验布局覆盖 CSS</span>
            <small>不加 @scope，可作用于整个窗口表面；仅在实验模式下生效。</small>
            <textarea
              aria-label="实验布局覆盖 CSS"
              disabled={!canEditExperimental}
              value={layoutCss}
              placeholder=".player-stage { /* 实验布局覆盖 */ }"
              onChange={(event) => setLayoutCss(event.target.value)}
            />
          </label>
          <label className="theme-css-field">
            <span className="appearance-title">本地资源声明（JSON）</span>
            <small>最多 32 项；应用仅暴露为 --theme-resource-&lt;id&gt; 变量。</small>
            <textarea
              aria-label="本地资源声明"
              disabled={!canEditExperimental}
              value={resourcesText}
              placeholder={'[{"id":"cover","kind":"image","source":"file:///..."}]'}
              onChange={(event) => setResourcesText(event.target.value)}
            />
          </label>
        </>
      ) : null}

      {error ? <small role="alert">{error}</small> : null}

      <div className="theme-css-actions">
        <button type="button" disabled={!canEditAdvanced} onClick={applyCss}>
          保存并应用样式
        </button>
      </div>
    </div>
  )
}
