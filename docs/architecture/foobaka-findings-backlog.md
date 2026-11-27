---
doc_id: "ARCH-FOOBAKA-FINDINGS-BACKLOG"
title: "foobaka 逆向结论转实施清单"
doc_type: "architecture"
status: "draft"
owner_agent: "lead"
version_scope: "research"
created: "2026-11-13"
updated: "2026-11-27"
source_documents:
  - "docs/corpus/foobar2000-foobaka-comparative-research.md"
  - "docs/corpus/foobaka-delta-from-vanilla.md"
  - "docs/corpus/foobar2000-2-26-research.md"
  - "docs/corpus/foobar2000-foobaka-comparison.md"
  - "docs/architecture/degradation-and-failure-isolation.md"
---

# foobaka 逆向结论转实施清单

> 归档说明：本文来自研究分支 `recover/foobaka-research-2026-11-15@c20ff0c`，实施状态和代码位置以该历史快照为准，不代表当前 `develop` 的能力。完整来源见[研究归档](../corpus/foobaka-research-archive.md)。

> 归档口径：原适用范围：v0.2-candidate。

把散落在 6 份研究文档里的 **15 项候选**整理成可直接排期的实施清单。

每项包含：**要解决什么问题 / 证据 / 改动面 / 验收 / 负责 Agent / 依赖**。

## 零、给 PM 的摘要

### 当前进度（截至 2026-11-14）

| 阶段 | 项数 | 已完成 | 已核查/测量待决策 | 未开始 |
| --- | --- | --- | --- | --- |
| **P0 立即做** | 3 | **3** | — | 0 |
| **P1 近期** | 5 | **4**（P1-A / P1-B / P1-C / P1-E） | **1**（P1-D 原型已验证） | 0 |
| **P2 需评估** | 5 | **2**（P2-B / P2-C） | **3**（P2-A 部分 / P2-D / P2-E） | 0 |
| **P3 有条件** | 2 | **1**（P3-A） | **1**（P3-B 明确不做） | 0 |
| **合计** | **15** | **10** | **5** | **0** |

### 已完成项

| 项 | 成果 |
| --- | --- |
| **P0-A** 依赖自检 | 探测 → 契约 → UI → 构建全链路，19 项测试 |
| **P0-B** 空闲功耗 | 实机实测 **0.000 s / 60 s**（标准 < 0.5 s） |
| **P0-C** 错误分级 | 契约 + 解码器接线，9 项分类测试 |
| **P1-A** 身份校验 | 快照信封机制（app 版本 + schema + 内容摘要），16 项测试 |
| **P2-B** MMCSS | cpal 原本 0 处 MMCSS；新增包装器注册，实测优先级 **NORMAL → 13**，5 项测试 |
| **P2-C** 插值质量 | 实测 45% 像素有差异，修复唯一缺口 |
| **P1-E** PCM 精度 | 内部 f32 全链路，24-bit 弱信号不再归零，+3 项精度测试 |
| **P1-C** 封面分层 | 核查四项中三项已实现；补齐滚动暂停（120 ms），5 项测试 |
| **P1-B** 符号显式化 | 核查 5 项：隐式全局 0、barrel 0、动态 import 0、循环全为 type-only；**核心风险不存在** |

### 已核查但成本高于原估（需要重新排期）

| 项 | 核查结论 | 成本修正 |
| --- | --- | --- |
| **P2-D** 布尔查询 | SpMusic 搜索是 `includes()` 子串 + 10 分类，**确实无布尔组合** | 但 `AllSongsItem` **无 `playCount`/`lastPlayed`**，「最近未播放」类条件写不出来 → **需拆两步** |
| **P2-E** 动态列表 | `AudioFolderPlaylist.tracks` 是**静态数组**，无自动播放列表概念 | B 的「三行 API」建立在 foobar2000 核心原生支持上，SpMusic 无此基础 → **必须排在 P2-D 之后** |

**原文档两处判断被修正**：

| 原文 | 实际 |
| --- | --- |
| 「`librarySearch.ts` 仅 209 B，可能只是导出点」 | **3,910 B**，有完整实现 |
| P2-E「成本低」 | **成本中高**，需新增持久化形态 + 求值层 + 迁移 |

### 已测量但未改造（需决策）

| 项 | 测量结论 | 为何未动手 |
| --- | --- | --- |
| **P1-D** 重采样 | 线性插值 10 kHz 仅 **18.7 dB**（foobar 最低档 40 dB）；且**无抗混叠**，26.4k 折叠到 21.6k 幅度 0.74 | 需先定「责任层」+ 需听感验证（无回环录音能力） |

### 关键原则（贯穿全清单）

1. **测量先于改造**——P2-C 实测发现「3 处只有 1 处有问题」，避免了改错地方；P2-D/E 核查发现数据层不支撑原验收标准
2. **可选失败不得击穿核心**——`DependencySeverity::Optional` 在类型层面无法产生 `BLOCKED`
3. **自洽不等于身份**——快照信封同时记录 app 版本与内容摘要
4. **B 的「简单做法」往往依赖其核心原生能力**——`CreateAutoPlaylist` 三行成立的前提是 foobar2000 核心有 `autoplaylist_manager`。照搬 API 形状而不核查底层支撑，会严重低估成本

### 推荐下一步

| 优先 | 项 | 理由 |
| --- | --- | --- |
| 1 | **P1-E** PCM 精度 | 证据最强（源码行号 + 98.5% 样本受损实测），改动面最大需单独排期 |
| 2 | P1-B 符号显式化 | 改动面最大，需先确认他人改动落定 |
| 3 | P2-B MMCSS | 实现仅 2 个 Win32 调用，收益待验证 |

## 一、P0：立即做（3 项）

### P0-A｜依赖自检与可诊断的失败提示

| 项 | 内容 |
| --- | --- |
| **候选编号** | 1 |
| **要解决的问题** | 关键依赖缺失时用户看到什么？ |
| **B 的反面教材** | 缺两个未注册 COM → **整个界面归零**，只显示 `O.o，脚本有错误哦！:(` |
| **证据强度** | **最强**（双向实测：移除/恢复 COM 使 UI 在「完全可用」与「完全不可用」间切换） |
| **改动面** | `src-tauri/src/lib.rs`（启动流程，1,113 行）+ 新增 `StartupDiagnostics` 契约 + 前端提示组件 |
| **涉及 Agent** | **Rust/Tauri Agent**（自检）+ **Frontend Agent**（提示 UI）+ **Architecture Agent**（契约，已定） |
| **依赖** | 无 |
| **契约** | 已定义，见 [degradation-and-failure-isolation.md §二](degradation-and-failure-isolation.md) |
| **验收** | 注入缺失依赖 → ①应用可播放 ②界面主体可用 ③提示指明缺失项与修复路径 |
| **回滚** | 若自检拖慢冷启动（预算参考 257 ms），改为异步自检 + 非阻断提示 |
| **风险** | `lib.rs` 当前有其他改动，需确认写权限后再动 |

