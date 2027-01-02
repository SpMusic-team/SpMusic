---
doc_id: "INDEX-ARCHITECTURE"
title: "架构文档索引"
doc_type: "index"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-20"
updated: "2027-01-02"
source_documents:
  - "docs/README.md"
---

# 架构文档索引

## 播放页更多菜单动画

沿用 `spmusic.library.preferences.v1` 保存布尔项 `播放器界面/封面弹窗动画`。缺省或开启时，更多菜单在播放页封面和菜单缩略图之间过渡。关闭时沿用原有的弹窗平移淡入淡出。两种模式都遵循全局动画和系统减少动态效果设置，与切歌时的专辑封面动画独立。

## 媒体库歌曲身份（规划）

[永久歌曲 ID、文件移动识别与重复音乐合并实施方案](./song-identity.md) · 草案。涵盖路径身份迁移、设备重连、可撤销合并、播放统计与多来源接入边界。

## 播放页封面像素传输

主窗口调用 `audio_load_cover_pixels` 时可在 `input` 同级传入 `sharedBuffer: true`。Windows 本地应用页面可通过 WebView2 的只读共享缓冲区接收大于等于 1 MiB 的 SPXR 响应。缓冲区仍包含原始头部和全部 RGBA 像素，附加数据 `spmusicCover` 是请求编号的十进制字符串。命令返回空二进制表示已投递，普通二进制响应仍直接使用。共享事件可以先于命令完成。前端按请求编号匹配，写入画布或放弃请求后立即释放，迟到和重复的缓冲区也必须释放。共享传输不可用时沿用原始响应，投递后超时或校验失败时用新请求编号重试普通传输。列表缩略图、解码限制、其他平台及旧调用方保持原行为。

## 播放队列恢复

主窗口在 `spmusic.player.session.v1` 保存完整会话。自定义队列快照可附带唯一的 `snapshotId`。同一队列内切歌时，`spmusic.player.session.position.v1` 可在进度外记录相同的快照标识、选中下标、歌曲路径、播放状态、队列开关及音量。只有标识、队列路径、下标对应的歌曲路径与状态字段均有效时才应用增量。队列替换或增量写入失败时重新保存完整会话。保留旧版按歌曲及队列路径匹配进度的读取方式。

## 接入 AI 操作（CLI 与 MCP）

桌面端在 `src-tauri/src/ai_control/` 提供仅绑定 `127.0.0.1` 的本地控制服务（`POST /rpc` 与可独立开关的 Streamable HTTP `POST /mcp`），并通过定向事件 `spmusic://ai-control-request` 与主窗口桥接队列、搜索、切歌、评分、均衡器与视图状态。同一 Cargo 工程提供独立控制台 CLI `spm`（含 `spm mcp` Stdio MCP Server 与客户端配置打印）。主开关与 13 个细项权限默认持久化在 `config_dir/ai-control-settings.json`，高风险文件写入权限默认关闭并延续加密音频只读限制。详见 [接入 AI 操作（CLI 与 MCP）架构契约](./ai-control-cli-and-mcp.md)。

## 高精度与连续输出

音频偏好沿用 audio-v1.json。严格模式优先，整数 PCM 不经 DSP，DSD 仅在显式绑定端点并确认协议时允许直通。DSF 和未压缩 DSDIFF 按每声道时间顺序读取，DoP 将每声道 16 位封装进带交替标记的 24 位载荷。PCM 设备接受高采样率不能证明其支持 DoP。ASIO 仅从系统已注册的驱动中选择，无法打开时停止。独立的 64 位浮点模式在解码器原始精度上进行增益、音效和音量处理，仅在输出边界量化，不能作为严格模式的证明。

audio_output_info 追加 asioDrivers。播放状态追加 gapless 标记。audio_gapless_next 使用播放代次、递增修订号和可空下一首路径绑定或撤销预解码，仅顺序播放且格式相符时在同一输出缓冲内拼接。前端沿用原队列切歌事务认领已经开始的下一首，跳转、重排或停止时撤销。

## 音频设置与独占输出

桌面端通过 audio_preferences 读取或原子替换应用配置目录 audio-v1.json 中的音频偏好（页面/项目到标量的映射），通过 audio_output_info 读取设备和运行记录。audio_probe_formats 在指定端点仅查询 WASAPI 独占双声道 PCM 容器格式，不启动播放。audio_preload 仅读取本地下一首前 2 MiB，利用系统文件缓存，不承诺采样级无缝。共享播放按打开音源时的配置应用增益和输出策略。Windows 严格模式的 PCM 分支仅允许已识别的无损整数 PCM，独立解码并以原采样率、声道和有效位深请求 WASAPI 独占，绕过共享混音、软件增益、变速和 DSP。拒绝不支持的格式或设备，禁止静默回退。独占协商成功只证明应用到驱动的路径，不证明硬件端逐位一致。播放快照追加 advanceMs（共享自动交叉播放提前量）、gapMs（曲间等待）、preloadMs（顺序预读提前量）与 outputDelayMs（显示补偿），单位均为毫秒。严格模式前三项恒为零。

## 加密音频只读解密播放

