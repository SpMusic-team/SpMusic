---
doc_id: "TEST-COLLECTION-DRAG-2026-12-27"
title: "媒体库长列表拖动优化推广与前端回归检查"
doc_type: "test"
status: "done"
owner_agent: "lead"
version_scope: "v0.2"
created: "2026-12-27"
updated: "2026-12-27"
source_documents:
  - "docs/test/opt-0018-final-acceptance-2026-12-27.md"
  - "src/features/player/hooks/useCollectionRenderWindow.ts"
  - "src/features/player/hooks/useAllSongsWindow.ts"
  - "src/features/player/components/PlaylistLibraryPanel.tsx"
  - "src/features/player/components/PlaylistLibrarySidebar.tsx"
  - "src/features/player/components/QueuePanel.tsx"
---

# 媒体库长列表拖动优化推广与前端回归检查

## 范围

以 develop 的 3264539 为对照。保留播放列表详情的 R309 实现。媒体库沿用原生滚动、实际列数和行高、正常滚动六行缓冲、快拖单行缓冲。歌曲和集合混排页面按滚动容器统一读取各窗口的目标范围，再合并同步提交。快速索引和原生滚动都处理反向，原生松手立即结算最后的位置。拖动中由窗口高度变化触发的封面重排延至退出快拖状态，保留已有封面、占位和淡入策略。

| 页面 | 生效位置 |
| --- | --- |
| 所有歌曲、最近播放和添加、评分与播放次数、长曲目、流、媒体库队列、书签 | 歌曲窗口及共享封面需求 |
| 专辑、艺术家、专辑艺术家、作曲家、流派等分类和详情 | 集合与歌曲窗口 |
| 文件夹、层次结构、搜索分区 | 多个独立窗口共享同一面板的滚动提交 |
| 歌单管理、桌面与浮动侧栏的歌单列表 | 超过 100 条按实际卡片尺寸分行，保留原生滚动高度和索引 |
| 独立队列 | 按可见首行更新，超出六行缓冲的跳转同步切换 |

固定导航、短列表、歌词、菜单和设置未套用等高歌曲窗口。未改变后端、图像编码或缓存格式。本次验证侧重 UI 正确性，没有将播放列表 280 落点的内存、延迟、CPU 数字外推到其他页面。

## Windows Edge 前端检查

采用仓库的 npm run test:browser 与独立 Vite 服务。已通过以下检查。

- collectionWheelReadiness 验证三列和十一列歌曲、短歌曲列表、集合和文件夹。连续两个同向跳转后立刻派发松手事件，检查同一调用栈内首个可见条目的键、快拖标记清除及随后可见封面的就绪状态。另验证同屏两个网格时暂停中间读取、同向合并、卸载其中一个后计数正常。原有六行缓冲检查保留在中段，不能放在距列表末尾不足六行的位置。
- playlistManagementLayouts 使用 SPMUSIC_LAYOUT_CASE 选择新增的 bounded playlist drag 用例。1003 条歌单，布局 2、4、9，测试末尾、反向到中部、等待 300 ms 后行坐标变化小于 0.1 CSS px、返回顶部点击。另测桌面侧栏首尾往返和独立队列在同一轮事件中末尾、起点、末尾连续切换后点击第 1003 项。此处使用程序化滚动与合成事件。
- collectionQuickIndexOverlay、searchPageAcceptance、allSongsCoverCache、playlistTileContentWindow、playlistWheelReadiness 分别覆盖索引、搜索、封面缓存、原有播放列表虚拟窗口和滚轮就绪。几何类用例包含 640 和 1280 CSS px 宽度。未遍历每个分类的全部布局。

## 失败与对照

首轮组合检查有五个文件失败。用 Vite 在加载时从 3264539 读取本次涉及的产品源文件，沿用相同测试脚本复查，以下失败在改动前均可复现。保留原断言，失败后的步骤没有获得完整验证。

| 用例 | 两版均观察到的失败 |
| --- | --- |
| albumLibrary | 第 147 行等待 43 张专辑同时挂载超时，测试数据量已超过原先的集合虚拟化阈值 |
| allSongs | 第 171 行进入歌单分类时，文件夹选择对话框遮罩拦截点击 |
| folderHierarchy | 第 237 行选择器同时匹配文件夹页面和隐藏的搜索页面 |
| playlistManagementLayouts | 无效或缺失布局偏好的旧用例期望 0，当前默认歌单根布局为 3。基准只复跑该组 |
| queueLibrary | 第 161 行布局 0 的队列标记数不符，用例写入所有歌曲的布局键 |

曾因临时 Vite 缓存路径导致依赖匹配失败，恢复标准缓存路径后复测。两次单独启动管理页时首次导航超时，最终组合复测通过，未延长用例时限。原始日志在项目忽略目录 `.local-handoff/collection-rollout-20261227/`，包括 core、baseline、target、final 和 stability。

追加检查中，collectionArtworkFairness 在等待 A06 封面时超时，使用 3264539 的产品代码复跑也在同一位置超时（baseline-fairness.log）。playlistCoverStability 再次出现第 278 行的路由切换重复读取，11 → 22 次。上一轮收尾时为 11 → 20 次，Gemini 原记录为 11 → 22/23 次。计数有波动，不能断言没有可见重入。

未发现此次改动独有的可复现失败。上述旧问题仍在，不能作为全量前端通过的证据。

最终 npm run lint、npm test、npm run build 通过。
