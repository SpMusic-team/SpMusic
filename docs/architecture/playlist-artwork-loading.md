---
doc_id: "ARCH-PLAYLIST-ARTWORK-LOADING"
title: "播放列表封面加载现状与性能优化边界"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-09-28"
updated: "2026-12-31"
source_documents:
  - "user request: 当前播放列表歌曲封面加载不完整，先思考方案，不更改代码"
  - "user request: 将完整方案写入文档"
  - "user request: 开干"
  - "docs/architecture/playlist-track-summaries.md"
  - "src-tauri/src/audio/playlist_summary.rs"
  - "docs/tasks/sp-022-playlist-scroll-performance-plan.md"
  - "docs/test/sp-022-playlist-performance-baseline.md"
  - "src/features/player/components/PlaylistPanel.tsx"
  - "src/features/player/components/PlaylistCard.tsx"
  - "src/features/player/components/PlayerShell.tsx"
  - "src/features/player/components/PlayerSurface.tsx"
  - "src/features/player/hooks/useArtworkVisualResource.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
  - "src/features/player/model/playlistSongLayouts.ts"
  - "src/features/player/services/audioCommands.ts"
  - "src/features/player/styles/player/playlist-panel.css"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "src-tauri/src/audio/cover_cache.rs"
  - "src-tauri/src/app_paths.rs"
  - "docs/changes/bugs/BUG-0016.md"
  - "docs/changes/bugs/BUG-0017.md"
  - "docs/decisions/2026-07-09-document-metadata-standard.md"
  - "docs/test/opt-0018-round14-15-first-screen-and-playback-memory-2026-12-14.md"
  - "docs/test/opt-0018-round16-fallback-pinning-and-path-cache-ablation-2026-12-14.md"
  - "docs/test/opt-0018-round17-large-png-streaming-and-playback-landing-2026-12-14.md"
  - "docs/test/opt-0018-round18-layer-release-and-verified-path-reuse-2026-12-14.md"
  - "docs/test/opt-0018-round19-pipeline-latency-and-publish-batching-2026-12-14.md"
  - "src-tauri/src/audio/cover_pixels/playlist_resize.rs"
  - "src-tauri/src/webview_memory.rs"
  - "src-tauri/src/webview_memory_mode.rs"
  - "src/features/player/services/playlistCoverScheduler.ts"
  - "src/features/player/services/playlistCoverPathLane.ts"
  - "src/features/player/hooks/usePlaylistMemoryTarget.ts"
  - "src/features/player/hooks/usePlaylistTileRenderWindow.ts"
  - "src-tauri/src/webview_gestures.rs"
  - "docs/test/opt-0018-round32-fast-sweep-throttle-and-virtual-host-2026-12-15.md"
---

# 播放列表封面加载现状与性能优化边界

## 摘要

2026-09-28 的工作树已实现此前的封面完整性方案：列表没有固定 40 首资格截断，按真实视口与附近区域调度，列表缩略图可请求 128、256、512px，并管理有限并发、预算、重试和换图 URL。此前本文关于“仍截断 40 首”“只有 256/512px”“方案尚未实施”的叙述已经过时。

当前性能主因尚无 Release/WebView 基线。[SP-022](../tasks/sp-022-playlist-scroll-performance-plan.md) 先测量，再分别决定有界磁盘缩略图缓存、网格虚拟化或图片传输优化；本文件给出候选实施前必须守住的边界，不表示它们已经批准或完成。

## 范围与质量属性

本文覆盖列表几何需求、前端缩略图资源、Tauri 像素命令、Rust 原图缓存及候选衍生缓存。播放器大图通道只作为隔离边界。网络封面、媒体库数据库、音频引擎、标签写回和播放状态机不在范围内。

| 属性 | 当前约束与待验证点 |
| --- | --- |
| 完整性 | 稳定视口中有效封面最终应全部显示；无封面、坏图与安全限制需单列。真实 WebView 尚未完成完整性验收。 |
| 内存 | 前端列表受管资源目标为 48 MiB，优先保留屏内和转场资源；极端可见集合超预算时会告警。该预算只覆盖整表缩略图通道，与"当前曲目前后各 3 首"的解码封面预热窗口相互独立。账本不等于 Renderer/GPU 总内存，需 Release 实测。 |
| 吞吐 | 前端元数据和视觉补水分别最多两个活动任务；Rust 列表解码单门串行，播放器封面使用独立解码门。列表标签摘要是第三条有界通道：每 scope 1 个在途批次、跨 scope 串行、进程内 4 个读线程。时长通道是第四条有界通道：每批 ≤256、进程内 ≤8 个探测线程、`DURATION_GATE` 批间串行、前端同一时刻 1 个在途批次。不能通过无限并发掩盖延迟。 |
| 启动 | 不在打开列表时预解码整库（不打开解码器、不解码音频、不生成封面），也不在启动时同步扫描整个衍生缓存；允许在列表激活时批量**只读标签**（`audio_probe_playlist_track_summaries`，每批 ≤256、纯读、不写盘、不读 sidecar 歌词），它不构成解码或封面工作。时长缓存为进程内、无预热、启动时不扫描任何索引（见 [playlist-duration-cache.md](./playlist-duration-cache.md)）。 |
| 权限 | 像素命令只读取应用缓存根目录下 `audio/covers` 中经过校验的普通文件；候选缩略图只能写入应用缓存目录，不新增任意文件或网络权限。 |
| 可维护性 | 组件负责可见几何，前端资源层负责需求和 URL，Rust 负责受限读取、解码与缓存。持久化缓存不能持有 DOM 或播放状态。 |

## 当前数据流与契约

```mermaid
flowchart LR
  List[PlaylistPanel 真实视口及预取] --> Front[useAudioPlayer 需求和资源账本]
  Front --> TS[audioCommands 列表像素适配]
  TS --> Command[Tauri 列表封面命令]
  Command --> Rust[cover_pixels 路径校验与解码]
  Original[应用缓存 audio/covers 原图] --> Rust
  Rust -->|SPXR v1 RGBA| Front
  Front -->|BMP Object URL| Card[PlaylistCard]
  Player[播放器大图请求] --> Separate[独立 latest-wins 解码门]
```