音频管线在 `src-tauri/src/audio/encrypted/` 内置透明只读流式解密层，支持网易云 `.ncm`、QQ 音乐 QMCv1/QMCv2/Moo/微云（`.qmc0`、`.qmc2`、`.qmc3`、`.qmc4`、`.qmc6`、`.qmc8`、`.qmcflac`、`.qmcogg`、`.tkm`、`.mflac*`、`.mgg*`、`.mmp4`、`.bkc*` 及十六进制后缀）、QQ 音乐 iOS TM（`.tm0`、`.tm2`、`.tm3`、`.tm6`）、酷我 `.kwm`（v1 与明文直通）、酷狗 `.kgm`/`.kgma`/`.vpr`（v3）、虾米 `.xm`、喜马拉雅 `.x2m`/`.x3m`。

- 解密读取器实现 `Read + Seek + symphonia::core::io::MediaSource`，仅在内存中按逻辑音频偏移实时解密，支持 O(1) 随机寻址，不产生明文磁盘副本。
- 按需解析容器头信息：播放与时长探测跳过元数据与封面解析，播放列表摘要跳过封面字节读取，封面与曲目详情按需提取 NCM 外层 JSON 元数据与封面回退。
- QMCv2 `MapCipher` 预计算旋转掩码表，`RC4Cipher` 缓存最近一个 5120 字节分片的密钥流并复用 scratch 缓冲，减少小块连续读取的重复计算与堆分配。
- 无内嵌密钥的新版 QQ 音乐（`STag`/`musicex`）及需外部客户端数据库的酷狗 v5 返回明确中文错误。
- 所有加密音频严格只读：`audio_save_tags` 与 `audio_embed_lyrics` 在入口直接拦截并返回只读错误，绝不拷贝或修改原文件。

## 播放页手势

外观 → 播放器界面 → 手势操作的偏好保存在 spmusic.library.preferences.v1 的手势操作命名空间。主指针左键、触摸和笔尖使用同一套事件，保留右键、修饰键和键盘操作。封面先判方向，横向沿用切歌与跨分类逻辑，纵向在松手时执行，长按和滑动互斥。默认单击收起、长按更多、上滑显示歌词、下滑收起。播放页长按时长默认 400 毫秒，纵向滑动距离默认 64 像素。进度长按沿用播放预览和提交接口，取消时撤回预览。歌词视图沿用当前曲目的歌词、偏移和定位逻辑，关闭按钮与 Esc 退出。

## 桌面外观设置

主窗口沿用 spmusic.library.preferences.v1，按页面保存外观的窗口布局和曲目信息、皮肤的封面边缘、标题字重、文本背景和进度条样式、播放器界面的切歌动画、长文本滚动和可选播放按钮，以及歌词的译文和桌面歌词按钮策略。自动布局继续按视口选择，紧凑布局复用现有 compact 档位和最小安全尺寸。播放、暂停、上下曲与设置入口始终保留。桌面歌词按钮在播放器与歌词两页共用同一键，隐藏按钮不会关闭正在显示的歌词。主题工作室、评分模式、歌词大小与时间偏移、联网搜索和系统通知继续使用原有存储及接口。

## 行为与播放恢复

主窗口在 spmusic.library.preferences.v1 保存「启动与恢复」三个布尔选项（默认关闭）和「行为/托盘图标」（默认、浅色、深色）。启动仍先恢复队列、进度和音量，只有启用启动恢复且上次正在播放才自动续播。启用等待时，在原有 15 秒启动保护内最多用 10 秒轮询 audio_storage_ready(path)，由 Rust 工作线程检查本地音轨对应的实际文件，串流跳过。存储离线时保留会话供下次重试。

桌面端通过 tray_icon_set(style) 切换内置图标（default、light、dark）。只有托盘操作将隐藏或最小化的主窗口重新显示时，Rust 才向主窗口发送 spmusic://tray-action 的 restored 动作。启用托盘续播时仅继续已暂停的当前曲目，单实例唤起、通知点击和普通聚焦不会触发。

## 播放页频谱可视化

播放页沿用 audio_visualization_frame 的 48 个低到高频段，按曲目和播放代次隔离数据。Canvas 在前端插值、平滑和绘制内建频谱，不另开音频通道。流体、星流、光轨使用 WebGL 2 绘制，无法创建图形上下文时回退到 Canvas 柱状频谱。主屏开关沿用 showVisualizationOnHome，播放页将上次启用的模式、预设名、轮换方式和喜欢的预设名列表保存在本地 spmusic.player.visualization.v1。缺失或无效字段回退到淡出、居中频谱、锁定和空列表。暂停或离开播放页时停止频谱订阅和轮换。

## 可视化设置与外部预设

沿用 spmusic.library.preferences.v1 保存可视化页面、行为/防止显示器休眠及输出设备的驱动与时延。主屏开关仍由 showVisualizationOnHome 管理。播放、媒体库和均衡器按需订阅 audio_visualization_frame。前端通过 audio_visualization_pcm(enabled) 在外部预设渲染期间请求可选 pcm 字段，每帧最多 512 个单声道 i16 采样，供本地 projectM WebAssembly 使用。延迟队列按曲目、播放代次重置。休眠策略使用 WebView 的屏幕唤醒锁，页面隐藏或暂停时释放。

Tauri 的 visualization_folder 打开目录选择框，visualization_scan 在后台扫描选定目录内的 .milk 和 ZIP，visualization_presets 加载上次索引。仅处理受限大小的预设文本，不解压到磁盘。应用数据目录保存目录路径与预设缓存，普通扫描复用未变化的文件，完整扫描重新读取。预设 ID 和喜欢、不喜欢记录沿用播放页可视化存储，停用分组时清除对应评价。外部预设由本地 projectM 解析，不执行 JavaScript，不联网获取素材。

