import { useEffect, useRef, useState } from 'react'
import { Grip, LayoutGrid } from 'lucide-react'
import type { Preference } from './settingsPreferences'
import '../styles/player/settings-media.css'

type EditorProps = { item:Preference, value:string, confirm:(value:string)=>void, close:()=>void }
const tokens = (value:string) => value.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean)

export function MediaSummary({item,value}:Pick<EditorProps,'item'|'value'>) {
  if (item.editor === 'color') return <><small>{value}</small><span className="media-color" style={{backgroundColor:value}}/></>
  if (item.editor === 'tokens') return <span className="media-tokens">{tokens(value).map(t=><span key={t}>{t}</span>)}{!value && '- 无 -'}</span>
  return null
}

const categories = ['所有歌曲','文件夹','文件夹层次结构','专辑','艺术家','专辑艺术家','艺术家专辑','流派','年份','作曲家','播放列表','流','队列','书签','最常播放','最高星级','最低评级','最近播放','最近添加','长']
const descriptions:Record<string,string> = {
  专辑艺术家:'按专辑艺术家标签分类',
  艺术家专辑:'以每个艺术家专辑的组合作条件分类成独立的专辑列表',
  书签:'带有歌曲播放位置的播放列表。书签按钮出现在当前曲目菜单。',
}
const defaultList = {order:categories, hidden:['艺术家专辑'], home:'', layout:'列表'}

function Categories({item,value,confirm}:EditorProps) {
  const search = item.title === '搜索分类'
  const [list,setList] = useState<typeof defaultList>(()=>value ? JSON.parse(value) : defaultList)
  const timer = useRef<number | undefined>(undefined)
  const held = useRef(false)
  const cancel = () => window.clearTimeout(timer.current)
  useEffect(()=>cancel,[])
  function move(name:string, to:number) {
    if (to < 0 || to >= list.order.length) return
    const order = list.order.filter(x=>x!==name)
    order.splice(to,0,name)
    setList({...list,order})
  }
  function home(name:string) {
    held.current = true
    setList({...list,home:list.home === name ? '' : name,hidden:list.hidden.filter(x=>x!==name)})
  }
  return <>
    <div className="media-scroll media-categories">
      {!search && <small>长按任意分类切换它为 <LayoutGrid/> 主目录分类：播放控制器 <LayoutGrid/> 按钮的默认分类</small>}
      {list.order.map((name,i)=><div key={name} onDragOver={e=>e.preventDefault()} onDrop={e=>{
        e.preventDefault()
        const source = e.dataTransfer.getData('text/plain')
        if (list.order.includes(source)) move(source,i)
      }}>
        <button className="media-grip" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="Alt + ↑ / ↓ 调整顺序" aria-label={'排序 '+name} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',name)}
          onKeyDown={e=>{if (e.altKey && !e.ctrlKey && !e.shiftKey && !e.metaKey && (e.key==='ArrowUp'||e.key==='ArrowDown')) {
            e.preventDefault()
            const grip = e.currentTarget
            move(name,i+(e.key==='ArrowUp'?-1:1))
            requestAnimationFrame(()=>{ if (grip.isConnected) { grip.focus(); grip.scrollIntoView({block:'nearest'}) } })
          }}}><Grip/></button>
        <button role="checkbox" aria-checked={!list.hidden.includes(name)} onPointerDown={e=>{
          held.current=false
          if (!search && e.button===0) timer.current=window.setTimeout(()=>home(name),500)
        }} onPointerUp={cancel} onPointerLeave={cancel} onPointerCancel={cancel}
          onClick={e=>{
            if (held.current && e.detail) {held.current=false;return}
            const hide = !list.hidden.includes(name)
            setList({...list,home:list.home===name?'':list.home,hidden:hide?[...list.hidden,name]:list.hidden.filter(x=>x!==name)})
          }}>{name}{list.home===name && <LayoutGrid/>}</button>
        {descriptions[name] && <small>{descriptions[name]}</small>}
      </div>)}
      {!search && <><small>查看方式</small>
        <section role="radiogroup" aria-label="查看方式">{['网格 - 小','网格','列表 - 极小','列表'].map(layout=>
          <button key={layout} role="radio" aria-checked={layout===list.layout} onClick={()=>setList({...list,layout})}>{layout}</button>)}</section></>}
    </div>
    <footer><button onClick={()=>confirm(JSON.stringify(list)===JSON.stringify(defaultList)?'':JSON.stringify(list))}>关闭</button></footer>
  </>
}

function ExportList({value,confirm,close}:EditorProps) {
  const [options,setOptions] = useState<{folder:string,include:boolean}>(()=>value?JSON.parse(value):{folder:'SPMusic/Playlists',include:false})
  const [editing,setEditing]=useState(false)
  return <>
    <div className="media-scroll media-export">
      <p>SPMusic 导出的播放列表为 M3U8 格式。<br/><br/>播放列表将被导出到文件夹：<br/>{options.folder}<br/><br/>M3U8 格式播放列表不支持 CUE 曲目 - 所以它们会被导出为源（大）文件。<br/><br/>如果目标文件夹在音乐文件夹中，那么导出的 .m3u8 播放列表可能显示在播放列表分类中</p>
      <button role="checkbox" aria-checked={options.include} onClick={()=>setOptions({...options,include:!options.include})}>同时导出以文件形式存储的播放列表</button>
    </div>
    {editing && <input aria-label="目标文件夹" autoFocus value={options.folder} onChange={e=>setOptions({...options,folder:e.target.value})}/>}
    <button className="media-action" disabled={!options.folder.trim()} onClick={()=>confirm(JSON.stringify(options))}>导出</button>
    <button className="media-action" onClick={()=>setEditing(!editing)}>{editing?'确定':'目标文件夹'}</button>
    <button className="media-action" onClick={close}>取消</button>
  </>
}

export function MediaEditor(props:EditorProps) {
  const {item,value,confirm,close}=props
  const [text,setText] = useState(value)
  if (item.editor==='categories') return <Categories {...props}/>
  if (item.editor==='export') return <ExportList {...props}/>
  const color=item.editor==='color'
  const valid=!color || /^#[0-9a-f]{6}$/i.test(text)
  return <>
    {color && <input className="media-picker" type="color" aria-label="选取颜色" value={valid?text:value} onChange={e=>setText(e.target.value)}/>}
    <input aria-label={item.title} placeholder={color?'#000000':'多项用逗号分隔'} value={text} onChange={e=>setText(e.target.value)}/>
    <footer><button onClick={close}>取消</button><button disabled={!valid} onClick={()=>confirm(color?text.toUpperCase():[...new Set(tokens(text))].join(', '))}>确定</button></footer>
  </>
}
