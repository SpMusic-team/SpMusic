import { isTauri } from '@tauri-apps/api/core'
import { choice, dialog, heading, hint, link, reset, toggle, type Preference, type PreviewValues } from './settingsPreferences'

const isWindows = /Windows/i.test(globalThis.navigator?.userAgent ?? '')
const nonWindowsDesktop = isTauri() && !isWindows
const winOnly = (item: Preference): Preference => (nonWindowsDesktop ? { ...item, disabled: true } : item)

export const fade = '交叉淡入淡出、淡入淡出与无间隙'
export const gain = '播放增益（RG）'
export const perfect = '极致比特完美'
export const followRate = '跟随音轨采样率'
export const outputAdvanced = '音频输出高级选项'
export const drivers: Record<string, string> = {
  系统默认:'自动', 有线耳机:'自动', 扬声器:'自动', 蓝牙:'自动', 'USB DAC':'自动', 其他输出设备:'自动',
}
export const devices = Object.keys(drivers)
export const driverFor = (device: string, values: PreviewValues) => String(values[device + '/输出驱动'] ?? drivers[device])

const custom = (title: string, target?: string): Preference => ({ kind: 'audio', title, target })
const action = (title: string, message: string, description?: string): Preference => ({ ...dialog(title, description), message, action:title.startsWith('恢复')?'恢复预设':undefined })
const select = (title: string, options: string[], initial = options[0]): Preference => ({ ...dialog(title), options, initial })
function slider(title: string, initial: number, min: number, max: number, step: number, description?: string, unit = 'ms'): Preference {
  return { kind: 'range', title, description, initial, range: [min,max,step,'','',unit] }
}
function knob(title: string, initial: number, min: number, max: number, step: number, unit = 'dB', description?: string): Preference {
  return { ...slider(title, initial, min, max, step, description, unit), kind: 'knob' }
}
const restoreEq = action('恢复均衡器预设','清除导入的 AutoEq 预设并恢复内置曲线，保留个人预设','内置和 AutoEq 均衡器预设将会恢复成默认状态')
const perfectDescription = '仅 Windows · WASAPI 独占或 ASIO。先调低硬件音量，再将播放器设为 100%。不支持原格式时停止播放。'
const dither = ['无抖动（最快）','矩形抖动（快）','三角抖动（快）','三角高通滤波抖动（快）']
const root = [
  dialog('音频信息','查看实际输出记录与设备配置'),
  link(fade,'交叉淡入淡出选项、淡入淡出类型与时长、无间隙'),
  link(gain,'启用播放增益、设置来源、前置放大器值'),
  link('均衡器','均衡器设置、频段数量、频率'),
  link('重采样','重采样/抖动 设置'),
  link('音频输出','输出设备、驱动、采样率和缓冲区'),
  link('比特完美','WASAPI 独占、原始采样率与验证范围'),
  link('音量与重置','音量步长、音量面板与恢复混响预设'),
]

