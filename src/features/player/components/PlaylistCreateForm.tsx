import { useId } from 'react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Field, FieldError, FieldGroup, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

/** Presentational body of the “新增播放列表” dialog; owners keep state and submit semantics. */
export function PlaylistCreateForm({ name, error, onNameChange, onCancel, onSubmit }: {
  name: string
  error: string | null
  onNameChange: (value: string) => void
  onCancel: () => void
  onSubmit: () => void
}) {
  const nameId = useId()
  return <form className="playlist-add-create" onSubmit={event => { event.preventDefault(); onSubmit() }}>
    <DialogTitle className="playlist-add-create-title">新增播放列表</DialogTitle>
    <FieldGroup className="playlist-add-create-field"><Field data-invalid={Boolean(error)}>
      <FieldLabel className="sr-only" htmlFor={nameId}>播放列表名称</FieldLabel>
      <Input id={nameId} autoFocus value={name} maxLength={120} aria-invalid={Boolean(error)} aria-describedby={error ? nameId + '-error' : undefined} onChange={event => onNameChange(event.target.value)} />
      {error ? <FieldError id={nameId + '-error'}>{error}</FieldError> : null}
    </Field></FieldGroup>
    <DialogDescription className="playlist-add-create-description">选择音轨或其他项目后，使用下方带“播放列表”的 + 图标将音轨添加到媒体库列表</DialogDescription>
    <div className="playlist-add-create-actions"><Button variant="ghost" type="button" onClick={onCancel}>取消</Button><Button variant="outline" type="submit">确定</Button></div>
  </form>
}
