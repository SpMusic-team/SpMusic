import { choice, dialog, heading, hint, link, reset, toggle, type Preference, type PreviewValues } from './settingsPreferences'

export const fade = '交叉淡入淡出、淡入淡出与无间隙'
export const gain = '播放增益（RG）'
export const chain = '64-bit 音频输出链路'
export const perfect = '极致比特完美'
export const followRate = '跟随音轨采样率'
export const remaster = 'DSD 重制'
export const outputAdvanced = '音频输出高级选项'
export const drivers: Record<string, string> = {
  系统默认:'自动', 有线耳机:'自动', 扬声器:'自动', 蓝牙:'自动', 'USB DAC':'自动', 其他输出设备:'自动',
}
export const devices = Object.keys(drivers)
export const driverFor = (device: string, values: PreviewValues) => String(values[device + '/输出驱动'] ?? drivers[device])

const custom = (title: string, target?: string): Preference => ({ kind: 'audio', title, target })
const action = (title: string, message: string, description?: string): Preference => ({ ...dialog(title, description), message })
const select = (title: string, options: string[], initial = options[0]): Preference => ({ ...dialog(title), options, initial })
function slider(title: string, initial: number, min: number, max: number, step: number, description?: string, unit = 'ms'): Preference {
  return { kind: 'range', title, description, initial, range: [min,max,step,'','',unit] }
}
function knob(title: string, initial: number, min: number, max: number, step: number, unit = 'dB', description?: string): Preference {
  return { ...slider(title, initial, min, max, step, description, unit), kind: 'knob' }
}
const restoreEq = action('恢复均衡器预设','内置和 AutoEq 均衡器预设将会恢复成默认状态','内置和 AutoEq 均衡器预设将会恢复成默认状态')
const override = '。输出驱动可以覆盖本设定'
const chainDescription = '启用从解码器到输出端的 64-bit 浮点音频处理链路'
const perfectDescription = '从解码器直接传送至输出端。DSD 音轨启用 DSD 输出。无均衡器、无 DSP、无软件音量控制'
const dither = ['无抖动（最快）','矩形抖动（快）','三角抖动（快）','三角高通滤波抖动（快）','F加权降噪抖动（慢）','修改过的e加权降噪抖动（慢）','改进的e加权降噪抖动（慢）','柴田降噪抖动（慢）','低柴田降噪抖动（慢）']
const root = [
  dialog('音频信息','预览音频处理链与设备配置'),
  link(fade,'交叉淡入淡出选项、淡入淡出类型与时长、无间隙'),
  link(gain,'启用播放增益、设置来源、前置放大器值'),
    link('系统媒体控制','通话和锁定时的播放行为'),link('启动与恢复'),
  link('均衡器','均衡器设置、频段数量、频率'),
  link('重采样','重采样/抖动 设置'),
    link('音频输出','输出设备、驱动、采样率和缓冲区'),
  link('比特完美','64位音频处理链路，极致比特完美'),
  link('高级选项','音量步长、重置均衡器/混响预设'),
]