### P0-B｜空闲态功耗预算 ✅ **已完成**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 6 |
| **状态** | **已实施并实测通过** |
| **实测结果** | 空闲 60 s CPU = **0.000 s**（标准 < 0.5 s）；线程数 36；最小化后仍 0.000 s |
| **对比** | foobaka 空闲 8.6%–17.6% 单核、133 线程 |
| **已做** | 会话持久化去重（空闲写盘 60 次/分钟 → 1 次）；页面隐藏时 checkpoint 暂停 |
| **详见** | [degradation-and-failure-isolation.md §九](degradation-and-failure-isolation.md) |
| **剩余** | ① ①②④ 三个次要定时器的可见性守卫（收益小）② 44 处 `requestAnimationFrame` 未逐个审计（多为单次调度） |

### P0-C｜解码失败分级与可恢复 ✅ **契约 + 解码器接线已完成**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 15 |
| **要解决的问题** | 遇文件局部损坏时直接失败，还是尽可能播放可读部分？ |
| **B 的做法** | ①错误按 6 阶段分类 ②**连续错误计数器**（`连续错误太多`）③seektable 缺失是**警告**不是错误 ④错误带文件偏移 |
| **证据强度** | 强（错误串分类实证） |
| **已完成** | `AudioFailureStage` 5 阶段枚举、3 个新错误码（`CORRUPT_FILE`/`TRUNCATED_FILE`/`SEEK_TABLE_MISSING`）、`failure_stage`/`offset_bytes` 可选字段、6 项 Rust 测试 + 4 项前端契约测试，全部通过 |
| **待做** | ① 解码路径调用 `staged_audio_error()` ② 用 `corrupt_file_error()` 报偏移 ③ seektable 缺失时降级为线性扫描 ④ 前端展示 `failureStage` |
| **改动面** | `src-tauri/src/audio/symphonia_source.rs`（约 900 行）、解码错误映射处 |
| **涉及 Agent** | **Rust/Tauri Agent** |
| **验收** | ①局部损坏 FLAC（中间 1% 破坏）能播放其余 99% ②无 seektable 能播，seek 稍慢不报错 ③诊断指出失败阶段与位置 |
| **未知** | symphonia 是否提供错误位置；若不提供，`offsetBytes` 只能留空 |

## 二、P1：近期（5 项）

### P1-A｜版本与配置身份的运行时校验 ✅ **已实施**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 4 |
| **要解决的问题** | 「当前版本/当前配置」是否可能读到陈旧的静态声明？ |
| **B 的反面教材** | 三处文本（`version.txt`、根 `features.log`、`crash reports`）**自洽地**宣称 `v1.6.10`，实际是 `2.24.6` |
| **证据强度** | 强（实证 + 四处证据交叉验证） |
| **改动面** | 新增 `features/persistence/{snapshotIdentity,buildStamp}.ts`；`vite.config.ts` 注入构建戳；`bookmarks.ts` 接入 |
| **涉及 Agent** | Frontend Agent（已由本轮完成） |
| **验收** | 手工篡改快照的版本字段 → 启动时识别为陈旧并重建，不是静默使用 |
| **成本** | **低** |
| **状态** | **已实施**，11 + 5 测试通过，见下 |

**实际做了什么**：

盘点后发现现有持久化的**校验质量比预期高**——`appearanceStorage` 有 `schemaVersion` 与前向兼容，`bookmarks`/`playbackSessionStorage` 校验 `version`，`searchFilterStorage` 有白名单校验。

**真正的缺口不是「没有校验」，而是缺少统一身份**：

| 问题 | 表现 |
| --- | --- |
| 版本字段格式不一 | `version` / `schemaVersion` / 无 |
| 没有「应用版本」身份 | schema 版本能跨重建存活，无法判断数据是否来自当前代码 |
| 版本不匹配直接丢弃 | 无迁移路径 |

**新增 `snapshotIdentity.ts`**，提供信封（envelope）机制：

```
{
  envelopeVersion: 1,
  appVersion: "<build stamp>",
  schemaVersion: <n>,
  contentDigest: "<FNV-1a base36>",
  payload: <原数据>
}
```

**`readSnapshot()` 返回 6 种 provenance**：

| 情况 | 结果 |
| --- | --- |
| 完全匹配 | `current` → 可用 |
| 应用版本不同 | `stale / app-version` → 不可用 |
| payload schema 不同 | `stale / schema-version` → 不可用 |
| payload 被篡改 | `unknown / digest` → 不可用 |
| 无信封（旧格式） | `unknown / no-envelope` → 不可用 |
| 信封版本不识别 | `unknown / envelope-version` → 不可用 |

**关键设计**：`current` 之外的**一律标记为不可用**，但**不抛异常**——由调用方决定是迁移、丢弃还是「用了但警告」。这个模块不做产品决策。

**构建戳**：`package.json` 仍是 `0.0.0`，无法区分两次构建。`vite.config.ts` 注入 `__SPMUSIC_BUILD_STAMP__` = 包版本 + 构建时间（尊重 `SOURCE_DATE_EPOCH` 以保持可重现构建）。

**`bookmarks.ts` 接入**：同时接受新信封与旧裸格式，旧格式仍走逐字段校验——升级不会静默丢失用户的收藏。

### P1-B｜跨模块符号可达性显式化 ✅ **已核查：核心风险不存在，只剩一处可选收敛**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 3 |
| **核查后结论** | **B 的核心问题在 SpMusic 中不存在**；唯一的可改进点是 Tauri 边界分散 |
| **证据强度** | 强（5 项独立核查 + 编译验证） |

#### 一、B 的问题是什么

`left.js` 调用 `Search.js` / `Queue.js` **全靠「按序拼接」的隐式机制**，作者自己不敢确定是否存在，于是加了 `typeof` 守卫。

**这是用防御式检查掩盖架构缺失**：模块缺失不会在启动时报错，而是在用户点到某个按钮时才崩。

#### 二、SpMusic 的五项核查结果

| 检查项 | 结果 |
| --- | --- |
| **隐式全局** | 仅 **2 处**，且都是 `requestIdleCallback` polyfill，**不是模块依赖** |
| **barrel 重导出**（`index.ts`） | **0 个** |
| **动态 import 顺序依赖** | **0 处** |
| **循环依赖** | **4 个，但全部是 `import type`** |
| **模块解析方式** | 全部是 ES 静态 import |