## 启动扫描

`library_scan_folder` 的筛选参数增加可选的 `startup` 标志。Rust 在应用缓存目录按根目录保存短音频筛选用的秒数，键由路径、大小和修改时间计算。只在启动扫描复用，手动扫描重新探测。每次仍遍历目录、检查视频和处理 CUE。未能确定的时长不写入缓存，缓存缺失或损坏时重新探测。播放时长与列表统计仍使用原来的独立数据源。

## 背景设置

主屏幕背景模式、虚化、亮度和饱和度沿用外观配置。其余偏好以「背景/设置项」存入 `spmusic.library.preferences.v1`，关闭主屏幕效果时保留原皮肤模式供列表、歌词和重新开启时使用。恢复默认值只重置背景字段。

列表默认保留纯色底，横幅头图保持居中铺满。开启列表背景后，列表和歌词复用播放器已解码的封面，没有封面时使用主题渐变。列表的虚化、细节、亮度和饱和度按基础值的百分比缩放，100% 保持原值。列表可独立关闭渐变。文字区域保留随明暗主题变化的遮罩，不对滚动内容应用滤镜。

## 系统媒体控制

主窗口通过 system_media_update 提交媒体键开关、当前播放状态和允许公开的曲目信息。标题、艺术家、专辑只随“发送歌曲信息”发布。封面复用当前曲目已解码图像的缩略图，无图使用应用图标，禁止发送封面时不传图片。Windows 以主窗口绑定 SMTC，会话按钮通过 spmusic://media-key 把 play、pause、previous、next 送回主窗口，沿用播放器队列。停止发布时清除旧信息。

系统媒体控制页随 spmusic.library.preferences.v1 持久化。system_media_policy 向音频线程同步锁定暂停、解锁继续、通话模式和相对音量。Windows 以当前会话 WTS 通知和默认播放设备的 Core Audio 通信通知识别中断。通话增益与用户音量、淡入淡出增益分开。仅对中断自动暂停且播放代次未变的曲目执行恢复，手动操作取消恢复，重叠中断全部结束后才可恢复。

关联的通知页沿用同一偏好存储。启用切歌通知时，system_media_notify 仅在播放新曲目时发送静音 Windows 通知，歌曲信息和封面受系统媒体发布开关限制。通知使用应用缩略图缓存，点击时通过 spmusic://media-notification 唤起播放器或当前播放列表。

## 耳机与设备

设备和媒体键选项沿用 spmusic.library.preferences.v1。system_media_policy 接受可选的设备暂停和恢复字段。Windows 监听活动播放端点变化，通过端点形态和 PnP 父链识别有线耳机、蓝牙和 USB 音频。断开策略针对当前输出，恢复仅认领由设备断开暂停且播放代次一致的播放。USB 音频接入可暂停。驱动未报告端点变化时无法识别插拔。

Windows SMTC 将重复和随机目标状态与其他媒体命令一起发送到主窗口。SMTC 不提供命令的设备来源，因此 spmusic://bluetooth-audio-connected 触发的过滤窗口覆盖期间收到的系统播放命令。应用内播放及独立全局快捷键不受该窗口影响。近期命令记录仅保留当前应用会话的最近 30 条，包含时间、动作和处理结果。提示音由界面独立播放，不写入音乐输出流。

## 专辑封面设置

专辑封面偏好随 spmusic.library.preferences.v1 保存，下载分辨率沿用 spmusic.art.high。播放或浏览时按需请求。audio_artwork_query 只在本机检查已授权的歌曲标签、内嵌图与目录图片，返回可用搜索词。手动指定和内嵌图优先。允许按标题搜索时可使用文件名主体，禁止发送完整路径和流地址。

audio_download_picture 在后台线程按网络策略检查 Windows 连接成本，未知成本时跳过仅非计量请求。专辑沿用 iTunes，艺术家使用维基百科同名条目首图，图片仅从对应的 HTTPS 主机下载。WebView 的 IndexedDB spmusic-auto-art 按类型、搜索词和分辨率分开保存下载图片与未找到记录。网络失败不记为未找到。audio_clear_artwork_thumbnails 仅清理应用缓存目录中由播放器生成的缩略图。清除图片缓存和重设负状态互相独立，均保留手动选择及原始文件。

## 媒体库设置

重新扫描行显示可见目录、播放列表和本地歌曲数量，按含歌曲的父目录、列表来源、歌曲路径分别去重。扫描期间保留已发布的数据，目录扫描完成后随快照更新。

CUE 分轨和播放列表重复条目沿用路径型描述符。只读虚拟路径由已扫描音频路径及保留的子项组成，分轨保存起止帧、音轨号和标签，播放列表重复项使用独立的条目标识。解码、时长、封面和标签读取使用实际文件，播放位置相对于分轨起点。写标签和回收文件不把虚拟路径转换成物理文件。M3U8 导出还原源文件路径，重复条目保留顺序。目录选择、手动移除、重排仍使用各自的条目身份。

