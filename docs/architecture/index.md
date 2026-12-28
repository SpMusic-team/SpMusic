---
doc_id: "INDEX-ARCHITECTURE"
title: "架构文档索引"
doc_type: "index"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-20"
updated: "2026-12-22"
source_documents:
  - "docs/README.md"
---

# 架构文档索引

## 媒体库设置

重新扫描行显示可见目录、播放列表和本地歌曲数量，按含歌曲的父目录、列表来源、歌曲路径分别去重。扫描期间保留已发布的数据，目录扫描完成后随快照更新。

CUE 分轨和播放列表重复条目沿用路径型描述符。只读虚拟路径由已扫描音频路径及保留的子项组成，分轨保存起止帧、音轨号和标签，播放列表重复项使用独立的条目标识。解码、时长、封面和标签读取使用实际文件，播放位置相对于分轨起点。写标签和回收文件不把虚拟路径转换成物理文件。M3U8 导出还原源文件路径，重复条目保留顺序。目录选择、手动移除、重排仍使用各自的条目身份。

桌面 WebView 按页保存媒体库偏好（spmusic.library.preferences.v1），插入位置沿用选择菜单存储。长音轨按规范化本地路径记录进度（spmusic.library.positions.v1），显式书签优先。统计沿用最近播放和播放最多两个存储。目录扫描只更新已选来源，完整扫描额外解析已登记播放列表。扫描时长未知时保留条目。library_export_playlists 通过原生目录选择器导出前端提交的自建列表及可选文件列表快照，文件名限于目标目录且不覆盖已有文件。取消不写入。目录快照缓存于 IndexedDB 的 spmusic.library.scans.v1，禁用启动扫描时优先读取。library_folder_versions 在工作线程中只遍历注册目录并返回文件树版本，用于合并目录变化及离线后重新接入。导出评分行使用 #EXT-X-SPMUSIC-RATING，选中导入评分时按曲目 ID 合并。library_delete_tracks 可选 keepPlaylistEntries 默认关闭，仅影响删除文件后是否保留不可用的播放列表关系。

这里记录模块边界、数据契约和跨层约定；新增能力及不兼容契约变化先在这里记录。

## 桌面歌词

播放页的 CC 按钮调用 desktop_lyrics_set_visible，Rust 在主窗口所在屏幕创建或销毁唯一的 desktop-lyrics 透明置顶窗口。浮窗订阅 desktop-lyrics-line 后向主窗口发送 desktop-lyrics-ready，主窗口按播放时间与歌词偏移发送当前原文、译文，无歌词时发送曲名与艺人。浮窗销毁时 Rust 发送 desktop-lyrics-closed 重置按钮。浮窗不创建音频会话，不读取文件，开关和位置仅在本次打开期间有效。

## 当前有效

- [系统托盘常驻、关闭行为与单实例契约](./system-tray-and-close-behavior.md) · `ARCH-SYSTEM-TRAY-CLOSE-BEHAVIOR` · active
- [聚合搜索的焦点与本地记录](./search-panel.md) · `ARCH-SEARCH-PANEL` · active

- [专辑分类的数据、导航与复用契约](./album-library.md) · `ARCH-ALBUM-LIBRARY` · active
- [架构目标：所有业务能力插件化与完整宿主](./all-business-plugin-system.md) · `ARCH-ALL-BUSINESS-PLUGIN-SYSTEM` · active
- [艺术家分类的数据、成员与导航契约](./artist-library.md) · `ARCH-ARTIST-LIBRARY` · active
- [专辑艺术家与作曲家分类的数据及页面复用契约](./contributor-library.md) · `ARCH-CONTRIBUTOR-LIBRARY` · active
- [流派分类双路径与页面复用契约](./genre-library.md) · `ARCH-GENRE-LIBRARY` · active
- [架构说明：歌词缓存与显式内嵌歌词边界](./lyrics-cache-and-embed-boundary.md) · `ARCH-LYRICS-CACHE-EMBED-BOUNDARY` · active
- [媒体库三页面（所有歌曲/文件夹/文件夹层次结构）数据关系与并包关系现状](./media-library-page-relationships.md) · `ARCH-MEDIA-LIBRARY-PAGE-RELATIONSHIPS` · active
- [最常播放分类与累计播放次数契约](./most-played-library.md) · `ARCH-MOST-PLAYED-LIBRARY` · active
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
