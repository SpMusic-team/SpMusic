import { defaultLyricsSearch } from '../services/networkSettings'
import { choice, dialog, heading, hint, link, note, radio, reset, toggle, type Preference } from './settingsPreferences'

const lyricsOptions = ['已禁用', '当本地歌词可用', '总是']
const lyricsButton = { ...choice('歌词按钮', lyricsOptions, 1, '按钮在主屏幕/封面上'), id: 'lyricsButton' }
const trackActions = ['已禁用', '艺术家', '专辑', '文件夹', '流派']
const layoutHint = '适用于替代布局、完整封面和融合布局'
const visibility = '您可能还想调整背景以便按钮和标签始终可见'
export const languages = ['自动','العربية','বাংলা','Bahasa Indonesia','Čeština','中文(简体)','中文(繁體)','Dansk','Deutsch','English','Español','فارسی','Français','Ελληνικά','עברית','हिन्दी','Italiano','Limba română','Magyar','Nederlands','日本語','한국어','Polski','Português brasileiro','Русский','Slovenčina','Српски','ไทย','Tiếng Việt','Türkçe','Українська мова']
export const layouts = [
  '音轨文本和按键显示于封面上。最适用于小或宽的屏幕',
  '音轨标签文本移动到封面下方，让封面上的按钮更小并且变淡',
  '将所有音轨标题和按钮移动至封面的下方。适用于窄窗口',
]

