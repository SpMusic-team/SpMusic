---
doc_id: "TEST-PLAYLIST-COVER-RETURN-2026-12-27"
title: "跨页返回歌单后封面停在占位的回归验证"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-27"
updated: "2026-12-27"
source_documents:
  - "src/features/player/hooks/useAllSongsWindow.ts"
  - "src/features/player/components/allSongsCoverCache.browser.test.mjs"
  - "src-tauri/src/audio/cover_pixels.rs"
  - "docs/test/collection-drag-rollout-2026-12-27.md"
---

# 跨页返回歌单后封面停在占位的回归验证

## 现场与原因

现场 release 窗口显示网易-我喜欢 1809 首，首张、侧栏、页头和播放栏有图，其余可见歌曲只有占位。现场二进制时间早于跨页列表推广。没有关闭或注入原进程。现场未开启调试端口，隔离实例的调试启动被自动审批拒绝，未直接取得现场请求日志。

PlaylistCoverRequestCoordinator 仅保留最近登记的 16 个 clientId。useAllSongsWindow 原先每次挂载都会生成新身份，切换页面、同时挂载搜索分区会消耗登记名额。歌单与播放器仍持有先前的代次，淘汰后再请求被判 STALE_REQUEST。已显示的预览可以继续保留，不能据此判断后续加载正常。

同一个 AllSongsCoverStore 现在保持一个原生身份。并存的消费者复用同一登记结果，最后一个消费者卸载后释放登记承诺，下次访问沿用身份重新登记，允许失败后重试。页面各自的取消、展示令牌和图片回收仍独立。没有提高后端上限或修改画质。

## 前后对照

基于 playlistScrollArtwork 的 PlayerShell 浏览器场景，模拟后端的 16 个名额和代次检查，往返所有歌曲和播放列表分类 19 次，再进入 600 首的 M3U8，等待 2400 ms，检查首屏可见图片的 naturalWidth。对照组使用 3264539 的 useAllSongsWindow，其他前端代码相同。合成歌曲库没有导入的文件夹歌曲，主要验证挂载与返回歌单。旧驱动对调度器源码格式和两条媒体库记录的假设失效，独立场景移除了无关的调度跟踪，使用实际存在的 M3U8。

| 版本 | 登记次数 | 最终身份数 | 过期请求 | 已加载 / 可见 |
| --- | ---: | ---: | ---: | ---: |
| 对照 | 42 | 16 | 104 | 0 / 24 |
| 修复 | 42 | 4 | 0 | 24 / 24 |

此结果验证同一故障路径，不等同于在原进程读取到 104 次错误。原始对照脚本和记录在 .local-handoff/cover-return-1227/compare3.mjs、before3.log、after3.log。

## 验证

- 首版跨访问复用已完成的登记，导致失败后重试用例不通过。改为复用身份、每次独立访问重新登记后，窗口单测 28 项通过。npm test、npm run lint、npm run build 通过。
- Edge 的 allSongsCoverCache 新增连续重挂载 20 次检查，连同首次共 21 次登记，唯一身份数为 1。collectionWheelReadiness、playlistTileContentWindow、playlistWheelReadiness 通过。
- Rust 新增真实协调器淘汰对照。沿用应用清单运行测试，首次有一个网络流测试连接失败，复测 482 项通过、10 项忽略。
- 原 release 文件被进程占用，已备份至 .local-handoff/cover-return-1227/original-app.exe，原位置放置修复版并以 tauri/custom-protocol 再次构建成功，核对了嵌入的前端入口。旧进程不会自动加载新代码。

## Windows 真机跨页复测

在 2560×1440 的 Tauri release 隔离实例中使用真实 WebView2、本机目录与网易-我喜欢 1809 条歌单配置副本。两种模式各自从空缓存启动，原生接口确认生效。前端主包与修复版 SHA256 相同，测试入口额外运行自动操作并记录结果。通过页面按钮、合成 Ctrl+滚轮事件和设置滚动位置复测，未模拟原生请求。

每种模式执行三轮跨页、切换相邻布局、滚动并切回。另做四轮快速切页，每约 170 ms 切一次，经过九个媒体库入口后打开歌单，再跳转到不同位置。只统计完整落在采样区的卡片，检查图片加载完成、自然宽度有效、图片至卡片的可见性与透明度。数字为显示成功次数 / 卡片采样次数，含重复歌曲，不含补采。

| 场景 | 普通 | 低内存 |
| --- | ---: | ---: |
| 歌单常规操作，每模式 24 次采样 | 842/842 | 842/842 |
| 其他有内容的页面，每模式 120 次采样 | 1225/1225 | 1940/1940 |
| 快速切页后返回和跳转，每模式 8 次采样 | 559/560 | 559/560 |

其他有内容的页面包括所有歌曲、两种文件夹、专辑、艺术家、专辑艺术家、流派、年份、作曲家、播放列表管理、最近添加。所有歌曲与最近添加在普通模式使用布局 3、4，低内存模式使用 2、3，因此样本量不同。长曲目、队列、书签、最常播放、最高与最低评级、最近播放、流只有空态，未验证填充后的封面。

两模式第四次快速跳转均为 69/70，追加等待 1.5 秒不变。第一次独立定位脚本在总览误找侧栏，改走播放列表管理入口后重新验证。普通模式重启直接到相同位置，唯一占位为第 1276 条 Harmonics，界面标记暂不可用，原文件路径不存在。另向下滚到相邻区域，Light 显示 empty，ffprobe 仅检出音频流，无内嵌封面。未修改歌单或音频。

采样未复现可用封面成片停留在占位或已加载后丢失。此项不评价 500 ms 延迟、逐帧表现或真实鼠标手势。记录位于 .local-handoff/return-real-1227/ 下的 normal.jsonl、low.jsonl、results.jsonl，已关闭隔离实例并移除测试程序。