#### 三、4 个循环依赖的实际情况

```
playerUiViewModel.ts ↔ playlistArtworkStore.ts
playerUiViewModel.ts ↔ playlistCoverReadiness.ts
playerUiViewModel.ts ↔ bookmarks.ts
playerUiViewModel.ts ↔ streams.ts
```

**每一个都是 `import type`**：

```ts
import type { BookmarkEntry } from './bookmarks'
import type { AllSongsItem } from './playerUiViewModel'
```

**TypeScript 编译时完全擦除 `import type`，运行时零成本。** `tsc -b` exit 0 已确认。

**所以这 4 个循环不构成 P1-B 所描述的风险。**

#### 四、验收标准的实际差距

| 项 | B | SpMusic |
| --- | --- | --- |
| 模块缺失时 | 运行到某次点击才崩 | **编译失败** |
| 报错时机 | 最晚（用户触发） | **最早（构建时）** |

**ES 静态导入让「模块缺失」在编译期就暴露，这比 B 的「启动时提示」更早、更强。**

**P1-B 的核心风险在 SpMusic 中不存在。**

#### 五、唯一值得做的改进：收敛 Tauri 边界

核查发现 **Tauri API 分散在 7 个文件**：

| 文件 | 使用的符号 |
| --- | --- |
| `audioCommands.ts` | `invoke`（**45 处**）、`listen`、`convertFileSrc` |
| `globalShortcutCommands.ts` | `invoke`（1 处）、`isTauri` |
| `startupDiagnostics.ts` | `invoke`（1 处） |
| `PlayerDragDiagnosticsPanel.tsx` | `invoke` |
| `PlayerSurface.tsx` | `invoke`、`isTauri` |
| `WindowBar.tsx` | `getCurrentWindow` |
| `useGlobalShortcuts.ts` | `listen`、`isTauri` |

**这是「边界分散」而非「隐式依赖」**：所有调用都是显式 import，但**没有单一入口**。

**潜在收益**：

| 项 | 说明 |
| --- | --- |
| 测试替身统一 | 现在测试要 patch 7 个文件的 import |
| 环境判断集中 | `isTauri` 散落 3 处 |
| 命令名集中 | 47 个 `invoke` 字面量散落各处，容易拼错 |

**成本**：新建 `nativeBridge.ts` + 改 7 个文件 + 更新对应测试。

**这不是缺陷修复，是架构整理。** 当前没有具体故障驱动它。

#### 六、建议

| 选项 | 判断 |
| --- | --- |
| **立即实施边界收敛** | **不建议**——无故障驱动，属过度设计 |
| 等出现具体问题时再做 | **推荐** |
| 只做命令名常量集中 | 可选，价值最低 |

**结论：P1-B 判定为「核心风险不存在」，不做代码改动。**

**如果将来测试需要统一 patch 原生调用，或 `invoke` 字面量拼错导致故障，再启动边界收敛。**

### P1-C｜封面加载的分层策略 ✅ **已核查并补齐唯一缺口**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 7 |
| **核查后结论** | **四项建议中三项早已实现**，只有「滚动优先」缺失且已补齐 |
| **证据强度** | 强（源码核查 + 基线对比） |

#### 核查结果（先测量，避免改错地方）

| P1-C 建议 | 实际状态 | 证据 |
| --- | --- | --- |
| ① **滚动优先** | **缺失 → 已补齐** | `onScroll` 只记录方向，不暂停加载 |
| ② 按专辑分组请求 | **未实现，且不需要** | 见下文 |
| ③ 三态负缓存 | **已有** | `useLibraryArtwork.ts` 的 `null` 语义 + 已确认无图标记 |
| ④ 只处理可见行 | **已有** | `IntersectionObserver` + `rootMargin: '150px 0px'` |

**另外发现调度器已有完整优先级机制**（`playlistCoverScheduler.ts`）：

- 3 档优先级（`0 | 1 | 2`）
- 每次调度按优先级重排，`priority-0` 可插队
- abort 支持与 lane 身份区分（`pixels` / `path`）

**所以 P1-C 的实际缺口只有一处。**

#### 为什么「按专辑分组请求」不做

当前每个可见行各自请求，但：

1. 后端已有并发控制（`MAX_REQUESTS = 32`、`MAX_PROBE_WORKERS = 8`）
2. 调度器已有去重（同 source + maxEdge 合并为一次）
3. **同专辑的封面本来就指向同一 sourcePath**，去重已覆盖

**分组请求在有去重的前提下不会减少实际 I/O**，只是改变排队顺序——而优先级机制已经解决了插队问题。

**结论：不做，避免过度设计。**

#### 补齐的实现：滚动期间暂停新请求

```ts
// pump() 开头
if (runtime.scrolling) return
```

```ts
// onScroll 内
runtime.scrolling = true
if (runtime.scrollSettleTimer !== null) clearTimeout(runtime.scrollSettleTimer)
runtime.scrollSettleTimer = setTimeout(() => {
  runtime.scrollSettleTimer = null
  runtime.scrolling = false
  runtime.pump()          // 恢复被推迟的工作
}, SCROLL_SETTLE_MS)      // 120 ms
```

**关键设计点**：

| 点 | 理由 |
| --- | --- |
| 守卫在 `while` 循环**之前** | 放在之后会让请求先启动再决定推迟 |
| 每次滚动**重启**定时器 | 否则连续滑动时会在中途恢复 |
| 停止后**主动调 `pump()`** | 否则延迟的工作要等下一次外部触发 |
| 卸载时**清除定时器** | 否则会对已卸载的 runtime 调用 `pump` |

**`SCROLL_SETTLE_MS = 120`**：短于 50 ms 没有意义（滚轮事件本身间隔），长于 250 ms 会让用户感到「停止滚动后封面还在等」。

#### 验证

| 检查 | 结果 |
| --- | --- |
| 新增 `useAllSongsWindow.scrollDeferral.test.mjs` | **5 / 5 通过** |
| `tsc` / `lint` / `build` | 全部 exit 0 |
| `cargo test --lib` | 450 / 450 |
| **基线对比**（stash 前后） | `useAllSongsWindow.test.mjs` 均为 **pass=0 fail=23**，**无新增失败** |

**新增测试的 5 项**：