export const appearancePages: Record<string, Preference[]> = {
  外观: [
    link('皮肤', '改变 SPMusic 的视觉主题。调整皮肤选项（比如调整曲目和分类切换按钮、静态进度条等）'),
    choice('主题模式', ['跟随系统', '亮色', '暗色'], 0, '切换应用与设置界面的亮色、暗色或跟随系统模式'),
    choice('设置字体', ['默认', '备选字体', '粗体', '粗体+'], 2),
    heading('常规'), link('播放器界面'), link('歌词'), link('通知'),
    note('点击此处来列出更多的界面选项，如：标题显示文件名、显示音轨号等'),
    heading('其他'), { ...dialog('语言'), initial: '自动' },
    choice('窗口布局',['自动','窄窗口','宽窗口']),
    choice('动画', ['已禁用', '快', '默认'], 2, '尽可能禁用/启用或更改 UI 动画速度'),
    { kind: 'range', title: '界面缩放', initial: 100, range: [75,150,5,'更小','更大','%'] },
    link('启动页面'),toggle('全屏时隐藏标题栏'),link('防止显示器休眠'),
    { kind: 'range', title: '主菜单中显示设置', initial: 5, range: [0,10,1,'已禁用','最大',''] }, reset,
  ],
  皮肤: [
    {kind:'desktop',title:'主题预设'},
    link('主题管理','自定义颜色、字体、图标包、圆角与 CSS，支持导入与导出'),
    radio('布局', ['默认','备选界面布局','完整封面'], 1),
    { ...toggle('融合'), extra: '将无边框封面平滑融入背景\n仅在窄窗口时应用\n使用背景选项调整背景虚化和颜色' },
    { ...toggle('融合列表'), extra: '将列表头部图片平滑融入背景\n使用背景选项调整背景虚化和颜色' },
    note('使用播放器界面和歌词选项来隐藏或显示菜单、歌词和星级'),
    { ...choice('音轨标题', ['默认','居中']), extra: '居中\n' + layoutHint },
    { ...choice('文本背景', ['已启用','隐藏']), extra: '隐藏\n' + layoutHint + '\n应用于主屏幕\n' + visibility },
    { ...choice('播放按钮背景', ['已启用','隐藏']), extra: '隐藏\n' + visibility },
    choice('从封面提取强调色', ['已禁用','更明显','更不明显'], 1),
    choice('字体', ['默认','备选字体','粗体'], 2),
    choice('圆角', ['圆滑度更高','圆滑度更低']),
    choice('进度条样式', ['默认','静态进度条','简化版进度条（带曲目和分类切换按钮）']),
    toggle('显示曲目和分类切换按钮', '显示曲目切换与分类切换按钮。在简化版进度条上本功能将强制启用', true),
    choice('旋钮高亮', ['无','单色','彩色'], 2),
    choice('均衡器图形模式曲线', ['单色','彩色'], 1),
    choice('播放控制器背景',['默认','半透明','无背景']),reset,
  ],
  主题管理: [
    {kind:'desktop',title:'主题工作室'},
  ],
  播放器界面: [
    link('皮肤','调整进度条样式、曲目和分类切换按钮'),
    toggle('专辑封面动画', '切换音轨时显示动画，此选项同时适用于底部栏', true),
    toggle('长文本动画显示', '较长的曲目标题、专辑与艺术家文本将动画显示', true),
    toggle('在所有地方动画显示长文本', '在列表和迷你播放器中也动画显示长音轨标签'),
    heading('播放器屏幕按钮'),
    hint('选择封面下方的播放按钮，按窗口宽度自动排列'),
    dialog('自定义播放按钮'),
    toggle('紧凑间距'),toggle('锁定按钮布局'),dialog('恢复按钮布局'),
    heading('其他按钮'),
    choice('评价类型', ['已禁用','顶/踩','5 星级总分评价','5 星（仅菜单和列表）'], 1),
    note('滑动星星进行评价。点击某个星星立刻设置对应的星级。长按切换 5 星或 0 星'),
    choice('菜单按钮', ['已禁用','已启用'], 1, '可以通过长按专辑封面打开菜单'),
    choice('长按菜单按钮', ['已禁用','删除','添加至播放列表','信息/标签','专辑封面','艺术家','专辑','文件夹','流派','分享','赞','不喜欢'], 0, '长按音轨菜单按钮的操作'),
    lyricsButton,
    choice('第二行点击', trackActions, 0, '处理第二个音轨文本行上的点击'),
    choice('第二行长按', trackActions, 1, '处理第二个音轨文本行上的长按'),
    hint('音轨计数器可以通过播放器界面按钮自定义'),
    toggle('<< 按钮重放当前音轨', '单击时重放音轨，双击时切换上一曲。包括线控、蓝牙按键和系统媒体控制中的按钮'),
    note('在主屏幕上长按已播放时间（位于播放按钮左侧）可以回到曲目开头。'),
    link('长音轨前后跳转 10 秒'),
    toggle('导航至文件夹', '音轨菜单 / 文件夹按钮将把导航至文件夹层次替换为导航至文件夹分类'), reset,
  ],
  歌词: [
    choice('歌词向上划动', lyricsOptions, 2, '在主屏幕或封面上做划动动作'),
    lyricsButton,choice('音轨菜单中的歌词',['打开歌词界面','浏览器搜索']),link('防止显示器休眠'),
    { kind: 'range', title: '歌词时间偏移', description: '除了偏移标签外，还应用于同步歌词', initial: 0, range: [-5000,5000,50,'-5000','5000','ms'], extra: '正值使歌词文字更早出现\n\n负值使歌词文字更迟出现\n\n也应用于每个输出的可视化/歌词延迟' },
    choice('歌词大小', ['小字体','默认','大字体'], 1),
    hint('优先读取曲目标签或本地 LRC 文件'),
    choice('未找到歌词时',['不处理','用默认浏览器搜索','自定义搜索网址']),
    { ...dialog('自定义网址', '使用 HTTPS，%TITLE% 代表歌名，%ARTIST% 代表艺人'), initial: defaultLyricsSearch },
    heading('扫描器'), dialog('重新扫描歌词标签', '强制重新扫描可能包含歌词标签的音轨，包含SYLT'),
    toggle('扫描 LRC 文件', '如果开启，SPMusic 在音乐文件夹搜索 LRC 文件，通过 LRC 文件的标签、名字和文件夹进行匹配', true),
    toggle('总是使用 UTF-8', '如果关闭，标签编码设置将使用非 Unicode 文件', true), reset,
  ],
  通知: [
    toggle('切歌时显示系统通知'),toggle('通知显示封面',undefined,true),
    choice('点击通知打开',['播放器','当前播放列表']),link('系统媒体控制'),reset,
  ],
}