桌面 WebView 按页保存媒体库偏好（spmusic.library.preferences.v1），插入位置沿用选择菜单存储。长音轨按规范化本地路径记录进度（spmusic.library.positions.v1），显式书签优先。统计沿用最近播放和播放最多两个存储。目录扫描只更新已选来源，完整扫描额外解析已登记播放列表。扫描时长未知时保留条目。library_export_playlists 通过原生目录选择器导出前端提交的自建列表及可选文件列表快照，文件名限于目标目录且不覆盖已有文件。取消不写入。目录快照缓存于 IndexedDB 的 spmusic.library.scans.v1，禁用启动扫描时优先读取。library_folder_versions 在工作线程中只遍历注册目录并返回文件树版本，用于合并目录变化及离线后重新接入。导出评分行使用 #EXT-X-SPMUSIC-RATING，选中导入评分时按曲目 ID 合并。library_delete_tracks 可选 keepPlaylistEntries 默认关闭，仅影响删除文件后是否保留不可用的播放列表关系。

这里记录模块边界、数据契约和跨层约定；新增能力及不兼容契约变化先在这里记录。

## 网络与串流设置

主窗口在 localStorage 的 spmusic.network.v1 保存网络页偏好及专辑封面下载、歌词搜索的关联选项。启动时和参数变化时通过 network_configure 的 input 传入 timeoutSeconds（0–60，默认 30，0 不限）、bufferHundredths（50–400，默认 100，单位 0.01 MB）和 userAgent（最多 256 个可打印 ASCII 字符，空值使用 SpMusic/0.1）。Rust 校验后在下次打开 HTTP(S) 流时取快照。超时限制首帧准备和单次读取等待，取消始终有效，探测上限仍是 256 KiB。缓冲区限制解码 PCM 队列，按完整块取整，首块即可播放。

自动下载和播放记录同步默认关闭。当前本地歌曲完成标签读取并播放后，online_artwork 按已开启的开关查询 iTunes 专辑或歌曲封面、Deezer 艺人图，严格匹配元数据。只向服务发送所需标签，不发送路径。Windows 从系统读取连接计量状态，状态未知不进行仅非计量下载。图片与短期未命中记录放入独立的 online-art-v1 缓存，最多 256 MiB 或 2048 项，未命中记录有效期 24 小时。online_clear_artwork 只清理自动结果，手选图片始终优先。

本地歌词为空时，用户点击搜索按钮才经 online_search_lyrics 打开系统浏览器。默认 Google 搜索，或使用自定义 HTTPS 模板，按 URL 组件编码 %ARTIST% 和 %TITLE%。不抓取、下载或改写歌词。

scrobble_account 支持 status、register、begin、finish、disconnect。Last.fm 需配置应用 API Key 和 Shared Secret，Libre.fm 使用独立客户端标识。Rust 按服务隔离授权，在系统浏览器确认后换取会话。Windows 使用凭据管理器保存，其他系统仅在本次运行持有。返回界面的只有账户名和授权状态。关闭同步停止提交，断开账户清除本机凭据。scrobble_submit 仅在授权后提交歌曲、艺人、专辑、时长和开始时间。只计入实际连续播放的时间，排除跳转和暂停，同一播放只提交一次，服务拒绝或网络失败时提示，不自动重发。

## 桌面歌词

播放页的 CC 按钮与「外观 → 歌词 → 桌面歌词」设置区调用 `desktop_lyrics_set_visible`，Rust 在主窗口所在屏幕创建或销毁唯一的 `desktop-lyrics` 透明置顶可调宽窗口（最小 `480×124`，最大 `1360×280`）。浮窗在移动、调整宽度或销毁时将逻辑坐标与尺寸持久化至 `<config_dir>/desktop-lyrics-state.json`，下次打开自动钳制在当前显示器工作区内恢复；`desktop_lyrics_reset_position` 清除缓存并复位到底部居中，`desktop_lyrics_set_width` 同步调整窗口宽度。

鼠标穿透锁定通过 `desktop_lyrics_set_locked` 调用原生 `set_ignore_cursor_events`，同步更新系统托盘菜单的「锁定桌面歌词 / 解锁桌面歌词」项、在锁定时动态注册 `Ctrl+Alt+L` 原生解锁快捷键（解锁或销毁时自动注销），并向主窗口与浮窗广播 `desktop-lyrics-lock-changed`；主窗口底栏在锁定态直接显示一键解锁按钮，并支持右键 `CC` 按钮切换锁定。始终置顶由 `desktop_lyrics_set_always_on_top` 控制并广播 `desktop-lyrics-always-on-top-changed`（同时上报 Linux 原生 Wayland 下的合成器置顶限制标志 `waylandLimited`）。

浮窗订阅 `desktop-lyrics-line` 后向主窗口发送 `desktop-lyrics-ready`，主窗口按播放时间与歌词偏移发送当前原文、译文、下一句预告（`nextOriginal`/`nextTranslation`）、逐字时间戳切片（`words` / `hasWordTiming` / `lyricTimeSeconds`，支持 ELRC / 网易云 YRC / QRC 逐字格式）、可选行级模拟进度（`progress`）、播放态（`isPlaying`）、当前偏移（`offsetMs`）、主题色与字体排版及前端持久化于 `spmusic.desktop-lyrics.v1` 的桌面歌词样式偏好（单/双行、对齐、悬停/常驻磨砂/极简无底板、6 套配色含自定义色、字号、描边质感、逐字卡拉 OK 扫色与普通 LRC 模拟扫色开关、固定最顶层与不透明度）。悬停浮窗时仅在顶部浮出紧凑毛玻璃控制胶囊，通过 `spmusic://tray-action` 控制播放切歌、通过 `desktop-lyrics-command` 实时同步字号、偏移、布局、配色、置顶与锁定状态。浮窗销毁时 Rust 发送 `desktop-lyrics-closed` 重置状态。浮窗不创建音频会话，不读取音频文件。