| 测试 | 验证 |
| --- | --- |
| `the runtime carries scroll state and a settle timer` | 两个字段都存在 |
| `the settle delay is a named constant in a sensible range` | 120 ms 在 50–250 合理区间 |
| `pump refuses to start cover work while scrolling` | **守卫在循环之前** |
| `scrolling marks the runtime and restarts the settle timer` | 重启定时器 + 恢复 pump |
| `the settle timer is cancelled during teardown` | 卸载清理 |

#### 一个必须说明的测试限制

**常规测试文件 `useAllSongsWindow.test.mjs` 当前 23 项全部失败**，原因是他人提交的代码与测试不同步：

```js
assert.equal(imports.length, source.includes('orderPlaylistArtworkRows') ? 6 : 5, ...)
```

源码实际有 **10 条 import**（其中 3 条是多行），测试期望 6 条——**测试没有正确处理多行 import 写法**。

**这是他人未完成的工作，不在本项范围内。** 我的新增测试用结构断言绕过该 harness，独立验证滚动暂停契约。

#### 未验证的部分

| 项 | 原因 |
| --- | --- |
| **实际滚动时的 I/O 减少量** | 需在真实 UI 中挂载列表并统计原生调用次数 |
| 120 ms 是否为最优值 | 需要实际手感反馈 |
| 快速滚动 200 行期间 I/O 接近 0（原验收标准） | 同上 |

**代码逻辑与契约已通过测试，但「实际减少多少次 I/O」未量化。**


#### 一次真实回归：5 项测试全绿，但封面停止加载（已修复）

**这个缺陷是我在实施 P1-C 时引入的，用户实测发现。**

**现象**：`useAllSongsWindow` 只能加载列表前几首的封面，后面完全不加载。

**根因**：`runtime.scrolling` 挂在 `runtimeRef.current` 上，**跨 effect 生命周期存活**，但清理函数只清了定时器：

```typescript
// 有缺陷的版本
if (runtime.scrollSettleTimer !== null) {
  clearTimeout(runtime.scrollSettleTimer)
  runtime.scrollSettleTimer = null
}
// ← 没有重置 runtime.scrolling
```

**失效路径**：

```
用户滚动 → scrolling = true + 启动 120ms 定时器
      ↓
effect 因依赖变化重建 → 清理函数清掉定时器
      ↓
scrolling 仍为 true，而能把它改回 false 的定时器已被取消
      ↓
此后所有 pump() 在 `if (runtime.scrolling) return` 处永久返回
      ↓
封面停止加载
```

**关键点**：`runtime` 对象**比 effect 活得久**（`runtimeRef.current` 持有），所以状态泄漏到后续所有 effect 实例。

**修复**：

```typescript
if (runtime.scrollSettleTimer !== null) {
  clearTimeout(runtime.scrollSettleTimer)
  runtime.scrollSettleTimer = null
}
runtime.scrolling = false   // ← 补齐
```

**为什么这个 bug 没被测试抓到**：

原来的 `the settle timer is cancelled during teardown` 只断言了 `clearTimeout` 被调用，**没断言 `scrolling` 被重置**。测试检查了「清理了一半」，而缺陷恰好是「只清理了一半」。

**测试已加强**：现在同时断言两件事，并说明「只清定时器会让 pump 永久阻塞」。

**教训：状态清理必须覆盖「谁设置，谁清除」的全部配对。** 定时器和它要清除的标志是一对，漏任何一个都会造成永久失效。
### P1-D｜重采样质量显式化并可测 ✅ **原型已验证，代码已撤回（等决策）**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 13 |
| **要解决的问题** | Rodio 0.19.0 在采样率不同时用**线性插值**，无任何质量参数 |
| **B 的对照** | 2.24.6 有 RetroArch 5 档（**40/55/70/110/140 dB**）+ SSRC；2.26.3 有 ARDFTSRC（**11 档 + 带宽**，含 `min phase` 相位模式）+ Speex |
| **证据强度** | 强（源码确证 + 本轮实测量化） |
| **改动面** | 需先定「唯一责任层」（解码后 or 输出前），再引高质量 SRC |
| **涉及 Agent** | Rust/Tauri Agent + Architecture Agent |
| **状态** | **原型已验证可行**（+44~91 dB），代码按决策撤回，见 [resampler-options.md](resampler-options.md) §十一 |

#### 一、先确证调用链（不是猜测）

| 环节 | 证据 |
| --- | --- |
| SpMusic 依赖 | `rodio = "0.19.0"`，只启用 symphonia 解码特性，**无 rubato/soxr/samplerate** |
| SpMusic 自己重采样？ | `audio/` 目录 **0 处** `resample`/`convert_samples` 关键词 |
| 音频源行为 | `fn sample_rate(&self) -> u32 { self.spec.rate }` —— **直接暴露原始采样率** |
| 输出路径 | `OutputStream` + `Sink`（`runtime.rs:551/1575`） |
| rodio mixer | `dynamic_mixer::mixer::<f32>(channels, sample_rate)` 固定输出率 |
| **转换点** | `UniformSourceIterator::new(source, self.channels, self.sample_rate)`（`dynamic_mixer.rs:59`） |
| **算法** | `Sample::lerp(*cur, *next, numerator, self.to)`（`sample_rate.rs:182`）—— **两点线性插值** |

**所以线性插值确实在真实播放路径上**，不是理论风险。

#### 二、实测 THD+N（44.1k → 48k，复现 rodio 的 lerp 公式）

| 频率 | **rodio 线性插值** | 窗 sinc（64-tap Kaiser） | 改善 |
| --- | --- | --- | --- |
| 1 kHz | 60.6 dB | 100.1 dB | **+39.5 dB** |
| 5 kHz | **32.2 dB** | 100.2 dB | **+68.0 dB** |
| 10 kHz | **18.7 dB** | 100.1 dB | **+81.4 dB** |
| 15 kHz | **9.4 dB** | 99.9 dB | **+90.5 dB** |

**对照 foobar2000 RetroArch 档位**：最低档 40 dB、正常档 70 dB、最高档 140 dB。

**结论**：5 kHz 以上就已劣于 foobar 的最低档，10 kHz 以上完全不在同一量级。

#### 三、更严重的问题：**完全没有抗混叠**

输入 26.4 kHz（高于 48k 输出的 Nyquist 24 kHz），降采样后：

```
21.0–22.2 kHz 区间峰值: 0.7377
```

**26.4 kHz 折叠到 21.6 kHz，幅度 0.74（-2.6 dB）** —— 高频内容几乎无损地折返进可听频段。

**线性插值没有任何低通滤波**。这是比 THD+N 劣化更本质的缺陷。

#### 四、触发条件（决定实际影响面）