export const audioPages: Record<string, Preference[]> = {
  音频: root,
  [fade]: [
    toggle('采样级无缝播放','独占顺序播放时提前解码下一首。同采样率、位深和传输模式的本地音轨共用输出流。',true),
    choice('自动前进淡入淡出',['无淡入淡出','为所有歌曲应用交叉淡入淡出 (除了CUE列表歌曲)','交叉淡入淡出所有歌曲'],0,'当歌曲自动切换时应用'),
    { ...choice('手动改变音轨时淡入淡出',['无淡入淡出','短时交叉渐隐','交叉淡入淡出'],1,'当歌曲手动切换时应用'), supplemental: '。独占输出不应用淡入淡出' },
    hint('极致比特完美模式会禁用所有淡入淡出效果。共享输出会先转换到同一输出采样率。'),
    toggle('播放/暂停/停止时淡入淡出',undefined,true),
    toggle('调整播放进度时启用淡入淡出效果',undefined,true),
    { ...slider('预先加载无间隙音轨',0,0,5000,100,'共享模式按顺序预读下一首的开头，减少慢速存储等待，无法保证采样级无缝。'), range: [0,5000,100,'无','更多','ms'] },
    hint('采样率不同的音轨可能无法实现无缝拼接'),
    slider('音轨间静音',0,0,5000,100,'自动切换时优先于交叉淡入淡出，CUE 分轨与独占输出除外。'),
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
    toggle('平滑 均衡器/音调 增益','音量超过 80% 后逐渐降低正增益，满音量时正增益为零',false),

    toggle('推荐 AutoEq 预设','打开均衡器设置时，按已绑定设备名称匹配本机预设。',true),
    {...action('重置已禁用的 AutoEq 建议','允许重新显示所有设备的建议。'),action:'重置建议'},
    knob('前级预留余量',0,-10,0,.5,'dB'),
    {...dialog('导出均衡器预设'),panel:'presetExport'},
    action('导入 AutoEq 预设','选择 AutoEq 的 ParametricEQ.txt 或已导出的 JSON 文件\n\n导入的预设将覆盖已有 AutoEq 预设中的同名预设','从 TXT 或 JSON 文件导入'),restoreEq,reset,
  ],
  图形均衡器频段: [
    choice('频段数量',['5','8','10','12','15','16','24','31','32'],2),toggle('自定义频段'),
    slider('自定义频段数量',10,5,32,1,undefined,''),slider('起始频率',20,10,200,1,undefined,' Hz'),slider('结束频率',16000,14000,20000,500,undefined,' Hz'),reset,
  ],
  音调: [
    heading('低音'),knob('低音频率',90,20,500,1,' Hz'),knob('低音 Q',.8,.1,3,.01,''),
    heading('高音'),knob('高音频率',10000,1000,20000,100,' Hz'),knob('高音 Q',.6,.1,3,.01,''),reset,
  ],
  重采样: [
    { ...hint('仅共享输出与音源采样率不同时生效。严格独占不重采样。'), target:'比特完美' },
    choice('重采样类型',['高质量 Sinc','线性插值']),
    knob('重采样频率截止比率',97,80,99,.1,'%','Sinc 低通截止频率相对于较低奈奎斯特频率的比例'),
    select('抖动',dither),hint('仅在 Sinc 重采样后量化为 16 位时添加抖动。'),reset,
  ],
  音频输出: [
    hint('输出设置在下次打开音轨时生效。可视化和歌词时延按驱动分别保存。先为设备类别绑定系统中的实际输出，再选择该类别。'),
    select('输出设备',['跟随系统默认',...devices.slice(1)]),
    ...devices.map(name => ({ ...link(name), device:true })),heading('其他'),link(outputAdvanced),reset,
  ],
  [outputAdvanced]: [
    toggle('连接新设备时自动切换','使用系统默认输出时，在默认设备改变后恢复共享播放。'),
    choice('设备断开时',['暂停播放','切回系统默认'],0,'严格独占始终暂停。'),
    link('音频输出检测日志'),reset,
  ],
  音频输出检测日志: [hint('尚无设备检测记录')],
  比特完美: [
    ...(!isWindows ? [hint('WASAPI 独占、ASIO 与 64-bit 独占链路目前仅支持 Windows，当前平台使用系统共享音频输出。')] : []),
    hint('全局默认值 · 各设备可以单独覆盖。更改在下次打开音轨时生效。'),
    winOnly(toggle(perfect,perfectDescription)),
    hint('支持明确标注 16、24 或 32 位的双声道整数 PCM、FLAC 和 ALAC。跳过软件音量、增益、均衡器、变速、混响、淡入淡出和重采样。降低软件音量会暂停独占播放。'),
    custom('极致输出',perfect),
    heading('采样率与位深'),
    hint('独占时始终跟随原采样率。可以用更宽的整数容器补零，绝不降位。共享模式经过 16 位样本和系统混音，部分 DSP 使用 64 位浮点运算。'),
    custom('采样率输出',followRate),
    heading('高精度处理'),
    winOnly(toggle('64-bit 音频输出链路','仅 Windows · 自动驱动且未启用严格模式时，使用 WASAPI 独占。解码后以双精度处理增益、音效和音量，最后量化为设备整数位深。此模式会改变样本。')),
    winOnly(toggle('浮点输出抖动','仅在上述链路最终量化时添加三角分布噪声。')),
    heading('验证范围'),
    hint('音频信息记录驱动协商结果。设备内部处理需要外部回录验证。DSF 和未压缩 DFF 请在音频输出中绑定设备并配置 DoP 或 ASIO 原生 DSD。'),reset,
  ],
  音量与重置: [
    heading('音量'),choice('音量调节步长',['1%','2%','5%','10%'],2),
    // Preserve legacy audio-v1.json storage keys for Rust runtime and VolumeControl.
    { ...toggle('音量面板','音量变化时短暂显示音量面板'), id: '高级选项/音量面板' },
    { ...toggle('根据音量暂停/恢复','静音时暂停，恢复音量时继续播放'), id: '高级选项/根据音量暂停/恢复' },
    heading('其他'),
    action('恢复混响预设','内置混响预设将会恢复成默认值','内置混响预设将会恢复成默认值'),reset,
  ],
}