export const audioPages: Record<string, Preference[]> = {
  音频: root,
  [fade]: [
    choice('自动前进淡入淡出',['无淡入淡出','为所有歌曲应用交叉淡入淡出 (除了CUE列表歌曲)','交叉淡入淡出所有歌曲','交叉淡入淡出歌曲'],0,'当歌曲自动切换时应用'),
    { ...choice('手动改变音轨时淡入淡出',['无淡入淡出','短时交叉渐隐','交叉淡入淡出'],1,'当歌曲手动切换时应用'), supplemental: override },
    hint('极致比特完美模式会禁用所有淡入淡出效果\n\n在采样率不同的轨道间切换时，不会应用淡入淡出效果'),
    toggle('播放/暂停/停止时淡入淡出',undefined,true),
    toggle('调整播放进度时启用淡入淡出效果',undefined,true),
    { ...slider('预先加载无间隙音轨',0,0,5000,100,'增加（到正常或更多）以改善无间隙播放在慢速存储上的表现'), range: [0,5000,100,'无','更多','ms'] },
    hint('采样率不同的音轨可能无法实现无缝拼接'),
    slider('音轨间静音',0,0,5000,100,'应用到所有音轨除了 CUE 音轨。已播放时间可能会超过音轨时长。'),
    slider('交叉淡入淡出的长度',5000,100,15000,50),
    slider('短时手动交叉淡入淡出长度',400,10,1000,10),
    slider('播放/暂停/停止 时的淡入淡出长度',400,10,1000,1),
    slider('调整歌曲进度时的淡入淡出长度',100,10,500,1),reset,
  ],
  [gain]: [
    choice('播放增益',['不应用','应用增益','应用增益/根据峰值防止削波失真']),
    choice('来源',['专辑','音轨']),
    knob('RG前置放大器',0,-16,16,.1),knob('无增益信息使用前置放大器',0,-16,16,.1),reset,
  ],
  均衡器: [
    hint('根据加载的预设，均衡器可以处于图形或参数模式\n\n预设列表有图形和参数过滤器（都可以激活）\n\n🎚 图形模式简单易用，提供5-32个预设频段\n\n⠿ 参数模式是一种高级均衡器模式，每个频段均需手动添加和配置'),
    link('图形均衡器频段','设置频段数量，配置频率'),link('音调','设置低音、高音的频率和Q值'),
    choice('均衡器值',['隐藏','分贝','%'],1),choice('音调值',['隐藏','分贝','%'],2),
    toggle('自动保存','自动保存当前预设',true),
    toggle('平滑 均衡器/音调 增益','自动减少均衡器/音调频段增益到接近最大音量以避免过载',true),
    toggle('推荐 AutoEq 预设','为已连接的蓝牙/USB 设备显示分配 AutoEq 预设的建议',true),
    action('重置已禁用的 AutoEq 建议','为所有设备提供的 AutoEq 预设建议将重新显示'),
    knob('前级预留余量',-6,-10,0,.5,'dB'),
    {...dialog('导出均衡器预设'),panel:'presetExport'},
    action('导入 AutoEq 预设','从包含整个 AutoEq 压缩项目（包括 AutoEq/文件夹）的 zip 文件导入预设\n\n导入的预设将覆盖已有 AutoEq 预设中的同名预设','从 zip 文件导入预设'),restoreEq,reset,
  ],
  图形均衡器频段: [
    choice('频段数量',['5','8','10','12','15','16','24','31','32'],2),toggle('自定义频段'),
    slider('自定义频段数量',10,5,32,1,undefined,''),slider('起始频率',20,5,200,1,undefined,' Hz'),slider('结束频率',16000,14000,20000,500,undefined,' Hz'),reset,
  ],
  音调: [
    heading('低音'),knob('低音频率',90,20,500,1,' Hz'),knob('低音 Q',.8,.1,3,.01,''),
    heading('高音'),knob('高音频率',10000,1000,20000,100,' Hz'),knob('高音 Q',.6,.1,3,.01,''),reset,
  ],
  重采样: [
    { ...hint('启用 比特完美 选项，可避免或尽量减少重采样\n\n仅在使用了相应的 SPMusic 重采样阶段时，重采样选项才会生效'), target:'比特完美' },
    choice('重采样类型',['软件重采样','SoX重采样']),
    knob('重采样频率截止比率',97,80,99,.1,'%'),{ ...select('抖动',dither), supplemental:override },reset,
  ],
  音频输出: [
    hint('仅预览配置，实际播放设备与驱动保持不变。'),
    select('输出设备',['跟随系统默认',...devices.slice(1)]),
    ...devices.map(name => ({ ...link(name), device:true })),heading('其他'),{...link('高级选项'),target:outputAdvanced},reset,
  ],
  [outputAdvanced]: [
    toggle('连接新设备时自动切换'),choice('设备断开时',['暂停播放','切回系统默认']),
    link('音频输出检测日志'),reset,
  ],
  音频输出检测日志: [hint('尚无设备检测记录')],
  比特完美: [
    hint('此处为全局配置预览，可在每个输出设备中单独覆盖。'),
    toggle(chain,chainDescription),custom('64-bit 输出',chain),
    hint('64-bit 浮点格式对任何采样格式均完全透明，无任何位数据丢失\n\n增加功耗。均衡器和 DSP 切换至 64-bit 模式。'),
    toggle(followRate),custom('采样率输出',followRate),
    hint('在跟随音轨模式下，SPMusic 会尝试将音轨采样率匹配为允许列表中设备支持的采样率，或者将其上采样至下一个更高且受支持的允许采样率'),
    toggle(remaster,'PCM 重制为 DSD'),custom('DSD 输出',remaster),
    hint('支持播放任意格式（包括 DSD），在 PCM 域进行 DSP 处理，并重新转换为 DSD 格式输出'),
    toggle(perfect,perfectDescription),custom('极致输出',perfect),
    hint('适用于具备硬件音量控制功能的 DAP 和 USB-DAC\n\n对于采样率不受输出设备支持或不符合其他用户设置的音轨，SPMusic 仍可能会对其进行转换或重采样\n\n如果支持或允许，DSD 比特流将直接发送至输出端'),reset,
  ],
  高级选项: [
    heading('音量'),choice('音量调节步长',['1%','2%','5%','10%'],2),
    toggle('音量面板'),toggle('根据音量暂停/恢复','静音时暂停，恢复音量时继续播放'),link('全局快捷键'),heading('其他'),
    knob('声道解码器额外增益',3,-10,10,1,'dB','应用于Tracker格式的额外增益，例如 .mod, *.s3c, *.xm, *.it'),
    knob('Tracker 解码器立体声分离',100,0,200,10,'%'),
    choice('Tracker 解码器插值',['默认','无','线性','三次','Sinc（8 抽头）'],0,'Tracker 格式的采样插值'),
    restoreEq,action('恢复混响预设','内置混响预设将会恢复成默认值','内置混响预设将会恢复成默认值'),reset,
  ],
}