## 字体与排版系统

`AppearanceTypography` 在保留 `fontFamily`（基础预设）与 `fontScale`（0.75–1.5）向后兼容的前提下，扩展 `latinFont`（西文/主字体）、`cjkFont`（中文字体混排回退）、`lyricsFont`（歌词独立字体，空值跟随界面）、`uiWeight`（400/500/600）、`lyricsWeight`（400/500/600/700）与 `tabularNums`（默认开启，对播放进度与时长应用 `tabular-nums`）。旧版外观存储与导出主题缺省这些字段时自动回退默认值。

桌面端在 `src-tauri/src/fonts.rs` 注册以下只读/受控命令：
- `fonts_list_system`：Linux 通过 `fc-list`、Windows 通过系统字体注册表枚举本机已安装字体，返回去重排序后的 `family`、`displayName`、`category`（`sans`/`serif`/`mono`/`other`）与 `supportsCjk`。
- `fonts_list_custom` / `fonts_import_custom` / `fonts_read_custom_bytes` / `fonts_delete_custom`：通过原生文件选择器导入 `.ttf`/`.otf`/`.woff2`（单文件上限 32 MiB，校验二进制魔数并解析 OpenType `name` 表族名），以受控 ID 存于 `<data_dir>/fonts/` 及 `manifest.json`。前端主窗口与桌面歌词浮窗均通过 `fonts_read_custom_bytes` 读取二进制并以 Web `FontFace` 动态注册，不扩大资产协议作用域。

## 图标与风格系统

`AppearanceIcons` 在保留 `provider`（新增 `minimal` 极简细线、`rounded` 柔和实心、`sharp` 锐利几何，兼容旧值 `default`/`fluent`/`ios`/`windows`/`fallback`）向后兼容的前提下，扩展 `strokeWeight`（`thin`/`regular`/`bold`）、`scale`（0.85–1.2）、`libraryStyle`（`colorful`/`tinted`/`monochrome`/`minimal`，作用于侧边栏、媒体库总览与分类详情头图）与 `customSlots`（覆盖播放控制、窗口与顶栏设置/搜索/菜单/媒体库网格及 19 个媒体库分类共 60 个系统图标槽位的已清洗矢量 SVG `{ viewBox, body }`）。

所有本地导入的单图标 `.svg` 或自定义图标包 `.json` 均在前端经白名单安全清洗器（`src/icons/svgSanitizer.ts`）过滤，仅允许纯几何 SVG 标签与安全绘图属性，剥离脚本、样式、外链与事件属性。单槽位还支持可视化保存缩放、X/Y 偏移、旋转与水平/垂直翻转、颜色模式（跟随主题 `currentColor` / 保留原色 / 指定颜色）、描边粗细与端点样式及不透明度参数。

## 选择操作与队列

选择栏按当前可见顺序补齐首尾选项，按对象保留快照。播放列表、队列、下一首的长按插入偏好存入 spmusic.selection.position.*。队列插入与删除按 entryId 处理，下一首优先在当前项之后插入，未在队列中播放时在下次前进切入队列。移除队列项或书签默认只改对应列表。自建列表重命名沿用原存储，导入列表在 spmusic.playlist.aliases.v1 中按 scope 保存本地显示名，外部文件路径保持不变。

## 均衡器与实时音效

播放控制器的第二个入口打开均衡器。WebView 沿用 spmusic.equalizer.v1 保存图形或参数曲线、音调、混响及用户预设。导入导出为 SPMusic JSON，分享只复制预设。播放器挂载和选曲时解析当前歌曲分配，面板关闭后仍应用。音量沿用 audio_set_volume，忽略旧预览的音量字段。

audio_set_equalizer 发送当前生效的 curve（graphic、gain、bass、treble 和最多 32 个频段的 hz、gain、q、channel、filter）、eq、tone、limiter、mix（balance、stereo、mono、tempo、speed）、reverb 和七项 room 值。命令串行提交，校验失败保留上一份参数。运行时独立保存最新快照，音频线程按块尝试读取，不等待界面。解码和 ReplayGain 后接变速、双声道滤波、声场、混响和压限，再进入可视化与既有播放音量包络。每条新音源独立维护滤波和延迟状态，定位时清空。播放状态增加 playbackRate，进度与歌词时钟按实际启用的速度累计，旧版状态缺省为 1。不会改写源文件或系统设备音量。

## 选择栏图像与集合分享

歌曲、专辑、贡献者和播放列表共用选图器。通过已有 audio_probe_playlist_cover 读取内嵌图，audio_folder_pictures 仅枚举已授权音频同目录的普通图片。用户可用系统文件选择器导入图片。主动联网搜图时仅将显示的搜索词交给 iTunes Search 查询专辑图片。选图经缩放后在 WebView 的 IndexedDB（spmusic-artwork，choices）保存 Blob、明确无图状态和适用歌曲路径，按对象键替换。歌曲单独设置优先于专辑设置。恢复默认移除覆盖，不改写原始音频或图像。集合分享在点击时展开可用成员，去重后沿用系统分享。

## Windows 系统分享