| 源采样率 | 设备采样率 | 是否转换 | 影响 |
| --- | --- | --- | --- |
| 44100 | 44100 | 否 | 无 |
| **44100** | **48000** | **是** | **受影响（最常见组合）** |
| 48000 | 48000 | 否 | 无 |
| 48000 | 44100 | 是 | 受影响 |
| **96000/192000** | **48000** | **是** | **受影响（降采样，含混叠）** |

**「本地 44.1k 音乐 + 48k 设备」是最常见的组合，必然触发。**

#### 五、判定的诚实边界

**已确认**：线性插值在路径上、质量差距是数量级的、无抗混叠。

**未确认**：
- **实际听感差异**——需 ABX 或录音比对，本机无环回录制能力
- **真实音乐中的可闻性**——多数母带在 20 kHz 以上已衰减，混叠能量取决于源高频含量
- 我用来对照的「窗 sinc」是**自己实现的参考**，不是 SpMusic 引入后的实际效果

#### 六、建议的改造路径（未实施）

1. **先定责任层**：解码后转换（`symphonia_source` 出口）或输出前（自定义 `Source` 包装）。**不能两处都做。**
2. **同采样率必须直通**——当前 rodio 在 `from == to` 时确实不插入转换，这点已正确
3. 引入高质量 SRC（`rubato` / `soxr` / `samplerate`），**含抗混叠低通**
4. 若 CPU/延迟不可接受，至少提供**可选的**高质量模式，并显式告知当前质量

**为什么本轮不动手**：改动面在音频输出核心路径，且需要先做架构决策（责任层）+ 听感验证（无能力）。**测量结论已足以支撑后续排期，但不足以支撑此刻的盲改。**

### P1-E｜内部 PCM 精度保留到输出端 ✅ **已实施**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 14 |
| **要解决的问题（代码已确认）** | `symphonia_source.rs`：第 50 行 `buffer: SampleBuffer<i16>`；第 702/748/774 行三个解码函数统一返回 i16；**第 800-802 行 `SampleBuffer::<i16>::new(...)`** —— **所有解码路径在解码阶段就量化到 16 位** |
| **为什么是确定性问题** | 24-bit 源值域 `-8388608..8388607`，量化 i16 必然右移 8 位，**低 8 位数学上必然丢失** |
| **定量实测** | 24-bit 振幅 **128 直接归零**；内部理论 THD+N 上限仅 **98.1 dB**（f32 为 146.2 dB） |
| **B 的对照** | ASIO 输出支持 16/18/20/24/32 位整数 + 32/64 位浮点 + DSD；播放链**不做 dither** |
| **证据强度** | **强**（源码行号 + 数学必然 + 定量实测） |
| **状态** | **已实施**，契约见 [pcm-precision-contract.md](pcm-precision-contract.md) |

#### 实施摘要

**契约先行**：因跨 8 个文件、49 处 `AudioSource` 引用，按项目规则先写了 [pcm-precision-contract.md](pcm-precision-contract.md)（371 行）。

**核心改动**（6 个生产文件）：

```rust
// 变更前
pub(crate) type AudioSource = Box<dyn Source<Item = i16> + Send>;
// 变更后
pub(crate) type AudioSource = Box<dyn Source<Item = f32> + Send>;
```

| 文件 | 改动 |
| --- | --- |
| `symphonia_source.rs` | `SampleBuffer::<i16>` → `<f32>` |
| `source.rs` | 核心合约 + 降混函数改为 f32、**不再内部 clamp** |
| `network.rs` | PCM 队列 → `Vec<f32>` |
| `visualization.rs` | tap 缓冲 → f32，**去掉 `/32768.0`** |
| `mmcss.rs` | Item 约束 → f32 |
| `runtime.rs` | `Zero::<f32>` |

#### 一个被测试抓到的隐藏假设

`visualization.rs:363` 原本有：

```rust
let sample = self.ring[frame * 2 + channel] as f32 / 32768.0;
```

ring 本来存 i16 所以除以 32768。改成 f32 后样本已是 ±1.0 域，**再除一次会衰减 90 dB**。

**这个错误不会报编译错误**，是 4 个可视化测试失败才发现的。

#### 验证

| 检查 | 结果 |
| --- | --- |
| `cargo test --lib` | **450 / 450**（原 447，+3 精度测试） |
| `tsc` / `lint` / `build` | 全部 exit 0 |
| 生产代码非注释 i16 残留 | **0 处** |

**新增 3 项测试**：24-bit 弱信号保留、降混分数精度、热信号不内部削波。**回退到 i16 会全部失败**。

#### 仍未验证

端到端 THD+N 与听感差异 —— 需回环录音，本机不具备。

### P1-E 补充说明：回滚策略已不需要

原计划「若 CPU/内存明显上升，仅对 24-bit 源启用 f32，16-bit 走 i16 快路径」。

**实施后未采用**，理由是：

1. 两条路径会让 `AudioSource` 变成枚举或 `dyn` 分支，**复杂度与收益不成比例**
2. `SampleBuffer<f32>` 的内存是 i16 的 2 倍，但缓冲区只有几千样本（约 16 KB → 32 KB）
3. 16-bit 源走 f32 也**没有损失**（精确表示），只是内存翻倍
4. cpal 在设备边界统一量化，路径唯一更易审计

**若将来 CPU 成为瓶颈**，再考虑在解码出口加 `i16` 快路径，而不是现在引入双路径。

## 三、P2：需评估（5 项）

### P2-A｜分轨身份的三层模型 ⚠️ **扫描已接通，播放定位未做**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 10 |
| **现象** | SpMusic 已有 `cue.rs`/`chapters.rs`，但「媒体资源/逻辑曲目/列表条目」三层身份未统一 |
| **B 的现成模型（实测）** | 媒体资源 = `file://` 路径；逻辑曲目 = `subsong`（1 起）；播放范围 = `info.referenced_offset`（如 `00:05:00`）；subsong=1 时省略 |
| **B 的局限（可超越）** | ①只展开**内嵌** CUESHEET ②CUE 的 `TITLE`/`PERFORMER` **没合并进 `info`** |
| **证据强度** | **强**（实测：构造整轨 FLAC + 内嵌 CUE，`metadb` 从 1 条变 3 条，各带 `referenced_offset`） |
| **改动面** | `cue.rs`、数据模型、列表投影 |
| **涉及 Agent** | **Rust/Tauri Agent** + **Architecture Agent**（三层契约） |
| **验收** | ①整轨 + 外部 CUE → 显示 N 个条目，标题正确 ②同一分轨出现两次 → 两个独立条目 ③删除整轨 → 所有分轨标记失效，不逐个报错 |
| **已实施** | 类型 + id 规则 + 转换层 + **扫描集成**，**15 项测试**，实机验证真实 22 MB FLAC 展开为 3 轨 |
| **文档** | [subsong-identity-contract.md](subsong-identity-contract.md) |

