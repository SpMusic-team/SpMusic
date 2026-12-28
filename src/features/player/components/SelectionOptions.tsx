import type { CSSProperties } from 'react'
import type { Menu } from '../hooks/useInsertionMenu'
import { Check } from 'lucide-react'
import { toast } from 'sonner'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import insertStart from '@/assets/selection-panel/playlist-add/insert-start.svg'
import insertEnd from '@/assets/selection-panel/playlist-add/insert-end.svg'
import insertRandom from '@/assets/selection-panel/playlist-add/insert-random.svg'
import { readPosition, writePosition } from '../model/selectionActions'
import { SelectionIcon } from './PlaylistSongDialogs'
import '../styles/player/selection-options.css'

const positions = [
  ['start', '在开头插入', insertStart],
  ['end', '添加到末尾', insertEnd],
  ['random', '随机', insertRandom],
] as const

export function SelectionOptions({ menu, close, still }: { menu?: Menu; close: () => void; still: boolean }) {
  return <Dialog open={!!menu} onOpenChange={value => { if (!value) close() }}>
    <DialogContent className="selection-options" aria-describedby={undefined} data-still={still || undefined}
      style={{ '--menu-x': menu?.x + 'px', '--menu-y': menu?.y + 'px' } as CSSProperties} showCloseButton={false}>
      <DialogTitle className="sr-only">{menu?.tool}插入位置</DialogTitle>
      {menu && positions.map(([id, label, icon]) => id === 'start' && menu.tool !== '播放列表' ? null :
        <Button key={id} variant="ghost" aria-pressed={readPosition(menu.tool) === id} onClick={() => {
          try { writePosition(menu.tool, id); close() } catch { toast.error('无法保存插入位置') }
        }}>
          <SelectionIcon source={icon} size={25} />{label}{readPosition(menu.tool) === id && <Check size={18} />}
        </Button>)}
    </DialogContent>
  </Dialog>
}