1. [PlaylistPanel.tsx](../../src/features/player/components/PlaylistPanel.tsx) 挂载全部筛选后的卡片，滚动、`ResizeObserver`、窗口尺寸与 DPR 变化时，在动画帧里计算真实可见、附近一屏和转场保留集合；播放栏遮挡会缩小真实可见范围。当前几何计算仍遍历全量挂载卡片。
2. [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 优先处理真实可见、首曲、播放栏和转场保留需求，余量才供预取；根据封面 CSS 尺寸和 DPR 选择 128/256/512px；**首曲 hero 例外**：按 hero 的实测布局宽 `ceil(clientWidth × DPR)` 选 1024/1536 档（`services/heroCoverEdge.ts`），且只有 path 通道接受这类档位。64 MiB 是应用侧受管预算而非硬性进程上限（hero 提档后由 48 提升，推导见 `hero-cover-sharpness-plan.md` §7.2），与播放页封面预热窗口独立。元数据补水与封面补水各有有限任务数，过期结果不会写入新列表。列表行文本另有独立的只读标签摘要通道（见下方第 6 条），它只以 scope 键缓存、不写补水状态。
3. [audioCommands.ts](../../src/features/player/services/audioCommands.ts) 的列表输入为 `clientId`、原图 `filePath`、`maxEdge` 和 `windowGeneration`。Rust 的**路径通道**允许列表档位 128/256/512/1024/1536px（`ALLOWED_PATH_MAX_EDGES`），用于 hero 大图；**像素通道**仍只允许 128/256/512px，因为该通道把 RGBA 解码进受管预算。2048 暂缓，播放页通过独立的 `audio_load_cover_pixels` 命令请求大图。高分辨率模式在标准档位不超过 1024px 时使用 1152px，较大画框仍使用 1536px。1152px 仅用于播放器，列表两条通道的白名单保持不变。超过 1024px 时，仅预解码前后直接相邻曲目，远处曲目保留元数据预取。列表会话代次在列表资源会话失效时更新，不随每次普通滚动递增。
4. [cover_pixels.rs](../../src-tauri/src/audio/cover_pixels.rs) 校验原图在应用缓存 `audio/covers` 内、不是符号链接且是普通文件；限制原图字节、尺寸和解码量。当前每次未被前端驻留资源满足的请求都读取原图、完整解码、按 Lanczos3 缩放，并返回 SPXR v1 RGBA 像素。列表请求共享串行解码门，和播放器大图解码门隔离。
5. 前端将 RGBA 转成未压缩 BMP Blob URL 给 `<img>`。升级换图时保留旧 URL 及更早回退链，等使用者真正加载新图后才撤销；失败恢复不能把仍在使用的旧图登记为自身的待撤销 URL。Object URL 释放和 WebView 原生图片内存需分别观察。
6. 列表行文本走**独立的只读标签摘要通道** `audio_probe_playlist_track_summaries`（[playlist_summary.rs](../../src-tauri/src/audio/playlist_summary.rs)），契约见 [playlist-track-summaries.md](./playlist-track-summaries.md)。它每批 ≤256 条、按 scope 分块、只读标签（`read_cover_art(false)`），不打开解码器、不写 `audio/covers`、不读 sidecar `.lrc`、不写 `playlistTrackMetadata`，也不改变上面任何封面通道、预算或代次语义。

当前实现**缩小像素尺寸，但没有把列表响应压成 JPEG/WebP**。SPXR 头部与 RGBA 数据是现行跨端契约；候选性能方案不得悄悄改变它。

## 原图缓存边界

[cover_cache.rs](../../src-tauri/src/audio/cover_cache.rs) 解析音频标签时，以嵌入图片原始字节的 BLAKE3 哈希及 MIME 对应扩展名，写入 `AppPaths::cache_dir()/audio/covers`，并把路径交给曲目元数据。写入失败可回退数据 URL。目前原图写入使用直接 `fs::write`，没有原子发布、容量/文件数淘汰或启动清理；“路径名含内容哈希”不能等同于磁盘空间有界或文件完整性已经验证。

候选衍生缩略图缓存应使用独立子目录，例如 `AppPaths::cache_dir()/audio/thumbnails`。它只能缓存从上述已校验原图生成的结果，不能接收前端传来的任意缩略图路径。衍生缓存可以有自己的硬上限，但若不同时治理原图缓存，**整个应用封面磁盘占用仍不是有界的**。原图淘汰会影响现有 `filePath` 引用，不能作为衍生缓存清理的隐含副作用；若阶段 0 显示原图增长本身不可接受，需由 PM 单独界定原图生命周期与协调方案。

## SP-022 阶段 0 的分流条件

在同一 Release 构建、素材、操作脚本和冷/热定义下，记录可见需求到 `<img>` 加载的分布、滚动帧、前后端排队/读图/解码/缩放/BMP 耗时、重复解码、挂载卡片数、Rust/Renderer/GPU 内存及磁盘占用。记录每轮原始数据和测量限制，不用单次开发构建观感裁决。具体样本规模、轮次、目标和验收按 SP-022 执行。

| 观测主因 | 可进入独立方案评审的条件 | 未满足时 |
| --- | --- | --- |
| 重复原图读取、完整解码和缩放 | 同一内容与档位的重复工作占可见延迟主要部分，热缓存的后端收益可测，冷路径和磁盘成本可接受。 | 保持当前受限解码；检查元数据等待、调度或外部磁盘 I/O。 |
| 全量 DOM、几何或布局 | 长列表时挂载数、几何扫描/布局长任务与掉帧相关，缩略图就绪并非主要等待。 | 不因曲目总数大就默认虚拟化。 |
| RGBA 传输及主线程 BMP 转换 | 分段计时和 A/B 证明其占主要部分，且候选格式在目标 WebView 有实际净收益。 | 保留 SPXR v1，避免无证据协议迁移。 |

真实 WebView 自动采集若受限，静态调用链和受控 Rust 代理可证明“重复解码的后端浪费”，却不能证明它是用户可见卡顿主因。PM 已批准把本轮收窄为可回退的 Rust 后端缓存探索实验：同一哈希/档位在 Release 代理中至少五轮冷/热配对，记录读取、解码、缩放、候选命中、CPU 和磁盘，热收益必须超过轮次波动且冷路径不能明显退化。此时只能声明后端代理结果，WebView 端到端延迟、帧率与内存仍待验收；若代理差异不稳定，应停止该实验。虚拟化与协议优化仍按完整阶段 0 证据选择。

## 候选一：有界磁盘缩略图缓存契约

本轮仅实施 PM 批准的探索实验，不据此宣称正式性能验收完成。Rust/Tauri Agent 拥有生成、读取、淘汰和恢复；前端维持现有视口调度、SPXR 响应和 Object URL 所有权。

- **键**：`实际读取的原图内容 BLAKE3 + maxEdge + 变换版本 + 磁盘编码版本`。沿用现有有界原图读取并对实际字节哈希，不仅信任路径名中的哈希；因此热命中仍可能读原图，但不再完整解码和缩放。原图路径、曲目 ID 或修改时间不能单独当键。`maxEdge` 在路径通道取 128/256/512/1024/1536、在像素通道取 128/256/512；方向校正、缩放算法、像素格式或编码改变必须提高版本。原图同名内容改变时不得命中旧图。
- **读写与安全**：只读已按现有规则校验的原图；缩略图路径由 Rust 从键派生并限定在专属目录，拒绝符号链接/非普通文件和越界路径。缓存命中仍校验版本、尺寸、长度及编码完整性，输出不得突破现有像素限制。缓存文件不能成为前端可指定的任意文件读取入口。
- **原子发布**：在同目录以唯一临时文件独占创建，完整写入并刷新后原子发布为不可变键文件；并发同键写入至多保留一份有效结果，失败或崩溃残留的临时文件可清理。Windows 上目标已存在的冲突要安全处理，不能覆盖正在读的有效文件或把半成品暴露为命中。
- **容量与清理**：字节和文件数都要硬上限，写入前为待写文件留出预算；清理只处理衍生目录，不能递归删除 `audio/covers`。用可复现的最近使用记录或等价顺序淘汰；限制每次启动/请求的扫描与清理工作量，异常中断后最终收敛到上限。容量数值和清理节奏由后续任务依据基线决定。
- **文件格式与损坏**：探索阶段可存带版本、键摘要、长度和数据校验的 SPXR v1 响应，热命中无需再解码小图，跨端仍返回原有 SPXR v1 字节。缓存读失败、头部/长度/校验错误视为 miss，隔离或删除坏条目后回源原图并重建；不要把磁盘缓存故障直接包装成用户可见的“无封面”。原图本身无效时仍沿用现有错误语义与安全限制，不无限重试。
- **跨端兼容**：首版优先保持 `audio_load_playlist_cover_pixels` 输入、SPXR v1 RGBA 输出及 `CoverPixelsError` 结构；缓存只改变 Rust 内部快路径。播放器大图请求和列表会话身份不因缓存命中而串用。淘汰不能撤销前端已有的 Blob URL。

验收至少验证同键热请求不再完整解码原图、源变更失效、损坏/写入中断回源、并发同键、文件数和字节上限、原图仍可访问，以及列表替换和播放封面不回归。若收益不足或磁盘无法收敛，应停用新读写路径并保留现行受限解码；清理新目录不影响原图。

### 阶段 0A 冷路径：后台写入探索边界

同进程交错 Release 代理测得缓存冷路径比旧解码路径慢约 196–258ms/83 张，约 5–6%；写入、`sync_all` 和逐项预算扫描合计约 213–228ms。当前这些操作发生在列表串行解码门内。值得单独验证把**持久化**移出响应关键路径，但不能仅凭这组数据断言 WebView 首屏或滚动已改善。先分段核对扫描与刷盘的成本；若简单减少重复扫描即可消除退化，不必引入常驻队列。若采用后台写入，须满足：

1. **单写者与返回顺序**：源文件仍按现有上限读取、计算内容哈希并完成解码；在最终列表会话有效性检查后，把不可变键与完整 SPXR v1 结果非阻塞交给一个应用拥有的低优先级单写者。入队成功只代表待持久化，不能作为响应成功条件。释放列表解码门和返回前端不等待预算扫描、`sync_all` 或清理。队列写入仅处理 `audio/thumbnails`，不接触原图。
2. **有界内存与背压**：同时限定排队项数与排队 SPXR 字节，活动写入也计入内存；实验可先用 128 项、32 MiB 作为待测上限，超过任一上限就跳过本次持久化，直接返回刚解码的图，不在列表解码门内阻塞等空位。编码头可流式写，避免再复制整张 SPXR。记录入队、跳过、待写字节、高水位与完成时间；最终限额须按 Rust 进程峰值修订。
3. **同键并发与可见性**：待写映射以完整缓存键索引并持有已解码的不可变响应；同键后续请求先读此映射或已发布磁盘文件，不能在落盘前重复完整解码。同键只保留一个写任务，晚到请求不替换更早的有效响应。源内容改变会得到不同键；列表会话失效禁止旧响应回前端，但已入队的内容寻址写入可作为可丢弃的缓存预热，不能无限抢占新需求。写成、跳过或失败后都释放映射与字节预算。
4. **磁盘与清理**：单写者串行执行现有版本/校验封装、双上限预算、同目录独占临时文件、完整写入和原子发布；临时文件占用要进入磁盘预算。清理应批量或增量进行，避免每张重新扫描全目录；目录异常膨胀时不得无限扫描或写入无界新文件，并应能在后续有限步骤收敛。读者遇到与淘汰竞争导致的缺失或损坏，只按 miss 回源；Windows 删除失败时跳过该候选，不把已打开文件强制视为可淘汰。
5. **关闭与失败**：应用退出时停止接收，丢弃尚未写入的任务；当前写入可在有限退出宽限内完成，不得无限阻塞退出。异常终止只留下未发布的临时文件，下一次按有界清理规则删除。队列关闭、入队失败、磁盘已满、权限不足和写入失败均只影响未来热命中，不能把已解码成功的当前请求改为错误，也不能扩展现有 TS/SPXR v1/`CoverPixelsError` 契约。失败和跳过必须可观测，不得静默伪装成缓存命中。

对照实验应在同一 Release 二进制与同一匿名样本上交错旧阻塞路径、同步写路径和后台写路径，各至少五轮；分别报告**响应冷延迟**、队列最终排空时间、排空后真正的热命中、跳过数、Rust 内存/CPU、磁盘占用和其他请求并行时的干扰。热轮必须在后台队列完成后开始，不能把仍在内存的待写映射当作持久化命中。若冷响应收益不超过波动、队列导致内存/磁盘高水位或热命中率下降，应回退后台写入并保留当前同步缓存实验。正式 WebView 验收仍未完成。

## 候选二：网格虚拟化契约

仅在 DOM/布局证据占主因时实施，由 Frontend Agent 持有。虚拟化必须让挂载卡片数随视口和明确定义的预取行数增长，保留曲目 ID 与索引顺序的稳定映射；搜索、选择、键盘焦点、初始当前曲定位、滚动恢复、全部布局和滚动方向变化都要保持行为。`visibleIds` 应依据真实滚动容器及播放栏遮挡计算，不能重新引入固定人数资格截断；转场使用者需在卸载卡片前保持封面引用，直到动画结束。虚拟化若导致错位、焦点丢失、封面永久缺项或旧 URL 误撤销，应独立回退，而不改 Rust 像素契约。

## 候选三：图片传输优化契约

仅在分段计时和 A/B 证实传输/BMP 是主因时实施，先由 Architecture Agent 定义版本化 TS/Rust 协议，再由 Rust/Tauri 与 Frontend Agent 分段落地。新格式须显式声明 MIME/像素布局、尺寸、字节长度、方向与颜色处理，保留源路径校验、档位、输出上限和列表会话失效检查；解码失败有可机器判断的错误或回退路径。不能让一端先单独改变 `SPXR v1` 的语义。比较端到端图片显示时间、CPU、峰值内存与高 DPR 清晰度后，才可替换现行路径；播放器大图通道保持独立。

## 媒体库长列表的滚动窗口

歌曲列表和分类卡片通过 [useCollectionRenderWindow](../../src/features/player/hooks/useCollectionRenderWindow.ts) 共用滚动计算。所有歌曲、队列、书签、流、最近记录、评分列表、分类详情、文件夹和搜索结果沿用各自的布局与排序。专辑、艺术家、专辑艺术家、作曲家、年份和流派总览按实际列数计算行区间。一个面板内有多个列表时，各自按与视口的交集取行。

- 普通滚动保留上下各六行。非滚轮快速跨越五行以上时，长列表同步挂载可见行与两侧各一行。静止 240 ms 或收到滚轮、键盘输入时恢复原预备范围。渲染仍以歌曲或分类标识为键，避免焦点变化替换按钮。返回分类或文件夹时等待真实行距和列数提交，再恢复保存的滚动位置。
- [useAllSongsWindow](../../src/features/player/hooks/useAllSongsWindow.ts) 与播放列表详情、歌单预览对至少 12 个可见封面且宿主已报告至少四个许可的窗口，复用播放列表的 256 px 曲目路径成对请求。候选曲目按原顺序查找。目录读取、主图、预取和像素回退仍受原并发上限约束。本地文件路径离开窗口时无需扫描文档，临时 blob 仍需核对显示和租约。
- 播放列表管理、侧栏和添加到播放列表弹窗沿用 [useLibraryArtwork](../../src/features/player/hooks/useLibraryArtwork.ts) 的可见性观察，复用预览路径集合。这些入口没有切换到歌曲网格的虚拟滚动。

## 历史回归与验证责任

[BUG-0016](../changes/bugs/BUG-0016.md) 的无界图像工作、Canvas/像素传输和 WebView2 回收高水位要求继续维持有限并发、输入上限及长时间往返内存验证。[BUG-0017](../changes/bugs/BUG-0017.md) 的播放器转场会话要求列表优化不清空当前播放图、不重放旧图层，也不提前撤销仍在显示的 URL。升级失败后必须保留完整回退链，包括连续失败与迟到事件。

Test Agent 独立提供阶段 0 及获批方案的同条件复测；PM Agent 决定性能目标、优先级和是否批准独立分支。架构文档的候选条件不能代替实施授权，也不能把代理数据表述成真实 WebView 验收结果。

## Windows 低内存启动

播放页与曲库切换时，前端按播放页实际挂载状态协调 WebView2 内存目标。进入列表时等播放页退出并卸载后再请求降低内存占用。封面就绪后，返回操作在同一次更新中挂载播放页、显示背景并请求恢复普通目标，不再单独等待两帧预绘。共享封面、控制栏和背景默认用 200 毫秒完成过渡。搜索页直接隐藏播放页，仍按搜索页可见状态处理。窗口失焦策略保持不变。

播放页首次锁定封面拖动方向后，标准画质请求 WebView2 降低内存目标。高分辨率画质只在 `get_webview_memory_mode` 确认当前进程处于普通模式时发送同一提示，避免与低内存模式的启动策略叠加。同一次停留期间，反向拖动、松手和切换歌曲沿用同一目标，不主动触发垃圾回收。返回曲库时先恢复普通目标，等播放页卸载后再按列表状态切换。节省内存画质沿用原有切页策略。这个运行时提示不改变启动时的低内存模式偏好。

两种模式下，[Windows 主程序构建脚本](../../src-tauri/build.rs) 都在应用清单中保留 Common Controls 6 并请求 `SegmentHeap`。支持该设置的 Windows 版本可通过分段堆管理主程序的短期分配，减少冷加载后留下的私有提交。该设置属于 SpMusic 可执行文件，不改变 WebView2 子进程的分配器和用户的模式偏好。分进程测量见[第 51 轮报告](../test/opt-0018-round51-gpu-residency-2026-12-20.md)。

Windows 默认启用 WebView2 低内存模式。启动时，后端读取应用配置目录里的 `webview-normal-memory` 标记文件。有文件时采用普通模式，无文件时采用低内存模式。设置关闭低内存时创建标记，打开时删除标记。标记读写失败会报告错误，启动时读取失败会记录警告并按低内存模式启动。

`get_webview_memory_mode` 和 `set_webview_memory_mode` 返回已保存的偏好、本次运行的模式，以及宿主是否强制启用低内存。非 Windows 上读取返回空值，设置项仅在 Windows 桌面应用显示。设置写入成功后，下次完整启动 WebView2 时生效。旧快捷方式的 `--low-memory` 参数已无须使用，和普通入口一样遵循已保存的偏好。

在 2880 × 1920、200% 缩放的桌面上，强制低端设备模式会在播放页和歌单来回切换时出现矩形缺块。应用不再追加 `--enable-low-end-device-mode`。宿主显式设置该参数时仍保留并报告强制状态。验证时需完整退出后重启，检查实际窗口中的歌词、控制栏和封面网格。页面透明度无法反映局部缺块。

普通模式在宿主未指定 `--js-flags` 时请求 `--js-flags="--memory-balancer --max-semi-space-size=8"`，将新生代单个半空间上限设为 8 MiB，让 V8 在连续切换封面的分配高峰中动态调整堆增长空间，保留默认分配器设置。仅低内存模式在宿主未指定 `--js-flags` 时请求 `--js-flags="--optimize-for-size --heap-growing-percent=10 --max-semi-space-size=1"`。该设置调整 V8 的堆增长策略和新生代半空间大小，影响整个 WebView，可能增加回收频率和帧间隔。宿主已指定 V8 参数时保留原值。该策略不设置内存硬上限，运行时升级后需复测两种模式和播放页。见[第 62 轮长测](../test/opt-0018-round62-young-2026-12-21.md)。

Windows 两种模式均沿用宿主的图形合成设置。第 34 轮强制全窗口软件合成会导致播放页持续卡顿，第 35 轮已撤回。性能回归应同时覆盖歌单滚动及进入播放页后的持续渲染。

Windows 两种模式均由 WebView2 和宿主决定栅格化方式、线程数与零拷贝策略。已撤回第 35 轮的双线程软件栅格化与零拷贝参数，以降低高分屏切换页面时部分图块来不及绘制的风险。验证时需完整重启，并检查高分屏双向切换及首屏封面加载。

仅低内存模式请求使用 PartitionAlloc 较小的线程缓存和空闲块保留范围。宿主已传入 `--enable-features` 或 `--disable-features` 时保留其设置。两种模式均请求跳过可选的 DX12 信息采集进程，保留主 GPU 进程和合成。宿主已有 GPU 禁用或专门的采集配置时不追加该请求。两项策略仅在 WebView 启动前配置，不修改封面尺寸、缓存文件或系统工作集。见[第 44 轮诊断](../test/opt-0018-round44-residency-2026-12-19.md)。运行时可能忽略内部开关，更新 WebView2 后需复核实际缓存和进程树。

密集列表的占位背景始终可用。进入加载状态后，卡片先等待 250 ms，再给仍未完成的卡片创建脉冲动画，并从原有 350 ms 加错峰的延迟中扣除已等待时间。切换状态或卸载时取消定时器并清理临时样式。关闭动画与减少动态效果继续优先。

第 45 轮将 `PlaylistCoverImage` 接收图像资源对象时（包括卡片、侧栏与歌单头图）的 DOM 解码提示设为 `auto`。路径预加载器继续异步验证资源，展示时由浏览器调度解码，直接传入 URL 的封面仍用 `async`。这保留了原有占位、加载动画、首次清晰淡入、回访和错误回退逻辑。[本机 WebView2 的分配对照](../test/opt-0018-round45-image-allocations-2026-12-19.md)显示，强制异步显示不同缩略图时有一条原生分配栈持续增长。更新运行时后需复测该栈、144 字节分配档与播放列表帧间隔。

播放页使用封面氛围背景时，列表和搜索关闭后通过低优先级选择器设置 `translateZ(0)` 和 `will-change: transform`，提示 WebView 单独合成背景画布，减少切换曲目大图时文档层重复栅格化。保留父层滤镜、现有画布像素和动画。具体分层由运行时决定，验证时同时检查切换长帧、稳定播放和列表性能。密集列表面板不设置滚动分层提示，该提示在低内存反向拖动中出现端点超差且增加 GPU 内存。见[第 37 轮](../test/opt-0018-round37-player-raster-2026-12-19.md)和[第 41 轮实测](../test/opt-0018-round41-layers-2026-12-19.md)。

## 密集歌单拖动时的封面显示

第 309 轮起，虚拟窗口在滚动回调开始时先调用面板的滚动处理函数，让本次快拖分类在选择紧缩窗口前生效。面板按事件对象去重，保留独立监听以覆盖虚拟窗口关闭的布局。清理时只解除当前处理函数的引用。首段重复绘制减少，但快速跨屏期间卡片可能来不及挂载，详见[最终验收与选版](../test/opt-0018-final-acceptance-2026-12-27.md)。

第 303 轮的紧缩网格沿用 120 ms 快拖合并窗口。重新起拖时如果只缺部分边缘内容且上次提交已超过合并窗口，先等已有调度器的 16 ms 短回调。期间若旧窗口完全离开视口，直接按新位置补齐。松手时取消仍在排队的补行，按最终位置结算。

第 302 轮起，歌单详情的 2 级网格在快速滚动结束时，可通过 `PlaylistArtworkDemand.settledEdgeIds` 指明预取范围中离视口最近的一行。媒体库浏览路径在密集落点原有的 220 ms 预取等待期内，只在可见项已就绪且没有活动任务时，顺序处理该行仍有订阅、同路径与版本的 256 档缓存已展示过的资源。缓存判断本身不发请求。后续走原校验、解码和发布流程，缓存失效仍有正式恢复路径。该提示不会扩大可见需求，也不会为其他页面改变默认优先级。

第 48 轮起，虚拟网格有行测量数据时，PlaylistPanel 用每行的起始下标与不含末端的结束下标表示封面需求。playlistArtworkTrackIds 按原有可见性、方向与预取距离排序，再从同一份曲目快照按行内顺序展开 ID。DOM 测量回退保留单卡 ID，纯文本模式仍将所有排序后的 ID 用于元数据请求。行排序仅影响请求优先级，不改 DOM 行键或动效。见[第 48 轮测试](../test/opt-0018-round48-row-order-2026-12-20.md)。

第 36 轮的等高紧缩网格按视口可容纳的行数、部分可见行和两侧缓冲计算循环行键。合并的连续区间更长时以实际长度为下限，避免键冲突。只复用中间行和按钮，清晰图片仍按曲目身份挂载。停稳后恢复 DOM 阅读顺序。

第 49 轮起，窗口和面板共用实际行偏移计算的等高结果。在无焦点占用的等高紧缩窗口中，如果中间区域比循环槽容量少一行，且下一行仍在末尾固定行之前，则额外挂载下一行的真实按钮。这样部分可见行进出视口时，空槽无需反复销毁和创建一整行子树。可见区、预取需求和键盘定位仍使用原来的几何范围。见[第 49 轮测试](../test/opt-0018-round49-compact-slots-2026-12-20.md)。

紧缩滚动窗口完全离开已挂载区时，只有此前已提交相同容量的紧缩窗口，才允许按连续快拖合并。尺寸重测会更新时间戳，但普通窗口不能替代第一次跨屏挂载。[第 38 轮](../test/opt-0018-round38-reverse-2026-12-19.md)按方向统一绕过合并时端点超差增多，已撤回。[第 39 轮](../test/opt-0018-round39-window-2026-12-19.md)保留首帧修正，同一紧缩布局内不额外强制换向同步提交。

路径预加载器的 24 个复用位置包括空闲元素和等待下一宏任务归还的元素。同步命中在清除地址前预留位置，未取得位置的元素先解除监听并移交无窗口文档再清除地址。此规则防止同批命中在归还时溢出，池重置后旧定时器不能写入新池。详见[第 36 轮实测](../test/opt-0018-round36-row-reuse-2026-12-18.md)。

第 35 轮仅对使用虚拟窗口的 2 级网格缩短正式封面淡入，时长为主题快速动画的 37.5%。原生滚动条未派发 pointerup 时，连续 36 ms 无滚动就恢复可见区请求，其他布局仍为 64 ms。快拖停止后，非顶部且至少 64 首可见的详情页将可选预取延至 500 ms，其他情况沿用 250 ms。可见项与错误恢复不等待预取。

卡片沿用原来的占位、加载脉冲和正式封面淡入。快拖期间只调度正式缩略图，不单独读取内嵌图片生成低清预览。复用行和按钮时，图片组件按曲目身份重新挂载，避免把上一首的图片、淡入进度或加载完成状态沿用到下一首。遵循已有的首屏和减少动态效果设置。第四、五轮实验中的预览命令与包含预览的覆盖率已停用。

## 2026-12-13 歌单首次打开与滚动窗口

布局 2 从歌单概览进入浏览详情时，可以在点击事件内先提交顶部曲目的正式缩略图请求。仅对应歌单与扫描快照可接管这些请求。实测可见范围发布后按窗口需求调度，曲目路径与页头大图仍分开处理。原生宽度已知且至少为 4 时，优先级 1 的 256 px 首屏曲目路径允许在导航阶段排到 24 个请求，实测窗口阶段排到 12 个。若原有宽度更大则保留原宽度。该调整不改变原生解码许可、缓存格式和命令契约。

密集网格独立测量行高，开头先挂载可见卡片、近邻和焦点行。快拖停稳后，布局 2 的卡片挂载缓冲缩到每侧一行，封面预取也覆盖两侧各一行。再次滚动恢复常规预取。滚轮和键盘可恢复常规挂载范围。等高中间行在移动和停稳两种状态间复用，停稳后恢复曲目顺序。选中、焦点和首尾固定行独立处理。测试方法见[连续首访复测](../test/opt-0018-repeat-first-visit-round11-2026-12-13.md)。

可见图片和预加载器不共用元素。临时元素的复用上限和同步命中归还规则见上方第 36 轮说明。超时、取消和失败的请求不归还复用池。

第 50 轮起，路径预加载器按 AbortSignal 共享取消监听。使用弱键映射保存每个信号正在等待的任务，成功、失败、超时或单独取消后移除该任务。窗口关闭时只取消仍在等待的任务，已经归还并被其他窗口复用的图片不受影响。没有传入信号的任务继续通过原有的单项取消入口处理。调度器保持独立的取消语义。见[第 50 轮测试](../test/opt-0018-round50-warm-images-2026-12-20.md)。

第 56 轮起，密集落点的相邻 256 px 请求可使用 audio_load_track_thumbnail_path_pair。输入为固定两项的 inputs，必须属于同一个 clientId 和 windowGeneration。每项独立经过原生请求上限、窗口有效性和解码预算检查，按输入顺序分别返回 Ok（缩略图或空值）或 Err。单项未配对时下一次定时器走原命令。常规单项、大图和播放封面不要求配对。详见[双项请求实验](../test/opt-0018-round56-pair-2026-12-21.md)。

第 251b 轮起，新增向后兼容命令 `audio_load_track_thumbnail_path_batch`（`src-tauri/src/lib.rs`、`src/features/player/services/audioCommands.ts`），在同一宏任务（`setTimeout(..., 0)`）内按窗口合批最多 16 项 `256 px` 密集视口请求；1 项仍走 `audio_load_track_thumbnail_path`，2 项继续走 `audio_load_track_thumbnail_path_pair`，3–16 项走 `_batch`，跨窗口/跨代请求自动退回单项路径。每项独立并发进入既有有界解码许可队列并按输入顺序返回 `Ok`/`Err`，实测 5 圈 `ipc.localhost` 请求数从 `1,062` 降至 `670`（`-36.9%`）。

曲目路径未命中且编码完成后，先释放解码许可，将 JPEG 交给原单写者，同时在当前阻塞线程复核源指纹并写入源索引。该索引只记录源文件与封面内容的关系。即使索引已写入，仍须等待对应尺寸的衍生文件完成发布及校验才可返回，后续命中索引但衍生文件缺失时回源。详见[索引写入对照](../test/opt-0018-round57-index-overlap-2026-12-21.md)与[组合复测](../test/opt-0018-round61-combined-2026-12-21.md)。

第 54 轮起，预加载器设置地址后立即检查 complete 和 naturalWidth。同步命中时跳过加载与错误监听、请求超时定时器和取消订阅，仍按第 36 轮规则延迟归还元素。异步请求继续使用共享取消监听。见[第 54 轮测试](../test/opt-0018-round54-sync-hit-2026-12-21.md)。

播放歌单的曲目路径在临时图片尚未加载完成时，向对应任务登记取消函数。新需求不再包含该曲目时，立即清理临时图片并让同一曲目可以再次入队。卸载和重置时同样清理。原生命令、仍在需求内的预取和已展示的图片不受影响。此路径只释放尚未完成的请求，不回收 WebView 的已解码缓存。见[第 43 轮测试](../test/opt-0018-round43-predecode-2026-12-19.md)。

离开顶部后，若浏览歌单可见路径或播放歌单可见曲目达到 64，预取等待当前可见请求结束，逐个读取附近封面。浏览详情停稳后，已知原生宽度至少为 4 时，可见曲目的 256 px 路径请求可以沿用首屏实测窗口的 12 个排队位置。快拖、像素回退和背景任务不使用这个扩展。替换单张图片时，新增与同时淘汰的路径一起通知订阅者。

布局 2 的密集网格单步移动达到六行时立即采用快拖需求。停顿超过 96 ms 后的首步若达到一行但未进入快拖，最多等待 28 ms 判断是否继续移动，松手可提前结束等待。快拖中每侧保留一行屏外卡片，松手后独立的封面需求也覆盖每侧一行，滚轮和键盘恢复正常预取。

布局 2 在行高可测时，普通滚动沿用渲染窗口的前后各六行预取范围。播放队列对已发布且可直接复用的行图按编码字节加解码字节计入 96 MiB 预算。仅在详情可见且非快拖时应用，要求来源和尺寸一致，无过期标记、活动读取或等待确认的替换。新读取、重试和不满足复用条件的行图仍预留最坏像素回退成本。独立的在途预算及 180 个可选项上限不变。

原生解码在可用逻辑处理器数达到 12 时允许 6 个并发任务，其余机器保持原先的 1 至 4 个。后台预热最多使用 3 个。列表阻塞线程对源图按解码字节估算共享 12 MiB 配额，达到 8 MiB 的单张图片占用全部配额，单图仍受原有尺寸与分配上限约束。完整帧预缩小到阈值以下后归还差额。已有任务等待空间时，后续小图不能绕过它。播放器完整图、磁盘命中绕过帧配额。配额不包括编码器临时缓冲、输入文件或 WebView2 内存。

### Windows 列表小图的缩放解码

Windows 的 128/256 px 列表图片使用 t4 变换版本，路径与像素缓存同步更新。其他档位及非 Windows 构建沿用 t3。原始封面不变，旧缩略图按现有容量预算淘汰。新增使用现有 windows 依赖的系统成像组件 WIC，仅在原生阻塞线程内处理已校验的内存字节，不新增命令、路径权限或外部服务。

对尺寸适中的顺序编码 RGB JPEG，向系统 JPEG 解码器请求缩小后的中间图。核对源尺寸、实际缩放比例、像素格式和分配上限，按中间图申请并发预算。方向校正后仍以 Lanczos3 生成正式封面。中间图不对前端发布。无法使用该路径时释放临时资源，重新按原图大小申请预算并执行原有受限解码流程。播放器大图、超大源图和渐进 JPEG 沿用原路径。

列表 RGB8 的逐行 Lanczos3 计算在 x86_64 上先检测 AVX2 支持。纵向滤波和权重生成共用实现，横向滤波在 AVX2 路径并行累加三个颜色通道，行末保留一个浮点数供最后一次向量读取，第四通道不写回。其他处理器走通用路径。两条路径使用相同权重和累加顺序，舍入前均先加宽到双精度，最终饱和到字节。维护时与参考像素逐字节比较，见[第 40 轮实测](../test/opt-0018-round40-rgb-2026-12-19.md)和[第 46 轮对照](../test/opt-0018-round46-rgb-filter-2026-12-20.md)。

### 普通模式长会话回收

布局 2 连续浏览累积多屏位移后，停止滚动且主线程空闲时，前端可调用无参数命令 `release_idle_playlist_nodes`。新滚动、键盘或指针交互、退出列表取消待执行请求。Windows 端仅允许已聚焦的主窗口、歌单可见且本次启动为普通模式时运行，并独立限频。只通过本窗口的 WebView2 COM 接口调用固定的 `HeapProfiler.collectGarbage`，回收浏览器已不再引用的对象。不启用调试端口、不接受脚本、方法名或参数，不清除磁盘缓存或裁剪进程工作集。调用失败记录警告，播放和封面链路不等待回收。低内存模式仍使用原有策略。

## 2026-12-12 大尺寸列表 JPEG 解码

变换版本 t3 保留 SPXR/JPEG 格式和路径命令契约。对满足尺寸限制的顺序编码 RGB JPEG，列表小图可用 jpeg-decoder 的缩放 IDCT，避免先展开数千万个像素。解码目标长边至少为成图长边四倍，再按 EXIF 方向处理并做最终 Lanczos3 缩放。非适用图片继续使用原解码器。播放器大图不走该分支。旧版 t2 衍生图按原预算回收，首次访问时按需重建，不清空原始封面。

2026-12-13 补充。对于超过 64 Mi 像素的源图，仅 128/256 px 列表 JPEG 路径允许尝试受限的缩放 IDCT。原始边长、原始 RGB 字节预算仍受 16384 和 256 MiB 限制。解码前核对两个解码器读到的尺寸，要求顺序编码 RGB、缩放后长边不超过 2048、RGB 输出不超过 6 MiB。任一条件失败均拒绝，禁止回退到整图解码。原图完整解码仍执行原像素上限，既有有效缩略图的变换不变。

2026-12-31 补充。Windows 播放页请求边长至少 768 px 时，超出 64 Mi 像素但仍满足原始边长和 256 MiB 解码字节预算的无 EXIF 顺序 RGB JPEG，可通过 WIC 分行读取并以 Lanczos3 缩至请求尺寸。文件标记、解码器和 WIC 必须确认相同尺寸，读取失败则沿用原生超限错误，禁止回退到原生整帧分配。列表、输出像素协议和前端错误回退保持不变。

对于原尺寸已通过校验、无需旋转、非交错的静态 RGBA8 PNG，列表预缩放能按整数块平均时，直接按扫描行累加颜色和透明度，只分配中间图和行缓冲。直接使用 image 已依赖的 png 读取扫描行。取整规则沿用 thumbnail_exact，最终缩放、透明度处理和缓存键不变。其他输入保留原有处理。

## 2026-12-14 首屏预估、主图圆角与播放态背景封面收口

1. **首屏开启预估按视口列数估算**：[PlayerShell.tsx](../../src/features/player/components/PlayerShell.tsx) 初始化首屏占位计数时调用 `estimatePlaylistOpeningTileCount`（[playlistSongLayouts.ts](../../src/features/player/model/playlistSongLayouts.ts)），按视口实际列数估算首屏卡片数（`2560px` 宽 14 列对应 `84` 张，代替原静态 `4×6=24` 张），避免点击进入歌单后先只预提交部分卡片、再等首个样式与布局测量完成后补齐剩余曲目。
2. **歌单页头主图圆角去容器裁剪**：[playlist-panel.css](../../src/features/player/styles/player/playlist-panel.css) 将 `.playlist-hero-artwork` 容器改为 `overflow: visible`，并通过 `border-radius: inherit` 把圆角裁剪交由子元素 `.playlist-hero-image` 与 `::after` 边框层自行绘制，在保留圆角、阴影与精选样式的同时降低低内存起拖时的容器合成卡顿风险。
3. **密集视口宽限预算收零**：[useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 在密集详图视口（`visibleIds.size >= 64`）下将滑出视口封面的 `graceCapBytes` 置 `0`，避免挤占驻留与播放态内存余量。
4. **歌单打开期间舞台封面限帽与隐藏环境画布卸载**：[PlayerSurface.tsx](../../src/features/player/components/PlayerSurface.tsx) 在 `playlist.isOpen || searchOpen` 期间向 [useArtworkVisualResource.ts](../../src/features/player/hooks/useArtworkVisualResource.ts) 传入 `maxEdgeCap = 256`，使播放栏小图阶段仅按 `256px` 解码与复用，并在布局副作用中立即淘汰非固定且 `decodedEdge > effectiveCoverMaxEdge` 的闲置注册表大图、`shrinkIdle` 归零空闲高分画布池（同步在租约归还时按 `backingCap` 即时收缩）；当 `playlistDetailOpaque` 为真且歌单完全遮挡舞台时卸载隐藏的 `<AmbientArtwork>` 节点（`markArtworkExitComplete` 的 `'ambient'` 与 `'cover'` 均由 `PlayerSurface.tsx` 驱动，不受节点卸载影响）。底栏完成切歌后，若没有播放页卡片会话接管，立即完成旧图层退出，避免进入播放页时重播切歌。解除 `maxEdgeCap` 后，同一活动封面升级解码尺寸时保留原图层编号、槽位与共享画布，较大资源就绪后交接租约。升级失败保留已有画面。歌曲或封面身份变化仍走正常入场流程（验证见 [useArtworkVisualResourceCap.test.mjs](../../src/features/player/hooks/useArtworkVisualResourceCap.test.mjs)）。
5. **播放态非队列展开时按需释放只读库回退封面**：从浏览态点歌开播切入 `useAudioPlayer` 接管后，普通列表卡片通过 [PlaylistCard.tsx](../../src/features/player/components/PlaylistCard.tsx) 的 `fallbackArtworkSource.store.retain` 按可见窗口实时租借与释放回退缩略图，而 `useAudioPlayer` 不再把普通行缩略图写入 `player.playlistTrackVisuals` 顶层状态。因此在 [PlayerShell.tsx](../../src/features/player/components/PlayerShell.tsx) 仅当 `player.queueOpen` 为真时对全量列表计算 `readOnlyArtworkFallbackPaths`；队列未展开时仅保留首曲与当前曲目（`index === 0 || row.id === player.track?.id`）的行级回退钉住，避免 `useLibraryArtwork` 把开屏期间已生成的整屏回退封面长期钉死在 `runtime.pinned` 中。
6. **大图 PNG 流式块均值预降采样扩展（4 MiB 与奇数尺寸）**：在 [playlist_resize.rs](../../src-tauri/src/audio/cover_pixels/playlist_resize.rs) 与 [cover_pixels.rs](../../src-tauri/src/audio/cover_pixels.rs) 将流式扫描行预降采样扩展至 `decoded_bytes >= 4 MiB` 的静态 8 位 `RGBA8` 与 `RGB8` PNG；面向 `<= 256 px` 列表缩略图目标放宽至保留至少 2 倍目标尺寸的 2:1 整数块缩图，并通过 `div_ceil` 边界均值同时覆盖偶数及奇数分辨率（如 `2000×2000`、`1500×1500` 与 `1425×1425`），全程仅分配行累积缓冲与中间图，保持原 `12 MiB` 源帧配额独占直至最终缩放完成。
7. **播放态高密度落点并发对齐**：[useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 在歌单详情可见、未处于快拖且必要可见曲目 `>= 64`、原生解码宽度 `>= 4` 时，将 `pumpPlaylistVisualHydration` 并发与优先级-1 256 px 路径请求的 `openingTile` 与 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 对齐到 `openingPathLimit(width, 'viewport')`（12 并发），后台预取仍受限在 1–2 个并发以内。
8. **已校验 256 px 缩略图路径的修订号作用域复用**：[playlistCoverPathLane.ts](../../src/features/player/services/playlistCoverPathLane.ts) 为 256 px 曲目缩略图路径通道维护有界 LRU（最多 `4096` 项纯 `{ src, width, height, encodedBytes }` 元数据，不保留图像或 Blob 实例），仅在传入 `verifiedCacheKey`（由列表作用域/路径与 `artworkRevision` 构成）时跳过重复的 Tauri `audio_load_track_thumbnail_path` IPC 并直接走 `predecodeCoverImage` 校验；`idlePreloaders` 复用池上限维持 `24` 以完全覆盖 `ownerLimit = 14` 与 `navigation = 24` 并发，避免溢出的 `HTMLImageElement` 经 `inactiveDocument` 频繁丢弃重建；预解码失败自动剔除缓存并透明回源原生路径（不计入熔断打击），DOM 展示失败由 [useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 与 [useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 主动失效对应 `verifiedCacheKey`。
9. **密集浏览视口零离线驻留底线**：[useLibraryArtwork.ts](../../src/features/player/hooks/useLibraryArtwork.ts) 在 `detailVisiblePaths.size >= 64` 时将 `trimCache` 的 `residentFloor` 设 `0`（仅 `< 64` 卡片小列表保留 `MAX_RESIDENT = 80` 驻留底线），及时释放离屏列表项 URL，与播放态 `graceCapBytes = 0` 保持对称。

### Round 19 衍生缓存去 `sync_all`、同步命中归还、发布合批与全模式闲置 GC（`r19c`）

10. **衍生缩略图缓存移除 `sync_all` 屏障并收紧待写字节上限**：[cover_pixels.rs](../../src-tauri/src/audio/cover_pixels.rs) 移除衍生缩略图索引与缓存文件写入（`write_thumbnail_index`、`write_thumbnail_file`）上的阻塞式 `file.sync_all()` 调用，继续保留同目录唯一临时文件创建、原子重命名以及命中时的头/长度/编码完整性校验；同步将后台待写队列内存上限 `THUMBNAIL_PENDING_BYTES` 从 `32 MiB` 收紧至 `4 MiB`（`THUMBNAIL_PENDING_FILES` 保持 `128` 项），原始封面路径与持久安全约束不变。
11. **路径预加载器同步缓存命中的延迟归还**：[playlistCoverPathLane.ts](../../src/features/player/services/playlistCoverPathLane.ts) 为路径通道维护 `pathLaneResetGeneration` 世代计数；`predecodeCoverImage` 遇到浏览器缓存同步命中（`complete && naturalWidth > 0`）时不再通过 `inactiveDocument` 抛弃重建，而是在清空回调与属性后以 `setTimeout(..., 0)` 宏任务将元素安全归还 `idlePreloaders` 复用池，并用世代校验拦截队列重置后的迟到归还（单测见 [playlistCoverPathLane.test.mjs](../../src/features/player/services/playlistCoverPathLane.test.mjs)）。
12. **播放态密集视口视觉发布合批与作用域通知**：[useAudioPlayer.ts](../../src/features/player/hooks/useAudioPlayer.ts) 为歌单视觉发布引入 `pendingPlaylistVisualUpdatesRef` / `pendingPlaylistVisualFrameRef`、`clearPendingPlaylistVisualUpdates` 与 `flushPendingPlaylistVisualUpdates`。当必要可见曲目达到 `>= 64` 时，普通行视觉更新按 `requestAnimationFrame`（或累计 `12` 条上限）合并提交，仅 `forcePixels`、`firstId`、`currentId` 与 `< 64` 小视口维持即时发布；条目驱逐或异常回退时按精确 `changedTrackIds` 范围通知，避免全表 `notifyAll()`。
13. **全模式闲置节点 GC 与冷加载保护**：[webview_memory.rs](../../src-tauri/src/webview_memory.rs) 与 [webview_memory_mode.rs](../../src-tauri/src/webview_memory_mode.rs) 取消 `collect_idle` 仅限普通模式的限制（移除 `normal_mode_active`），使普通模式与低内存模式在窗口聚焦、歌单可见且满足 `Policy::admit_collection` 6 秒节流条件时均可执行固定 `HeapProfiler.collectGarbage`；前端 [usePlaylistMemoryTarget.ts](../../src/features/player/hooks/usePlaylistMemoryTarget.ts) 保留 `clientHeight * 28`、`420 ms` 与 `6500 ms` 阈值不变，仅在触发 `release_idle_playlist_nodes` 前探测是否存在 `.playlist-card[data-cover-state="loading"]` 加载中卡片，若存在则按 `120 ms` 退避延后（最多重试 `8` 次）。

### Round 32 快拖窗口节流与 Windows 缩略图虚拟主机映射（`r32a + r32d`）

14. **快速拇指拖曳 `36 ms` 窗口提交节流**：[usePlaylistTileRenderWindow.ts](../../src/features/player/hooks/usePlaylistTileRenderWindow.ts) 在布局 `level === 2`、已处于紧缩扫描窗口（`compactSweep.current`）且 `grid.dataset.scrollingFast === 'true'` 时，对距离上次视口提交不足 `36 ms` 的滚动复用单次尾随 `pendingSweepTimerRef` 合批提交，保留静止态首跳与慢速跨越的同步 `flushSync` 语义；卸载与非同步刷新时统一清理定时器。
15. **Windows WebView2 原生只读虚拟主机映射**：在 [lib.rs](../../src-tauri/src/lib.rs) 与 [webview_gestures.rs](../../src-tauri/src/webview_gestures.rs) 主窗口首次导航前（`navigate_main_window`），预先创建并校验 `<cache_dir>/audio/thumbnails` 后，通过 `ICoreWebView2_3::SetVirtualHostNameToFolderMapping` 将该缓存子目录只读映射至 `https://coverthumb.localhost`（`COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW`），并注入冻结的 `window.__SPMUSIC_THUMB_VIRTUAL_HOST__` 元数据（挂载失败仅记警告且零阻塞回退原 `asset://`）。前端 [audioThumbnailPathUrl](../../src/features/player/services/audioCommands.ts) 经 [resolveVirtualHostThumbnailUrl](../../src/features/player/services/audioCommands.ts) 严格校验单段安全文件名（大小写不敏感前缀匹配，拒绝子目录、`.`/`..`、`?`、`#` 与控制字符）并编码映射至虚拟主机，使已落盘 256 px 列表缩略图读取绕开 Tauri `WebResourceRequested` 跨进程回调与 `NetworkService` 代理；不匹配目录、未挂载环境与全部测试仍透明回退 `convertFileSrc`。