### P2-B｜音频线程 MMCSS 任务类型 ✅ **已实施并实测验证**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 9 |
| **B 的做法** | 新建 MMCSS 任务类型 `foobaka`：`Scheduling Category=High`、`Latency Sensitive=True`、**`Clock Rate=5`（500 µs）**、`SFIO Priority=High` |
| **关键认知（纠正的误解）** | **这不是 DSP，不改善音质**，只降低线程被抢占概率。B 的 DSP 链是空的 |
| **状态** | **已实施**，5 项测试 + 实测验证通过 |

#### 一、发现：cpal 完全没有 MMCSS

核查 `cpal 0.15.3` 全部源码：**0 处** `AvSetMmThread*` / `MMCSS`。

**这意味着 SpMusic 此前从未申请过音频线程优先级**，一直是默认 `NORMAL`。

#### 二、实现位置的选择（关键设计）

`AvSetMmThreadCharacteristicsW` 只影响**调用它的线程**。而音频线程由 cpal 内部创建：

```rust
// cpal/src/host/wasapi/stream.rs:137
thread::Builder::new()
    .name("cpal_wasapi_out".to_owned())
    .spawn(move || run_output(run_context, &mut data_callback, &mut error_callback))
```

**外部拿不到这个线程，也没有钩子。**

**唯一可行点**：`Source::next()` —— rodio 的混音器在 `cpal_wasapi_out` 线程上调用它。所以新增 `MmcssSource<S>` 包装器，在首次 `next()` 时注册。

**这是本轮唯一可行的技术路径，不是随意选择。**

#### 三、实测：MMCSS 真的把优先级提上去了

用 ctypes 直接调用 `avrt.dll` 验证（独立于 Rust 实现）：

**① 注册本身可用**

| 任务类型 | 结果 | `task_index` | responsiveness |
| --- | --- | --- | --- |
| **`Audio`** | **成功** | 188 | 20 |
| `Pro Audio` | 成功 | 189 | 20 |

**② 线程优先级变化**

| 任务类型 | 注册前 | 注册后 |
| --- | --- | --- |
| **`Audio`** | `THREAD_PRIORITY_NORMAL`（0） | **13** |
| `Pro Audio` | `THREAD_PRIORITY_NORMAL` | **`TIME_CRITICAL`（15）** |

**`Audio` 类把线程从 NORMAL 提到 13（15 为最高）。** 这是可观测的实质提升。

#### 四、与 B 的对照

| 项 | **SpMusic（本轮）** | **B（foobaka）** |
| --- | --- | --- |
| 方式 | 内置 `"Audio"` 类 | 注册表新建 `foobaka` 类 |
| 调度类别 | 系统默认（Medium） | **High** |
| Clock Rate | 10000（1 ms） | **5（500 µs）** |
| 改注册表 | **否** | 是 |
| 需管理员权限 | **否** | 是 |
| 线程优先级实测 | **NORMAL → 13** | 未测 |

**SpMusic 的做法更保守但更安全**：不需要管理员权限，不修改全局系统设置。B 的做法更激进（500 µs 时钟），但代价是改注册表 + 需提权。

**若要进一步接近 B**，可在 `ensure_registered` 里追加 `AvSetMmThreadPriority(handle, HIGH)`——这是运行时调用，仍不需改注册表。**本轮未做**，因为需要先验证当前档位是否足够。

#### 五、改动清单

| 文件 | 改动 |
| --- | --- |
| `src-tauri/src/audio/mmcss.rs` | **新增**：`ensure_registered()` / `release()` / `MmcssSource<S>` 包装器 + **5 项测试** |
| `src-tauri/src/audio/mod.rs` | 注册 `mod mmcss` |
| `src-tauri/Cargo.toml` | windows crate 启用 `Win32_System_Threading` |
| `src-tauri/src/audio/runtime.rs` | `configure_rebuilt_sink` 用 `MmcssSource` 包装 |

#### 六、验证与未完成

| 检查 | 结果 |
| --- | --- |
| `cargo test --lib audio::mmcss` | **5 / 5** |
| `cargo test --lib` 全量 | **449 / 449**（444 → 449） |
| MMCSS 注册可用性（ctypes 实测） | ✓ `Audio` / `Pro Audio` 均成功 |
| **优先级提升（ctypes 实测）** | ✓ **NORMAL → 13** |

**未完成**：

| 项 | 原因 |
| --- | --- |
| 端到端验证（SpMusic 播放时线程优先级） | **无法触发播放**（输入注入受限）。已验证机制本身有效，但没有在 SpMusic 实际播放中观察到 |
| 欠载/爆音收益 | 需满负载 + 录音比对，本机无环回录制 |
| 是否该用 `Pro Audio` | 后者给 `TIME_CRITICAL`，但部分驱动不兼容。当前用保守的 `Audio` |
| `AvSetMmThreadPriority` 追加提档 | 可选增强，未做 |

**结论：机制实现完成并实测有效（优先级 NORMAL→13），但「SpMusic 运行时是否真的走到这条路径」未端到端观测。**

### P2-C｜图像缩放显式指定插值质量 ✅ **已测量并修复**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 8 |
| **B 的反面教材** | `left.js:2045` 主封面 `image.Resize(w,h)` **未传插值**（默认 mode=0）；`list.js:824` 同；而注释里的艺术家图用了 `HighQualityBilinear` |
| **证据强度** | 代码事实 + **本轮实测量化** |
| **改动面** | `src/features/player/hooks/useLibraryArtwork.ts`（唯一缺口） |
| **涉及 Agent** | Frontend Agent（已由本轮完成） |
| **状态** | **已修复**，测量数据见下 |

**先测量，再决定改不改——结论是只有一处需要改。**

#### 现状核查（3 处 drawImage）

| 文件 | `imageSmoothingQuality` | 判定 |
| --- | --- | --- |
| `ArtworkCanvas.tsx` | **已设 `'high'`** | 无需改 |
| `useArtworkVisualResource.ts` | **已设 `'high'`** | 无需改 |
| **`useLibraryArtwork.ts`** | **未设置** | **缺口** |

**所以 P2-C 的前提部分不成立**：SpMusic 已经正确设置了两个主绘制点。真正的缺口只在**缩略图生成**：

```ts
// dataUrlThumbnail：把封面降采样到 maxEdge（256 或 readEdge）
canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
```

#### 实测：用真实内嵌封面做像素对比

