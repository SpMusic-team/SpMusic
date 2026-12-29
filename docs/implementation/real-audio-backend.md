---
doc_id: "IMPL-REAL-AUDIO-BACKEND"
title: "真实本地音频播放后端实现说明"
doc_type: "implementation"
status: "active"
owner_agent: "lead"
version_scope: "v0.1"
created: "2026-07-24"
updated: "2026-12-29"
source_documents:
  - "docs/architecture/real-audio-playback.md"
  - "docs/tasks/sp-016-rust-tauri-real-audio-backend.md"
---
# 真实本地音频播放后端实现说明

## 桌面输出路径（2026-12-29）

“设置 → 音频 → 音频输出”中的设备类别是配置名称。WASAPI 除了系统默认外需绑定到真实输出端点。ASIO 需要单独选择已注册的驱动。找不到设备或出现同名设备时，独占输出拒绝播放。更改设备、增益或处理参数后重新打开音轨。自动驱动继承全局极致比特完美设置，并可单独覆盖。显式选择共享或独占驱动时，以驱动为准。

- 共享模式使用 rodio 混音，样本经过 16 位链路。ReplayGain 按所选来源优先匹配同组增益和峰值，无增益标签时使用独立前置增益。启用峰值保护而缺少峰值时以满刻度估算。保护发生在后续 DSP 前，不能保证后续处理不削波。重采样可选 48 抽头窗函数 Sinc 或 rodio 线性插值。顺序预读利用系统缓存，不保证连续无缺样。
- Windows 独占模式使用 `src-tauri/src/audio/render.rs` 的独立 Symphonia 解码器，接受已知 16、24、32 位的双声道有符号整数 PCM、FLAC 和 ALAC。直接将左对齐的整数样本写入 WASAPI，扩宽时低位补零。跳过增益、软件音量、DSP 和混音。音源格式不明、驱动拒绝、通话衰减或软件音量不足 100% 时停止。先调低外部硬件音量，再使用此路径。降低播放器音量将暂停独占输出。
- “检测独占格式”查询驱动接受的 PCM 容器。“音频信息”显示最近协商记录。两者均无法证明硬件端逐位一致。网络流、虚拟分轨和有损文件不进入严格路径。
- 双声道 DSF、未压缩 DFF 按位序归一化。DoP 需在具体设备上手动确认，要求完整的 16 位组和不低于 24 位的容器。切换绑定后须重新确认。设备不支持时可能产生强噪声，请先核实传输协议。[TP55 产品页](https://www.epzsz.com/tp55/)标明支持 DSD64、128、256，未列出具体协议。按设备名匹配 TP55 时只放行这三种源采样率。
- Windows x64 的 ASIO 路径使用前两个输出声道，接受同格式整数容器。原生 DSD 需成功切换格式、回读并核对每声道的单字节位序。回调报告缺数据、格式变化或重置时停止输出。不自动切换驱动。
- 选择自动驱动并关闭严格模式后可使用 WASAPI 独占双精度链路。解码器输出转为 f64，增益、音效、音量在最终整数输出前处理，可选 TPDF 抖动。源解码精度仍受编码和解码器限制。
- 同规格的本地音轨可在独占流中拼接。界面根据播放代次和修订号提前指定下一首，后端预解码后按帧接续并保持 DoP 标记相位。设备缓冲决定实际播放时刻，界面按轮询进度更新。乱序、插队、断点续播、预读未及时完成或输出格式发生变化时走普通切换。

### 独占测试

Windows 的 `negotiate_silent_pcm` 测试默认跳过。设置环境变量 `SPMUSIC_TEST_ENDPOINT` 指定实际端点名称，设置 `SPMUSIC_TEST_DRAIN=1` 后会播放全零样本直到缓冲耗尽。未指定端点时使用默认设备。逐项查阅测试输出中的 accepted 和 rejected，测试整体通过仅说明至少一种格式可用。

2026-12-29 在“扬声器 (TP55)”测试双声道静音 WAV。44.1、48、88.2、96、176.4、192、352.8、384、705.6、768 kHz 与 16、24、32 位源的 30 种组合全部完成独占初始化、写入、启动与缓冲排空。使用自动容器选择，未做数字回录或长时间稳定性验证。

## v0.1 初始实现

v0.1 后端新增一个最小音频播放后端，只管理当前会话中的单个本地音频资源，不建立媒体库、数据库、播放列表、网络存储或插件能力。

Tauri managed state 保存 `AudioController`。`AudioController` 通过 channel 与专用音频线程通信，专用线程独占 `AudioRuntime`、`rodio::OutputStream` 和 `rodio::Sink`。这样可以避开 `rodio` / `cpal` 在 Windows 下音频输出对象不能跨线程 `Send` 的限制，同时让 Tauri command 边界保持可共享、可调用。

实现文件：

- `src-tauri/src/audio.rs`
- `src-tauri/src/lib.rs`
- `src-tauri/Cargo.toml`

依赖：

- `rodio`：负责解码与系统音频输出。
- `rfd`：负责原生文件选择。
- `windows`：Windows 原生 Core Audio 设备通知回调。

## 已注册 Tauri command

- `audio_open_file(input?: AudioOpenFileInput) -> AudioTrackRef`
- `audio_open_source() -> AudioOpenSourceResult`
- `audio_load_file(input: AudioLoadFileInput) -> AudioTrackRef`
- `audio_load_and_play(input: AudioLoadAndPlayInput) -> AudioLoadAndPlayResult`
- `audio_hydrate_track(input: AudioLoadFileInput) -> AudioTrackRef`
- `audio_list_folder_tracks(input: AudioFolderPlaylistInput) -> AudioFolderPlaylist`
- `audio_probe_playlist_durations(input: AudioProbePlaylistDurationsInput) -> AudioPlaylistDurationItem[]`（时长唯一权威通道：每批 ≤256、批内 ≤8 worker、`DURATION_GATE` 批间串行、进程内身份校验缓存，见 `docs/architecture/playlist-duration-cache.md`）
- `audio_probe_playlist_track_summaries(input: AudioProbePlaylistTrackSummariesInput) -> AudioPlaylistTrackSummaryItem[]`（只读标签批量通道，见 `docs/architecture/playlist-track-summaries.md`）
- `audio_embed_lyrics(input: AudioEmbedLyricsInput) -> AudioTrackRef`
- `audio_play(input?: AudioPlayInput) -> AudioPlaybackState`
- `audio_pause() -> AudioPlaybackState`
- `audio_transition_playback(input: AudioTransitionPlaybackInput) -> AudioPlaybackState`
- `audio_stop() -> AudioPlaybackState`
- `audio_seek(input: AudioSeekInput) -> AudioPlaybackState`
- `audio_set_volume(input: AudioSetVolumeInput) -> AudioPlaybackState`
- `audio_get_state() -> AudioPlaybackState`
- `audio_get_current_track() -> AudioTrackRef | null`
- `audio_get_output_info() -> AudioOutputInfo | null`
- `audio_begin_playlist_cover_window() -> u64`
- `audio_load_cover_pixels(input: AudioLoadCoverPixelsInput) -> ArrayBuffer`
- `audio_load_playlist_cover_pixels(input: AudioLoadPlaylistCoverPixelsInput) -> ArrayBuffer`

## 状态事件

后端在检测到输出设备变化并释放旧输出流后，会通过 Tauri 全局事件主动推送当前播放状态：

- 事件名：`audio_state_changed`
- payload：`AudioPlaybackState`

前端可以使用 `listen<AudioPlaybackState>("audio_state_changed", ...)` 立即接收后端状态变化。该事件用于减少耳机插入、拔出或默认输出设备切换后的 UI 延迟；`audio_get_state` 仍保留为轮询和兜底同步接口。

## 状态模型

后端返回 `AudioPlaybackState`，字段与 `docs/architecture/real-audio-playback.md` 保持一致：

- `phase`
- `currentTrackId`
- `positionMs`
- `durationMs`
- `volume`
- `error`

`AudioPlaybackState` 是高频实时 DTO，只包含播放阶段、当前歌曲 ID、进度、时长、音量和错误。封面、歌词、标签和本地路径属于低频歌曲详情，不得放入 command 返回的实时状态、`audio_state_changed` 事件或进度轮询响应。

`audio_open_file` / `audio_load_file` 在选歌时返回完整 `AudioTrackRef`。前端重连或丢失歌曲详情时，才调用一次 `audio_get_current_track` 恢复详情。控制 command 在线程内先回复轻量状态，再广播轻量事件，避免事件序列化阻塞 command round trip。

`positionMs` 由已累计播放时间和当前播放起点实时计算；暂停时固定当前位置，继续播放时从当前位置恢复；停止时回到 `0`。

## 输出设备变化处理

输出设备变化由独立 `AudioDeviceWatcher` 层负责，播放 runtime 不直接轮询设备。

当前策略：

- Windows：优先使用原生 Core Audio `IMMNotificationClient`，注册到 `IMMDeviceEnumerator`，响应 `OnDefaultDeviceChanged`、`OnDeviceAdded`、`OnDeviceRemoved`、`OnDeviceStateChanged` 和 `OnPropertyValueChanged`。
- Fallback：非 Windows 平台，或 Windows 原生 watcher 初始化失败时，退回 500ms 输出设备签名轮询。

Watcher 把设备通知交给独立的桥接线程。Windows 合并同一轮端点通知并比较活动的播放端点，音频线程先执行「耳机与设备」的暂停策略，再完成必要的输出重建和恢复。属性变化不会触发重建。轮询回退只跟踪默认输出签名，无法识别耳机连接类型。

当检测到输出设备变化时：

- 如果正在播放，后端保存当前位置。设备策略要求暂停时保留暂停状态，否则是否自动恢复由音频输出配置决定。
- 后端停止并释放旧 `Sink`、`OutputStreamHandle` 和 `OutputStream`。
- 后端发送 `audio_state_changed` 事件，payload 为当前 `AudioPlaybackState`。
- 启用了有线或蓝牙恢复时，只有设备断开造成的暂停才会在对应类型成为当前输出后恢复。手动暂停和切歌不会触发恢复。

这可以避免耳机插拔后继续绑定旧输出设备。残余限制是：部分 3.5mm 模拟耳机可能在 Windows / 声卡驱动层仍表现为同一个 WASAPI endpoint；如果系统没有触发 Core Audio endpoint 事件，也没有暴露任何可检测的设备或配置变化，后端只能在下一次重建输出流时跟随系统路由。

## 错误处理

后端返回稳定错误码，前端业务判断应使用 `code`，不要依赖 `message`：

- `USER_CANCELLED`
- `NO_TRACK_LOADED`
- `INVALID_PATH`
- `FILE_NOT_FOUND`
- `UNREADABLE_FILE`
- `UNSUPPORTED_FORMAT`
- `PLAYBACK_INIT_FAILED`
- `PLAYBACK_FAILED`
- `UNSUPPORTED_OPERATION`
- `INTERNAL_ERROR`

## 验证记录

- 2026-07-24：首次 `cargo check` 因当前 Windows 开发环境缺少 MSVC linker `link.exe` 阻塞。
- 2026-07-24：补齐工具链后复跑，发现 `rodio::OutputStream` 不能作为 Tauri managed state 直接跨线程共享；已改为 `AudioController` + 专用音频线程模型。
- 2026-07-24：`cargo check` 已通过，输出为 `Finished dev profile`，无 warning。
- 2026-07-24：新增默认输出设备变化检测；设备变化时自动暂停并释放旧输出流，继续播放时重建到当前默认输出设备。`cargo check` 通过。
- 2026-07-24：新增 `audio_state_changed` Tauri 全局事件；设备变化释放旧输出流后主动推送当前 `AudioPlaybackState`。`cargo check` 通过。
- 2026-07-24：将设备变化检测抽象为 `AudioDeviceWatcher` 层；Windows 使用原生 Core Audio `IMMNotificationClient`，fallback 才使用 500ms 轮询。`cargo check` 通过。

SP-016 的代码编译验证已完成；一次本地音频人工播放验证由 SP-018 继续覆盖。
