import { isTauri } from '@tauri-apps/api/core'
import { APP_DISPLAY_VERSION } from '../services/appUpdater'
import { choice, dialog, heading, hint, link, note, reset, toggle, type Preference, type PreviewValues } from './settingsPreferences'

const isWindows = /Windows/i.test(globalThis.navigator?.userAgent ?? '')
const nonWindowsDesktop = isTauri() && !isWindows
const winOnly = (item: Preference): Preference => (nonWindowsDesktop ? { ...item, disabled: true } : item)

export const rootActions: Preference[] = [
  link('技术支持','常见问题、诊断日志'),
  {...dialog('导出设置/数据'),panel:'backup'},
  {...dialog('导入设置/数据'),panel:'restore'},
]
export const headsetPages: Record<string,Preference[]> = {
  耳机与设备: [
    ...(!isWindows ? [hint('耳机与设备控制目前仅支持 Windows。')] : []),
    heading('设备连接'),
    winOnly(toggle('连接有线耳机时恢复','仅恢复因断开设备而暂停的播放')),
    winOnly(toggle('连接蓝牙耳机时恢复','仅恢复因断开设备而暂停的播放')),
    winOnly(toggle('耳机断开时暂停','耳机、蓝牙或 USB DAC 断开时暂停播放',true)),
    winOnly(toggle('USB DAC 连接时暂停','避免切换设备时音量突然变化',true)),
    link('音频输出','选择输出设备和驱动'),
    heading('媒体键'),
    winOnly(toggle('严格区分播放和暂停','收到明确的播放或暂停命令时，不切换到相反状态',true)),
    winOnly({kind:'range',title:'忽略蓝牙命令',description:'蓝牙音频接入后暂时忽略系统播放命令',initial:1,range:[0,20,1,'0','20',' 秒']}),
    winOnly(toggle('忽略重复/随机','忽略设备发送的重复和随机播放命令')),
    winOnly(toggle('媒体键操作提示音')),link('最近处理的命令'),reset,
  ],
  最近处理的命令:[note('暂无媒体键记录')],
}

export const networkPages: Record<string,Preference[]> = {
  网络与串流: [
    heading('网络播放'),
    {kind:'range',title:'网络串流超时',initial:30,range:[0,60,1,'不限','60 秒',' 秒'],description:'连接和读取超时，设为 0 时不限。下次连接生效'},
    {kind:'range',title:'网络流缓冲区',initial:1,range:[.5,4,.01,'0.50 MB','4.00 MB',' MB'],description:'增大缓冲区可减少卡顿，也会占用更多内存。下次连接生效'},
    link('封面自动下载','设置封面和艺术家图片的下载偏好'),
    link('未找到歌词时','在无歌词页面点击搜索，使用 Google 或自定义网址'),
    heading('在线服务'),
    choice('播放记录同步',['关闭','Last.fm','Libre.fm'],0,'授权后提交本地歌曲的歌名、艺人、专辑、时长和播放时间。关闭后停止提交，保留授权'),
    choice('同步门槛',['播放一半','播放 4 分钟','先达到任一条件'],2),
    heading('高级'),
    {...dialog('串流请求标识','User Agent，留空使用 SpMusic/0.1。下次连接生效'),panel:'text'},
    reset,
  ],
}
export const changelog:Preference = {...dialog('版本 / 更新日志',`SPMusic 桌面版 · ${APP_DISPLAY_VERSION}`),caption:'更新日志',panel:'changes'}
export const aboutPages:Record<string,Preference[]> = {
  关于:[note('SPMusic'),changelog,link('开源许可'),link('技术支持')],
  开源许可:[note('MIT License')],
}
export const supportPages:Record<string,Preference[]> = {
  技术支持:[
    link('常见问题'),{...dialog('导出诊断日志','预览可包含的诊断内容'),panel:'logs'},
  ],
  常见问题:[
    hint('找不到歌曲？请在媒体库中检查已选择的音乐文件夹和访问状态。'),
    link('媒体库','选择音乐文件夹并检查目录访问状态'),hint('想在关闭窗口后继续播放？在关闭窗口时选择最小化到托盘。'),
    link('关闭窗口时'),link('全局快捷键'),link('音频输出'),
  ],
}
export const additionalPages = {...headsetPages,...networkPages,...aboutPages,...supportPages}

export function dependentSetting(page:string,title:string,values:PreviewValues) {
  switch (page) {
    case '耳机与设备':
      return ['严格区分播放和暂停','忽略蓝牙命令','忽略重复/随机','媒体键操作提示音'].includes(title) && values['系统媒体控制/响应媒体键']===false
    case '系统媒体控制':
      if (title==='发送专辑封面') return values['系统媒体控制/发送歌曲信息']===false
      if (title==='解锁后继续播放') return !values['系统媒体控制/锁定电脑时暂停']
      return title==='通话时音量' && values['系统媒体控制/通话期间']!=='降低音量'
    case '手势操作':
      return title==='长按菜单按钮' && values['手势操作/显示菜单按钮']===false
    case '启动与恢复':
      return title==='等待存储就绪' && !values['启动与恢复/启动时恢复播放']
    case '网络与串流':
      return title==='同步门槛' && (!values['网络与串流/播放记录同步'] || values['网络与串流/播放记录同步']==='关闭')
    case '专辑封面':
      return ['下载专辑封面','下载艺术家图像','高分辨率'].includes(title) && values['专辑封面/封面自动下载']==='关闭'
    case '通知':
      return ['通知显示封面','点击通知打开'].includes(title) && !values['通知/切歌时显示系统通知']
    case '歌词':
      return title==='自定义网址' && values['歌词/未找到歌词时']!=='自定义搜索网址'
    case '扫描器':
      return title==='批量变更等待时间' && values['扫描器/监视音乐文件夹变化']===false
    default: return false
  }
}