播放器更多操作和歌曲选择栏通过 audio_share 调用当前窗口的 Windows 分享面板。前端在点击时固定歌曲标题和来源。后端仅接受已加载的本地音频或有效 HTTP(S) 流，后台准备只读文件集合或链接，在窗口线程上调用 IDataTransferManagerInterop。只向系统交付本次内容，用户自行选择接收应用。命令成功表示面板已调用，不代表已发送。取消不修改播放、统计或媒体库。

## 选中曲目的信息与标签

选择栏冻结选中的曲目来源。audio_track_info 按本地路径只读返回标签、封面描述、文件版本与音频属性。audio_analyze_track 按需在后台解码计算统计和分声道频谱，独立于播放状态。audio_save_tags 在文件变更锁内校验来源和版本，仅在用户保存时对副本更新指定字段，验证后替换并刷新摘要。歌词写入仍由 audio_embed_lyrics 单独负责。

分析复用 Symphonia 的 16 位 PCM 输出，按需计算采样峰值、静音区间与左右声道频谱。ebur128 负责响度、响度范围与真峰值，建议增益以 −18 LUFS 为目标，仅展示。DR 使用能量最高的 20% 三秒片段估算。多声道文件的频谱与声道明细展示前两个声道。

流使用现有注册表。library_edit_stream 按旧 URL 定位，校验新 URL 并拒绝冲突，一次写入后返回完整快照。手动标题和添加时间保留，电台缓存失效。播放统计沿用现有来源路径键。

## 当前有效

- [接入 AI 操作（CLI 与 MCP）架构契约](./ai-control-cli-and-mcp.md) · `ARCH-AI-CONTROL-CLI-MCP` · active
- [系统托盘常驻、关闭行为与单实例契约](./system-tray-and-close-behavior.md) · `ARCH-SYSTEM-TRAY-CLOSE-BEHAVIOR` · active
- [聚合搜索的焦点与本地记录](./search-panel.md) · `ARCH-SEARCH-PANEL` · active

- [专辑分类的数据、导航与复用契约](./album-library.md) · `ARCH-ALBUM-LIBRARY` · active
- [架构目标：本体与可选插件的功能边界](./all-business-plugin-system.md) · `ARCH-ALL-BUSINESS-PLUGIN-SYSTEM` · active
- [艺术家分类的数据、成员与导航契约](./artist-library.md) · `ARCH-ARTIST-LIBRARY` · active
- [专辑艺术家与作曲家分类的数据及页面复用契约](./contributor-library.md) · `ARCH-CONTRIBUTOR-LIBRARY` · active
- [流派分类双路径与页面复用契约](./genre-library.md) · `ARCH-GENRE-LIBRARY` · active
- [架构说明：歌词缓存与显式内嵌歌词边界](./lyrics-cache-and-embed-boundary.md) · `ARCH-LYRICS-CACHE-EMBED-BOUNDARY` · active
- [媒体库三页面（所有歌曲/文件夹/文件夹层次结构）数据关系与并包关系现状](./media-library-page-relationships.md) · `ARCH-MEDIA-LIBRARY-PAGE-RELATIONSHIPS` · active
- [最常播放分类与累计播放次数契约](./most-played-library.md) · `ARCH-MOST-PLAYED-LIBRARY` · active
- [听歌回顾设计方案](./listening-recap.md) · `ARCH-LISTENING-RECAP` · draft
- [跨应用听歌历史导入与年度报告方案](./external-listening-history.md) · `ARCH-EXTERNAL-LISTENING-HISTORY` · draft
- [SpMusic 年度听歌报告逐页设计](./listening-recap-storyboard.md) · `ARCH-LISTENING-RECAP-STORYBOARD` · draft
- [逐次播放历史与听歌回顾技术方案](./listening-history-technical-design.md) · `ARCH-LISTENING-HISTORY-TECHNICAL-DESIGN` · draft
- [媒体库播放列表与播放模式契约](./library-playlist-playback.md) · `ARCH-LIBRARY-PLAYLIST-PLAYBACK` · active
- [播放列表封面加载现状与性能优化边界](./playlist-artwork-loading.md) · `ARCH-PLAYLIST-ARTWORK-LOADING` · active
- [播放列表曲目标签摘要批量读取契约](./playlist-track-summaries.md) · `ARCH-PLAYLIST-TRACK-SUMMARIES` · active
- [架构设计：插件宿主与跨端契约](./plugin-host-design.md) · `ARCH-PLUGIN-HOST-DESIGN` · active
- [媒体库队列页面与入队契约](./queue-library.md) · `ARCH-QUEUE-LIBRARY` · active
- [评级来源播放中取消当前评分的切歌契约](./rated-playback-cancellation.md) · `ARCH-RATED-PLAYBACK-CANCELLATION` · active
- [架构说明：v0.1 真实本地播放架构契约](./real-audio-playback.md) · `ARCH-REAL-AUDIO-PLAYBACK` · active
- [最近添加分类与文件创建时间契约](./recently-added-library.md) · `ARCH-RECENTLY-ADDED-LIBRARY` · active
- [最近播放分类与有效播放记录契约](./recently-played-library.md) · `ARCH-RECENTLY-PLAYED-LIBRARY` · active
- [全局歌曲列表评级展示契约](./song-rating-display.md) · `ARCH-SONG-RATING-DISPLAY` · active
- [播放列表封面后端并发候选的安全契约](./sp-022-backend-cover-concurrency-safety.md) · `ARCH-SP-022-BACKEND-COVER-CONCURRENCY-SAFETY` · active
- [播放列表缩略图三阶段优化与测量契约](./sp-022-thumbnail-optimization-baseline.md) · `ARCH-SP-022-THUMBNAIL-OPTIMIZATION-BASELINE` · active
- [流视图信息与电台名称契约](./stream-display-information.md) · `ARCH-STREAM-DISPLAY-INFORMATION` · active
- [流根页面与网络播放最小完整链路](./streams-library.md) · `ARCH-STREAMS-LIBRARY` · active
- [曲目评分与赞踩持久化契约](./track-rating-persistence.md) · `ARCH-TRACK-RATING-PERSISTENCE` · active
- [年份分类双路径与导航契约](./year-library.md) · `ARCH-YEAR-LIBRARY` · active