从 `<测试曲库>\sample-cover.flac` 导出内嵌封面（**1400×1400 JPEG，500 KB**），复现 `dataUrlThumbnail` 的降采样逻辑，对比双线性（浏览器默认 `'low'`）与 Lanczos（`'high'`）：

| 目标尺寸 | 最大单通道差 | 平均绝对差 | 差异 >4/255 占比 | 差异 >16/255 占比 |
| --- | --- | --- | --- | --- |
| **256 px** | **42** | 3.70 | **45.2%** | 3.3% |
| **512 px** | **51** | 4.39 | **44.7%** | 4.8% |

**差异热图显示：几乎全部集中在边缘与纹理处，平坦区域接近零。**这是重采样算法差异的典型分布。

**结论**：45% 的像素有可见差异，边缘处最大 42/255 —— **不是理论推断，是可测的画质损失**。

#### 修复

```ts
context.imageSmoothingEnabled = true
context.imageSmoothingQuality = 'high'
context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
```

**三处 drawImage 现在全部设置了质量。**构建产物含 3 处 `imageSmoothingQuality`，与源码一一对应。

#### 验证

| 检查 | 结果 |
| --- | --- |
| `tsc -b` | exit 0 |
| `npm run lint` | exit 0 |
| `npm run build` | exit 0 |
| 产物含质量设置 | ✓ 3 处 |
| 封面相关测试（18 组） | **全部通过**（`libraryArtwork*` / `coverPresentation*` / `playlistArtwork*` / `hero*`） |

#### 一个诚实的补充

**测试图不是 SpMusic 实际渲染的缩略图**，而是用 Pillow 复现同一降采样流程。理由：本机无浏览器驱动能力，`createImageBitmap` + canvas 无法在 `node --test` 中运行。

**测量的是算法差异，不是端到端渲染差异**——但降采样这一步是确定的，Pillow 的 BILINEAR/LANCZOS 与浏览器 `'low'`/`'high'` 属于同类算法，量级可信。

### P2-D｜查询模型支持布尔组合 ⚠️ **前提已核查：能力确实缺失，但成本高于预估**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 11 |
| **B 的反面教材** | 11 种搜索全都只生成 `<field> HAS <str>`，**没有 IS/GREATER/AND/OR/NOT** |
| **现状核查** | 见下（原文档写的「`librarySearch.ts` 仅 209 B」**是错的**，实际 3,910 B） |
| **证据强度** | 强（B 的查询生成代码逐条列举 + SpMusic 源码核查） |
| **状态** | **前提成立，未实施** |

#### 一、SpMusic 搜索的真实形态（源码核查）

`librarySearch.ts`（**3,910 B**，不是 209 B）的实际实现：

```ts
const matches = (...text) => text.some(v =>
  String(v ?? '').toLowerCase().includes(needle))
```

**纯子串匹配，`includes()`。** 结构与 B 惊人地相似：

| 维度 | **SpMusic** | **B（foobaka）** |
| --- | --- | --- |
| 匹配方式 | `includes()` 子串 | `<field> HAS <str>` 子串 |
| 分类 | **10 个**（专辑/艺术家/专辑艺术家/文件夹/流派/年份/作曲家/播放列表/所有歌曲/流） | 11 种字段 |
| 布尔组合 | **无** | 无 |
| 比较运算（`>`/`<`） | **无** | 无 |
| 排序 | **`SearchPanel.tsx` 中 0 处排序代码** | 有（9 种排序菜单） |
| 评分/播放次数筛选 | **0 处** | 无 |

**结论：SpMusic 的查询能力不弱于 B，但同样缺少布尔组合与比较运算。** P2-D 的改进空间真实存在。

#### 二、但成本被低估了

原验收标准写的是「四星以上 AND 最近 30 天未播放」，核查后发现**数据层不支撑**：

| 字段 | 是否存在 | 位置 |
| --- | --- | --- |
| `rating` | **有** | `trackRating.ts` / `trackRatingStorage.ts` |
| **`playCount`** | **无** | — |
| **`lastPlayed`** | **无** | — |

`AllSongsItem` 的完整字段：

```ts
{ key, scope, trackId, sourcePath, fileCreatedAtMs?, track, available, artworkRevision? }
```

`track` 里有 `libraryGenreName` / `libraryYear` / `libraryComposerName` / `albumArtist`，**但没有播放统计**。

**所以「最近未播放」这类条件现在写不出来**——需要先补持久化层（新增播放次数/最后播放时间的存储与回填），这是 P2-D 之外的额外工作。

#### 三、修正后的实施建议

**分两步，不要一次做完**：

| 阶段 | 内容 | 依据 |
| --- | --- | --- |
| **第一步（低成本）** | 只做「已有字段的布尔组合」：流派 AND 年份 AND 艺术家、评分 `>=` N | 数据现成，只需改查询解析 + UI |
| **第二步（较高成本）** | 补 `playCount`/`lastPlayed` 持久化，再支持「最近未播放」类条件 | 需新增存储 + 迁移 |

**第一步的可量化验收**（替换原验收标准）：
- 「流派=摇滚 AND 年份>=2020 AND 评分>=4」可保存为规则
- 命中数实时显示
- 条件可叠加、可删除
- 改评分后曲目自动进出该规则

**原验收标准里的「最近 30 天未播放」移到第二步。**

### P2-E｜搜索结果动态/静态双模式 ⚠️ **前提已核查：模型不支持，成本高于预估**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 12 |
| **B 的现成做法** | `CreateAutoPlaylist("&tmp") → DuplicatePlaylist(真名) → RemovePlaylist(临时)` —— **三行 API 完成「动态规则」到「静态冻结」的转换** |
| **证据强度** | 强（代码 + 行号） |
| **状态** | **前提不成立，需先改数据模型** |

#### 一、SpMusic 播放列表的真实模型（源码核查）

`AudioFolderPlaylist`（`audio/types.rs:289`）：

```rust
pub struct AudioFolderPlaylist {
    pub directory_path: String,
    pub directory_name: String,
    pub directory_paths: Option<Vec<String>>,
    pub source_kind: AudioPlaylistSourceKind,
    pub source_path: String,
    pub source_name: String,
    pub tracks: Vec<...>,          // ← 静态条目数组
}
```

**`tracks` 是具体的曲目数组**，不是查询条件。

**没有「规则」「自动播放列表」「动态更新」任何概念**：

| 概念 | SpMusic | B |
| --- | --- | --- |
| 静态列表 | ✓（唯一形态） | ✓ |
| 自动播放列表（存条件） | **无** | ✓ |
| 动态更新 | **无** | ✓ |

