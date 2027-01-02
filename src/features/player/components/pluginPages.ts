import { heading, hint, link, type Preference } from './settingsPreferences'

export const pluginPages: Record<string, Preference[]> = {
  插件: [
    heading('插件管理'),
    link('已安装插件'), link('安装插件', '从本地文件或示例安装配色包'),
    heading('内置插件'),
    link('ListenBrainz', '离线导入或在线同步听歌历史，合并到年度报告'),
    heading('访问与功能'),
    link('插件权限', '查看插件可以访问的内容'),
    link('扩展范围', '了解插件与播放器内置功能'),
  ],
  已安装插件: [],
  ListenBrainz: [],
  安装插件: [],
  插件权限: [],
  扩展范围: [
    heading('外观扩展'),
    hint('配色包可以更改亮色和暗色主题的强调色。停用后恢复原配色。'),
    link('主题管理', '选择主题或编辑完整配色'),
    heading('播放器内置'),
    hint('音频格式、解码、音效处理和设备输出由播放器负责。无需安装插件即可使用媒体库和播放队列。'),
    link('音频', '调整音效与输出设备'),
    link('网络与串流', '设置串流缓冲和网络请求'),
    heading('后续计划'),
    hint('AI 接入（CLI 与 MCP）已在「行为 → 接入 AI 操作」提供；音乐源、歌词翻译与可视化等插件扩展尚未开放。'),
  ],
}