## 草案中

- [动态播放列表的持久化格式设计（SpMusic 自定）](./dynamic-playlist-format.md) · `ARCH-DYNAMIC-PLAYLIST-FORMAT` · draft
- [列表头图（hero）清晰度实施计划：解除 512 上限与跨通道档位统一](./hero-cover-sharpness-plan.md) · `ARCH-HERO-COVER-SHARPNESS-PLAN` · draft
- [OPT-0018 列表封面路径通道重做实现方案](./opt-0018-reimplementation-plan.md) · `ARCH-OPT-0018-REIMPLEMENTATION` · draft
- [OPT-0018 v2 收尾要求与提速实验方案](./opt-0018-v2-closeout-and-optimization.md) · `ARCH-OPT-0018-V2-CLOSEOUT` · draft
- [OPT-0018 v2 增量纠正执行方案](./opt-0018-v2-correction-execution.md) · `ARCH-OPT-0018-V2-CORRECTION-EXECUTION` · draft
- [播放列表总时长缓存与增量重算契约](./playlist-duration-cache.md) · `ARCH-PLAYLIST-DURATION-CACHE` · draft
- [foobar2000 查询语法与 SpMusic 现状的差距分析](./search-grammar-gap-analysis.md) · `ARCH-SEARCH-GRAMMAR-GAP-ANALYSIS` · draft

## 已作废

- [封面清晰度对比：SpMusic 播放列表头图 vs Poweramp](./cover-sharpness-comparison.md) · `ARCH-COVER-SHARPNESS` · superseded
- [架构说明：总体架构蓝图](./overall-architecture.md) · `ARCH-OVERALL` · superseded
- [播放器状态与假歌曲契约](./player-state-and-fake-track.md) · `ARCH-PLAYER-STATE-FAKE-TRACK` · superseded

## 语料

Poweramp 与 foobar2000 的逆向取证已独立到 [../corpus/index.md](../corpus/index.md)。

## 本地记录合并补充

以下研究分支契约与交接资料以文首快照声明为准。

- [降级边界与失败隔离：P0 三项的架构评审](degradation-and-failure-isolation.md) · `ARCH-DEGRADATION-AND-FAILURE-ISOLATION` · active
- [foobaka 逆向结论转实施清单](foobaka-findings-backlog.md) · `ARCH-FOOBAKA-FINDINGS-BACKLOG` · draft
- [foobaka 逆向项目交接清单](foobaka-handover.md) · `ARCH-FOOBAKA-HANDOVER` · done
- [内部 PCM 精度分层契约（P1-E）](pcm-precision-contract.md) · `ARCH-PCM-PRECISION-CONTRACT` · draft
- [重采样改造方案对比与决策依据（P1-D）](resampler-options.md) · `ARCH-RESAMPLER-OPTIONS` · draft
- [分轨身份三层模型契约（P2-A）](subsong-identity-contract.md) · `ARCH-SUBSONG-IDENTITY-CONTRACT` · draft

## 设置与数据备份

设置页按类别导出 `.spmusic-backup`（`format` 为 `spmusic`）。仅含结构化数据时输出 UTF-8 JSON（`version: 1`）；包含自定义字体或手动封面图片时输出标准 ZIP（`version: 2`，内含 `backup.json` 及 `covers/`、`fonts/` 资源，上限 128 MB）。支持类别覆盖白名单本地偏好、音频配置与输出选项、均衡器/混响预设、桌面歌词独立设置、全局快捷键、桌面端窗口关闭行为与低内存模式、主题/配色/强调色插件、专辑封面设置与手动指定封面图片（IndexedDB `spmusic-artwork` `choices`，含隐藏封面状态）、自定义字体文件、用户歌单、流、评分与统计、书签、完整列表布局与排序选项、播放队列与会话、搜索历史以及可选的目录规则。桌面端通过 `save_settings_backup` / `save_settings_backup_bytes` 弹出保存对话框，通过 `fonts_restore_custom` 校验并恢复自定义字体，浏览器使用下载。导入由用户选择文件并预览确认后执行，兼容 v1 JSON 与 v2 ZIP；通过 `library_restore_streams` 一次校验并合并流，并支持失败回滚与刷新窗口加载新状态。音频文件、自动下载缓存图片、账号凭据和令牌始终不随包迁移。