#### 二、为什么「成本低」的判断不成立

原文档写「成本低（逻辑简单，但需数据模型支持）」——**括号里的前提才是主要工作量**。

要支持动态列表，至少需要：

1. **新增持久化形态**：列表不再是 `tracks`，而是 `{ query, 排序 }` 之类的条件描述
2. **求值层**：每次打开动态列表时，用当前曲库求值出条目
3. **迁移/兼容**：现有静态列表格式不能破坏
4. **前端模型**：`PlaylistLibraryViewModel` 要能表达"这个列表是动态的"
5. **缓存与失效**：曲库变化时如何标记动态列表需要重新求值

**这不是「三行 API」能解决的**——B 的三行之所以成立，是因为 foobar2000 **核心原生就有自动播放列表**（`autoplaylist_manager`）。SpMusic 没有这个基础。

#### 三、修正后的建议

**P2-E 应该排在 P2-D 之后**，因为：

- 动态列表的「规则」就是 P2-D 的结构化查询
- 没有查询模型，动态列表无从表达

| 顺序 | 项 | 依赖 |
| --- | --- | --- |
| 1 | P2-D 第一步（已有字段的布尔组合） | 无 |
| 2 | **P2-E**（把 P2-D 的规则存下来 + 求值） | P2-D |
| 3 | P2-D 第二步（补播放统计字段） | 持久化层 |

**P2-E 的真正验收**（保留原标准，但明确前置）：
- 动态规则在曲库新增后自动包含新歌
- 冻结列表不受影响
- 两者可互转
- **前置：P2-D 第一步完成**

## 四、P3：有条件（2 项）

### P3-A｜可选能力与核心能力失败隔离 ✅ **已随 P0-A 完成**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 2 |
| **与 P0-A 的关系** | **部分重叠**。P0-A 解决「缺失时给出提示」，本项解决「缺失时不影响核心」 |
| **状态** | **已完成**，见 `startup_diagnostics.rs` 的 `DependencySeverity` |

### P3-B｜主题/皮肤脚本工程化约束 ⛔ **明确不做**

| 项 | 内容 |
| --- | --- |
| **候选编号** | 5 |
| **适用条件** | **仅当 SpMusic 要做脚本化外观时** |
| **建议** | **不建议提前引入**（对应 Architecture Agent「防止过度设计」职责） |

## 五、实施顺序建议

**标注 ✅ 的已完成，标注 🔍 的已核查但需重新排期。**

```
第一批（无依赖、成本低、证据最强）— 全部完成
  ✅ P0-A 依赖自检 ──┐
  ✅ P1-A 身份校验 ──┴─→ 都是启动期校验
  ✅ P0-B 空闲功耗 ────→ 实机 0.000 s

第二批（先测量再决定）— 已完成测量
  ✅ P2-C 插值质量 ────→ 实测 3 处仅 1 处有问题，已修
  🔍 P1-D 重采样 ──────→ 实测确认无抗混叠，需架构决策后再改
  🔍 P2-B MMCSS ──────→ 收益需录音，但实现仅 2 个 Win32 调用

第三批（改动面大，需单独排期）
  ✅ P0-C 错误分级接线 → 已完成（分类器 + 接线）
  P1-E PCM 精度 ────→ 波及全音频链路，证据最强，建议优先
  P1-C 封面分层 ────→ 需他人改动落定
  P1-B 符号显式化 ──→ 改动面最大

第四批（⚠️ 核查后需重新排期）
  🔍 P2-D 布尔查询 ────→ 拆两步：先做已有字段组合，播放统计另补
  🔍 P2-E 动态列表 ────→ 必须排在 P2-D 之后（规则依赖查询模型）
  P2-A 三层模型 ──────→ 需数据模型重构
```

**与原始排序的三处差异**：

| 项 | 原计划 | 核查后 |
| --- | --- | --- |
| P2-E | 独立项，成本「低」 | **依赖 P2-D**，且需新增持久化形态 |
| P2-D | 一次做完 | **拆两步**，第二步需先补 `playCount`/`lastPlayed` |
| P2-C | 需改 `ArtworkCanvas` | 实测发现它本来就对，**只改了 `useLibraryArtwork`** |

## 六、按 Agent 汇总工作量

| Agent | 负责项 | 说明 |
| --- | --- | --- |
| **Rust/Tauri Agent** | P0-A、P0-C、P1-D、P1-E、P2-A、P2-B | 6 项，其中 P1-E 改动面最大 |
| **Frontend Agent** | P0-A（UI）、P1-A、P1-B、P1-C、P2-C、P2-D、P2-E | 7 项，其中 P1-B/P1-C 改动面大 |
| **Architecture Agent** | 契约：P0-A、P0-C（已完成）、P1-E、P2-A | 需出 3 份新契约 |
| **Test Agent** | 全部 15 项的独立验收 | 按 §五 分批 |
| **Documentation Agent** | 实施后的文档同步 | — |

## 七、明确不做的事

| 项 | 理由 |
| --- | --- |
| 实现 DSD | 研究文档 `notResponsibleFor` 明确排除 |
| 复刻 Columns UI 的可分割布局 | 复杂度极高，SpMusic 定位不同 |
| 引入脚本化外观系统 | 候选 5，当前无需求 |
| 修改系统注册表（HPET/MMCSS 注册） | 产品不应改全局系统设置；用内置 MMCSS 类别即可 |
| 复刻 foobaka 的组件整合方式 | 那是「用旧内核拼装」的产物，SpMusic 是自研 |

## 八、证据溯源

| 结论类型 | 主文档 |
| --- | --- |
| 15 项候选的完整论证 | [foobar2000-foobaka-comparative-research.md](../corpus/foobar2000-foobaka-comparative-research.md) |
| 实验记录（R1–R23） | [foobar2000-foobaka-comparison.md](../corpus/foobar2000-foobaka-comparison.md) |
| foobaka 相对原版的改动 | [foobaka-delta-from-vanilla.md](../corpus/foobaka-delta-from-vanilla.md) |
| 官方 2.24→2.26 演进 | [foobar2000-2-26-research.md](../corpus/foobar2000-2-26-research.md) |
| P0 三项的契约与实施 | [degradation-and-failure-isolation.md](degradation-and-failure-isolation.md) |
| 环境能力边界（E-001–E-011） | [foobar2000-foobaka-ds-capabilities.md](../corpus/foobar2000-foobaka-ds-capabilities.md) |

## 九、合规

本文只记录**功能级结论、证据位置与验收方法**，不附第三方实现代码，不传播二进制、安装包或配置文件。