const rates = ['44.1','48','88.2','96','176.4','192','352.8','384','705.6','768']
const dsdRates = ['64','128','256','512','1024'].flatMap(n => ['DSD'+n,'DSD'+n+'x48'])
const outputModes = ['自动','启用','禁用']
const desktopDrivers = /Linux/i.test(globalThis.navigator?.userAgent ?? '')
  ? ['自动','PipeWire','PulseAudio','ALSA','JACK']
  : ['自动','WASAPI 共享','WASAPI 独占','ASIO','DirectSound']

export function deviceRows(device: string, values: PreviewValues) {
  const driver = driverFor(device,values)
  const usb = device === 'USB DAC'
  const allowed = usb ? [...rates,...dsdRates] : rates
  const rows:Preference[] = [
    hint('仅预览设备参数，切换驱动后可分别调整。'),
    choice('输出驱动',desktopDrivers),
    choice('采样率',['自动','跟随音轨',...rates.map(r=>r+' kHz')]),
    {...choice('允许的采样率',allowed),initial:allowed.join('|'),description:'选择跟随音轨后可调整。PCM 单位为 kHz，至少保留一项。',disabled:values[device+'/采样率']!=='跟随音轨'},
    {...toggle('基准速率同步缩放'),disabled:values[device+'/采样率']!=='跟随音轨'},choice('采样位数',['自动','16 bit','24 bit','32 bit','32 位浮点']),
    choice(chain,outputModes,0,chainDescription),choice(perfect,outputModes,0,perfectDescription),
  ]
  if (usb) rows.push(
    choice(remaster,outputModes),toggle('允许 DSD DoP',undefined,true),toggle('优先选择 DSD Raw'),
    choice('音量类型',['自动/硬件','软件']),...['同步硬件音量','释放时恢复硬件音量'].map(title=>({...toggle(title),disabled:values[device+'/音量类型']==='软件'})),
    {...toggle('暂停时释放独占设备',undefined,true),disabled:!['WASAPI 独占','ASIO','ALSA'].includes(driver)},
  )
  rows.push(select('缓冲区大小',['自动','低延迟','普通','大','超大']),
    slider('重新配置延迟',0,0,1000,10),slider('可视化、歌词时延',0,0,2500,10),
    toggle('禁用 均衡器/音调 效果'),link('均衡器'),reset)
  // Keep the device selector separate from the per-driver preview values.
  return rows.map(row => row.title === '输出驱动' ? {...row,initial:drivers[device]} : {...row,id:device+'/'+driver+'/'+row.title})
}

export function outputValues(device: string, values: PreviewValues): PreviewValues {
  const prefix = device+'/'+driverFor(device,values)+'/'
  const result: PreviewValues = {}
  for (const [key,value] of Object.entries(values)) {
    if (key.startsWith(prefix)) result[device+'/'+key.slice(prefix.length)] = value
  }
  return { ...values, ...result }
}

export function audioParent(name: string) {
  if (name === '图形均衡器频段' || name === '音调') return '均衡器'
  if (name === '音频输出检测日志') return outputAdvanced
  if (devices.includes(name) || name === outputAdvanced) return '音频输出'
  return '音频'
}
for (const device of devices) audioPages[device] = deviceRows(device,{})