const rates = ['32','44.1','48','88.2','96','176.4','192','352.8','384','705.6','768']
const outputModes = ['自动','启用','禁用']
export function isExclusive(device:string,values:PreviewValues) {
  const driver = driverFor(device,values)
  const override = values[device+'/'+driver+'/'+perfect] ?? '自动'
  return driver==='ASIO' || driver==='WASAPI 独占' || driver==='自动' &&
    (override==='启用' || override==='自动' && values['比特完美/'+perfect]===true)
}
export function deviceRows(device: string, values: PreviewValues, endpoints:string[] = [], asioDrivers:string[] = []) {
  const driver = driverFor(device,values)
  const strict = isExclusive(device,values)
  const asio = driver==='ASIO'
  const direct = strict || driver==='自动' && values['比特完美/64-bit 音频输出链路']===true
  const endpoint = String(values[device+(asio?'/ASIO 驱动':'/绑定设备')] ?? '未绑定')
  const bound = endpoint!=='未绑定' && (asio?asioDrivers:endpoints).includes(endpoint)
  const prefix = device+'/'+driver+'/'
  const dop = values[prefix+'DSD 输出']==='DoP'
  const confirmed = values[prefix+'DoP 确认设备']===endpoint
  const rows:Preference[] = [
    hint(nonWindowsDesktop ? '当前平台使用系统共享音频输出，WASAPI 独占与 ASIO 仅支持 Windows。' : strict?'严格输出 · 先调低硬件音量，播放器音量需为 100%。':direct?'WASAPI 独占 · 64 位浮点处理。':'此配置将使用共享输出。选择自动驱动可继承全局比特完美设置。'),
    ...(asio || device==='系统默认'?[]:[select('绑定设备',['未绑定',...new Set(endpoints)])]),
    winOnly(choice('输出驱动',['自动','WASAPI 共享','WASAPI 独占','ASIO'])),
    ...(asio?[select('ASIO 驱动',['未绑定',...asioDrivers]),...(asioDrivers.length?[]:[hint('未找到已注册的 ASIO 驱动。请安装设备厂商提供的 64 位驱动。')])]:[]),
    ...(strict && (asio || device!=='系统默认')?[
      {...select('DSD 输出',['关闭','DoP',...(asio?['原生 DSD']:[])]),disabled:!bound},
      ...(endpoint.toUpperCase().includes('TP55')?[hint('TP55 标称支持 DSD64、128、256。请另行核实当前驱动支持的传输方式。')]:[]),
      ...(dop && bound?[{...dialog(confirmed?'撤销 DoP 确认':'确认 DoP 支持',endpoint),
        message:confirmed?'下次打开 DSD 文件时将停止 DoP 输出。':'请核实 '+endpoint+' 支持 DoP，并调低硬件音量。不支持的设备可能发出强烈噪声。仅确认 PCM 采样率不足以判断。',
        action:confirmed?'撤销确认':'确认设备'}]:[]),
    ]:[]),
    {...choice(perfect,outputModes,0,perfectDescription),disabled:nonWindowsDesktop || driver!=='自动'},
    {...choice('采样率',['自动','跟随音轨'],direct?1:0,direct?'按源文件输出，格式不受支持时停止。':'共享输出固定为系统混音采样率。'),disabled:true},
    {...choice('允许的采样率',rates),initial:rates.join('|'),description:'仅独占 · 单位为 kHz，至少保留一项。',disabled:!direct},
    {...choice('采样位数',['自动','16 bit','24 bit','32 bit'],0,'仅独占 · 指定容器宽度，不允许降位。'),disabled:!direct},
    {...select('缓冲区大小',['自动','低延迟','大','超大']),disabled:!direct || asio},
    {...toggle('暂停时释放独占设备','恢复时重新协商原格式。',true),disabled:!direct},
    slider('重新配置延迟',0,0,1000,10),
    slider('可视化、歌词时延',0,0,2500,10),
    {...toggle('禁用 均衡器/音调 效果'),disabled:strict},link('均衡器'),reset,
  ]
  return rows.map(row => ['输出驱动','绑定设备','ASIO 驱动'].includes(row.title) ? row : {...row,id:device+'/'+driver+'/'+row.title})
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
