import { choice, heading, link, reset, toggle, type Preference } from './settingsPreferences'

const opacity = (title: string, initial: number, description?: string): Preference => ({
  kind: 'range', title, description, initial, range: [0,100,1,'','','%'],
})

export const visualizationPages: Record<string, Preference[]> = {
  可视化: [
    { ...toggle('主屏幕显示可视化','开启可视化可使用主屏幕的频谱按钮'), extra:'当音乐播放时显示可视化' },
    choice('均衡器屏幕频谱',['已禁用','经典','圆形'],2),
    toggle('媒体库界面的可视化','当可视化开启时，在主界面显示可视化。对于部分可视化预设，一些界面上的内容可能会看不清楚'),
    { kind:'range', title:'预设间隔', description:'适用于按持续时间和随机模式', initial:10, range:[3,120,1,'','','秒'], valuePrefix:'变换间隔：' },
    toggle('显示顶部可视化面板','包含预设的顶部面板，在可视化启用时显示',true),
    opacity('顶部可视化面板透明度',60),
    opacity('半透明界面透明度',50),
    { kind:'range', title:'用户界面超时', description:'可视化处于活动状态时显示用户界面的时长', initial:1500, range:[500,15000,100,'','','ms'] },
    link('防止显示器休眠'),
    toggle('显示专辑封面','显示可视化时同时显示专辑封面',true),
    toggle('首次点击只显示控件'),
    opacity('音轨相关界面不透明度',25,'音轨标签文本、星级、菜单和专辑封面（如果可见）不透明度'),
    toggle('全屏自动隐藏控件','进入全屏时立即隐藏控件，点击画面可唤回'),
    toggle('半透明界面下的柱状频谱可视化','让柱状频谱可视化只在专辑封面区内显示。如果禁用此选项，柱状可视化将会始终全屏显示。',true),
    toggle('高清显示','增加可视化分辨率，这将会占用更多系统资源'),
    toggle('裁剪比率','按正方形渲染并裁剪到可视区域，避免画面拉伸'),
    choice('帧率限制',['自动','30 FPS','60 FPS','120 FPS']),
    { ...toggle('完整分辨率渲染 .milk','以完整窗口分辨率渲染 .milk 预设，保留更多细节，资源占用更高'), id: '可视化/严格' },
    { ...link('可视化延迟','为每种输出类型或设备类型指定额外延迟'), target:'音频输出' },
    heading('预设'),
    {kind:'scan',title:'重新扫描预设配置',description:'检查文件夹中的新增、更改和删除，支持 .milk 和 ZIP'},
    {kind:'scan',title:'完整预设扫描',message:'重新读取文件夹中的全部预设并重建索引？'},
    toggle('隐藏不喜欢的预设','不喜欢的预设将完全隐藏。预设列表在关闭时重新加载。'),
    { kind:'warning', title:'禁用预设将删除对应的星级信息' },
    toggle('柱状频谱/内建预设',undefined,true),
    toggle('内建预设值',undefined,true),
    heading('第三方预设'),
    {kind:'dialog',title:'预设文件夹',description:'选择包含 .milk 或 ZIP 预设的文件夹'},
    reset,
  ],
}