Poweramp 仅作为输入，不生成 Poweramp 包。独立 Worker 在本地读取 ZIP 内的 `settings-export`（通过 Web Crypto 按 Poweramp `EVP_BytesToKey` SHA-1×8 + AES-256-CBC 本地解密，剥离前缀与 Base64 后打开 SQLite，仅映射 SpMusic 已有对应项的 `prefs`、`eq_presets` 与 `reverb_presets`，解密失败时降级跳过而不阻断其他数据）、`lists-export` SQLite 全部四类 `export_type`（`1` 自建歌单且不把 `playlist_entries.played_at` 混入最近播放，`2` 网络流通过 `library_restore_streams` 合并，`3` 曲目评分/播放次数/最近播放/长音轨续播进度，`4` 书签合并到 `spmusic.bookmarks.v1` 且不写入续播进度）以及全部 6 类封面目录（`selected_playlist`、`selected_aa`、`album_art`、`selected_artist`、`selected_composer`、`selected_genre`，其中 `selected_aa` 优先于 `album_art` 并支持曲目元数据 `artist - title` 与非法字符归一匹配），使用 `spmusic-artwork` 的 `choices` 事务批量保存并保留手动指定的封面。路径匹配自动兼容 Android 挂载前缀与非法字符差异，未匹配的歌单项保留 `readable_name` 与不可用引用。均衡器页面与导入面板同时兼容 Poweramp 导出的明文 EQ JSON（单条或数组）。

Poweramp 设置只提交有对应项的增量，恢复时按所选分类合并。列表和队列按 [显式存储值](../corpus/poweramp-library-full-implementation.md) 转换，评分模式和显示范围按 [播放器设置](../corpus/poweramp-look-and-feel-settings.md) 同步。均衡器和混响按名称及参数复用，参数不同则保留原项并为导入项编号。混响沿用七个参数，额外字段不参与 DSP。预览列出未支持的偏好数量、跳过及冲突情况，不展示原始偏好值。

## 应用自动更新与预览版发布

桌面端（Windows / Linux / macOS，Android 通过条件编译隔离）接入 `tauri-plugin-updater` 与 `tauri-plugin-process`，公钥配置于 `src-tauri/tauri.conf.json`，更新清单指向独立 `updates` 分支的 `https://raw.githubusercontent.com/SpMusic-team/SpMusic/updates/latest.json`，使预发布版（如 `0.1.0-preview.1`）与未来正式版共用同一套签名校验更新通道而不受 GitHub `releases/latest` 跳过 Pre-release 的限制。

后端在 `src-tauri/src/app_update.rs` 注册只读命令 `app_update_runtime_info`（返回当前包版本、平台、安装形态与 `canAutoInstall`：Windows 与 Linux AppImage 支持原地签名下载重启更新，Linux `.deb` 系统包返回 `false` 并由前端平滑引导前往对应版本 GitHub Releases 下载覆盖安装）和受控命令 `app_update_open_releases`（严格校验版本号字符集后仅打开本仓库 Releases 地址）。前端在应用启动后静默检查一次（开关持久化于 `spmusic.app-update.auto-check.v1`，默认开启），并在「设置 → 通用 → 软件更新」提供手动检查、进度条、更新说明与一键升级入口。`.github/workflows/release.yml` 仅在人工推送 `v*` 标签或手动触发时构建 Windows NSIS（`.exe` + `.sig`）与 Linux（`.deb` + `.AppImage` + `.sig`），凡 `0.x` 或带预发布后缀的版本一律标记为 GitHub Pre-release，确保未经明确决定不会发布 `1.0.0` 正式版。

## 通用设置：开机自启与存储缓存管理

桌面端在 `src-tauri/src/app_general.rs` 注册以下受控命令，接入设置页首位「通用」分区：
- `app_autostart_get` / `app_autostart_set`：Windows 通过 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`、Linux 通过 XDG Autostart（`$XDG_CONFIG_HOME/autostart/app.spmusic.desktop.desktop`，AppImage 优先写入 `$APPIMAGE` 真实路径）、macOS 通过 `~/Library/LaunchAgents` 管理开机自启；移动端返回 `supported: false`。
- `app_storage_info`：后台统计配置/数据目录与缓存目录占用字节数并返回标准路径。
- `app_storage_open_dir(target)`：仅接受 `data` / `config` / `cache` 白名单枚举，调用系统文件管理器打开对应目录。
- `app_storage_clear_cache`：先取消正在进行的封面预热，再清空 `cache_dir` 内可重建缓存并保留 `audio/thumbnails` 子目录（供 Windows WebView2 虚拟主机安全复用），绝不触碰用户配置与曲库数据。

## 多语言国际化（i18n）

前端在 `src/features/i18n/` 提供基于语言包注册表的可扩展多语言架构，语言偏好持久化于 `spmusic.app.language.v1`（默认 `system`，按 BCP-47 最长前缀匹配已注册语言包，未命中时回退简体中文 `zh-CN`），并纳入设置备份白名单。内部设置键名、持久化字段、路由路径与测试标识符始终保持既有中文键不变，确保零破坏兼容；展示层由主窗口与桌面歌词浮窗挂载的 `LocaleBridge` 统一完成无刷新即时翻译（按原文本与上次写入译文双映射缓存，支持在任意数量已注册语言之间无损切换，默认跳过歌词正文与 `[data-i18n-ignore]` 标记区域），并通过 `desktop-lyrics-line` 同步活动语言至桌面歌词浮窗（含 Linux X11 独立歌词进程），同时通过 `tray_labels_set` 实时更新系统托盘右键菜单文案。设置搜索自动索引所有已注册语言包的译文，后续扩展繁体中文、日语、韩语等语言仅需在 `src/features/i18n/locales/` 新增语言包并在 `registry.ts` 注册即可。
