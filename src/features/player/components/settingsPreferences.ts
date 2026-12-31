// Display data for the settings preview. Values stay local to the open settings window.
export type Preference = {
  title: string
  kind: 'desktop' | 'heading' | 'note' | 'hint' | 'link' | 'toggle' | 'choice' | 'range' | 'dialog' | 'radio' | 'knob' | 'audio' | 'warning' | 'scan'
  description?: string
  extra?: string
  options?: string[]
  initial?: string | number | boolean
  valuePrefix?: string
  range?: [number, number, number, string, string, string]
  id?: string
  disabled?: boolean
  target?: string
  action?: string
  experimental?: boolean
  panel?: 'backup' | 'restore' | 'text' | 'logs' | 'changes' | 'presetExport' | 'update'
  editor?: 'categories' | 'export' | 'tokens' | 'color'
  message?: string
  caption?: string
  device?: boolean
  supplemental?: string
}

export const heading = (title: string): Preference => ({ kind: 'heading', title })
export const hint = (title: string): Preference => ({ kind: 'hint', title })
export const note = (title: string): Preference => ({ kind: 'note', title })
export const link = (title: string, description?: string): Preference => ({ kind: 'link', title, description })
export const dialog = (title: string, description?: string): Preference => ({ kind: 'dialog', title, description })
export const toggle = (title: string, description?: string, initial = false): Preference => ({ kind: 'toggle', title, description, initial })
export function choice(title: string, options: string[], selected = 0, description?: string): Preference {
  return { kind: 'choice', title, options, initial: options[selected], description }
}
export const radio = (title: string, options: string[], selected = 0): Preference => ({ kind: 'radio', title, options, initial: options[selected] })
export const reset = dialog('恢复默认值')
export type Value = string | number | boolean
export type PreviewValues = Record<string, Value>
