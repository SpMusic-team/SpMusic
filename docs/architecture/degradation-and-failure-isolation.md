---
doc_id: "ARCH-DEGRADATION-AND-FAILURE-ISOLATION"
title: "降级边界与失败隔离：P0 三项的架构评审"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "research"
created: "2026-11-13"
updated: "2026-11-27"
source_documents:
  - "docs/corpus/foobar2000-foobaka-comparative-research.md"
  - "docs/corpus/foobar2000-foobaka-comparison.md"
  - ".rea-analysis/foobaka-reverse-findings-01.md"
---

# 降级边界与失败隔离：P0 三项的架构评审

> 归档说明：本文来自研究分支 `recover/foobaka-research-2026-11-15@c20ff0c`，实施状态和代码位置以该历史快照为准，不代表当前 `develop` 的能力。完整来源见[研究归档](../corpus/foobaka-research-archive.md)。

> 归档口径：原状态：in-progress；原适用范围：v0.2-candidate。

## 实施进度

| 项 | 状态 | 证据 |
| --- | --- | --- |
| **P0-3 解码失败分级** | **已接入解码器** | 见 §八（契约）与 §十一（接线） |
| **P0-1 依赖自检** | **全链路已实施** | 见 §十 |
| **P0-2 空闲态收敛** | **已实施并实测** | 见 §九 |


本文为 foobar2000/foobaka 逆向研究（[comparative-research.md](../corpus/foobar2000-foobaka-comparative-research.md)）中 **P0 三项候选**的落地评审。三项都涉及**跨模块契约**，按 [AGENTS.md](../../AGENTS.md)「架构评审触发条件」必须先定边界再实施。

## 一、来自逆向的三条实证教训

| # | 教训 | 实证 |
| --- | --- | --- |
| 1 | **可选依赖缺失会击穿核心能力** | B 缺两个未注册 COM → 整个 UI 归零，只剩 `O.o，脚本有错误哦！:(` |
| 2 | **空闲渲染无「无事即停」判据** | 一个歌词组件带来 **99 个额外线程**，空闲占 8–18% 单核 |
| 3 | **失败信息不分阶段，无法诊断** | 需靠 `不支持的格式或文件损坏` 这类笼统文本猜测 |

## 二、三项候选的边界定义

### P0-1：依赖自检与可诊断的失败提示

**问题**：SpMusic 在关键依赖（运行库、音频设备、DLL、外部组件）缺失时，用户看到什么？

**当前状态**：`AudioErrorCode` 有 12 个变体，但没有「依赖缺失」这一类；启动期没有自检。

**边界决定**：

| 层 | 职责 | 归属 |
| --- | --- | --- |
| **启动自检** | 探测关键依赖，产出结构化报告 | Rust/Tauri Agent |
| **失败提示** | 把结构化报告映射为可读提示 | Frontend Agent |
| **契约** | `StartupDiagnostics` 结构 | Architecture（本文） |

**契约草案**：

```
StartupDiagnostics {
  checks: [DependencyCheck],
  overall: Ready | Degraded | Blocked,
}
DependencyCheck {
  id: string,            // "audio.device" / "runtime.vcruntime" / ...
  status: Ok | Missing | Unsupported,
  detail: string | null,
  severity: Critical | Optional,   // Critical=不可用; Optional=降级
  remedy: string | null,           // 用户可执行的修复提示
}
```

**关键设计约束（来自教训 1）**：

- `severity: Optional` 的检查失败 **不得** 让 `overall` 变成 `Blocked`
- 只有 `Critical` 失败才允许阻止启动
- **禁止** 任何模块因可选依赖缺失而让整个应用不可用

### P0-2：空闲态「无事即停」

**问题**：SpMusic 空闲（无播放、窗口最小化）时是否仍在跑渲染循环或轮询？

**边界决定**：

| 层 | 职责 | 归属 |
| --- | --- | --- |
| 渲染循环调度 | 有内容才排下一帧 | Frontend Agent |
| 后台轮询 | 无订阅者时停止 | 各自模块 |
| 验收基线 | 空闲 CPU < 0.5 s / 60 s | Test Agent |

**设计约束（来自教训 2）**：

- 任何 `setInterval` / `requestAnimationFrame` 循环必须有**显式停止条件**
- 窗口不可见（`document.visibilityState === 'hidden'`）时暂停视觉更新
- **线程/定时器数量不得随可选组件数量线性增长**

### P0-3：解码失败分级

**问题**：`AudioErrorCode` 无法区分「格式不支持」与「文件局部损坏」。

**边界决定**：在 `AudioErrorCode` 之外增加 **`failureStage`** 字段，而不是继续膨胀枚举。

**为什么用字段而非枚举变体**：

- 阶段（stage）与原因（code）是**正交**的两个维度
- 用字段可保持枚举稳定，前端已消费的 `code` 不受影响
- 新增阶段不需要改前端 switch

**契约草案**：

```
AudioErrorCode 增加：
  CorruptFile        // 文件局部损坏（可尝试恢复）
  TruncatedFile      // 文件截断
  SeekTableMissing   // 定位表缺失（可降级为线性扫描）

AudioCommandError 增加字段：
  failureStage: Detect | Metadata | Decode | Seek | Output | null
  offsetBytes: u64 | null    // 发现问题时的文件偏移（可诊断）
```

**兼容性**：`failureStage` 与 `offsetBytes` 均为可选字段，旧前端忽略即可，**不破坏现有契约**。

## 三、实施顺序与依赖

```
① error.rs 契约扩展（P0-3）        ← 无依赖，最先做
    ↓
② 启动自检（P0-1 Rust 侧）          ← 依赖 error.rs 的概念
    ↓
③ 前端失败提示（P0-1 FE 侧）        ← 依赖 ②
    ↓
④ 空闲渲染收敛（P0-2）              ← 独立，可并行
```

**为什么 P0-3 先做**：它是纯增量（新增可选字段），风险最低，且为 P0-1 提供「失败要分阶段」的范式。

## 四、验收标准

| 项 | 可量化判据 | 验证方式 | 状态 |
| --- | --- | --- | --- |
| P0-1 | 注入缺失依赖 → 应用仍可播放；提示指明缺失项与修复路径 | 手工 + 单元测试 | **自检已实施**（11+8 测试通过），前端展示待接入 |
| P0-2 | 空闲 60 s CPU < 0.5 s；最小化后定时器暂停 | 计时脚本 | **✓ 已实测通过**（0.000 s，见 §9.7） |
| P0-3 | 局部损坏 FLAC（中间 1% 破坏）能播放其余部分；无 seektable 能播 | 合成语料 | 契约已完成，解码器接线未做 |

## 五、明确不做的事

| 项 | 理由 |
| --- | --- |
| 实现完整的依赖管理/自动安装 | 超出范围，且带来安全与权限问题 |
| 引入插件级失败隔离框架 | 当前无插件执行需求（`plugin-host-design.md` 为设计阶段） |
| 复刻 foobar2000 的 MMCSS 系统调优 | 需管理员权限改全局设置，产品不应默认做 |

## 六、风险与未知

| 风险 | 缓解 |
| --- | --- |
| 启动自检拖慢冷启动 | 自检异步执行，不阻塞首窗口；参考 A 的 257 ms 冷启动作为预算参考 |
| `failureStage` 字段前端未使用 | 先只写不读，后续 UI 逐步消费 |
| 空闲渲染收敛影响体验 | 先降帧后停帧，用可配置项过渡 |

## 七、交接

本文通过后：

- **P0-3** → Rust/Tauri Agent（`src-tauri/src/audio/error.rs` + 解码路径）
- **P0-1 Rust 侧** → Rust/Tauri Agent
- **P0-1 FE 侧** → Frontend Agent
- **P0-2** → Frontend Agent
- **验收** → Test Agent（独立验证，不复用实施方的自测）

## 八、P0-3 实施记录（已完成）

### 8.1 改动清单

| 文件 | 改动 |
| --- | --- |
| `src-tauri/src/audio/error.rs` | 新增 `AudioFailureStage` 枚举（5 阶段）、3 个错误码、`failure_stage` / `offset_bytes` 可选字段、`staged_audio_error()` / `corrupt_file_error()` 构造函数、6 项测试 |
| `src-tauri/src/lib.rs` | 把一处 `AudioCommandError` 结构体字面量改为 `audio_error()` 构造函数（新字段导致字面量不再兼容） |
| `src/features/player/services/audioCommands.ts` | 同步 `AudioErrorCode` 新增 3 项、新增 `AudioFailureStage` 类型、`AudioCommandError` 增加两个可选字段 |
| `src/features/player/model/playerCopy.ts` | 补 3 条用户文案 |
| `src/features/player/services/audioCommands.errorContract.test.mjs` | **新增**：契约守卫测试（4 项） |
| `eslint.config.js` | 把 `.rea-analysis` 加入 `globalIgnores`（内容为第三方逆向样本，非本项目代码） |

### 8.2 验证结果

| 检查 | 结果 |
| --- | --- |
| `cargo test --lib audio::error` | **6 / 6 通过** |
| `cargo test --lib`（全量） | **424 / 424 通过**（连跑 2 次一致） |
| `npx tsc -b` | **exit 0** |
| `npx eslint`（我改的文件） | **exit 0** |
| `node --test audioCommands.errorContract.test.mjs` | **4 / 4 通过** |
| `node --test audioCommands.summary.test.mjs` | **3 / 3 通过** |

### 8.3 类型系统暴露的一处遗漏

新增 3 个错误码后，`npx tsc -b` 立即报错：

```
useAudioPlayer.ts(444,10): error TS7053:
  Property 'CORRUPT_FILE' does not exist on type '{ ... readonly INTERNAL_ERROR: "音频后端内部错误。" }'
```

**这正是契约守卫的价值**：`appCopy.audio.errors[error.code]` 是索引访问，新增 code 而不补文案会在编译期失败，而不是在运行期让用户看到原始后端字符串。

补文案后类型检查通过。新增的 `audioCommands.errorContract.test.mjs` 把这条约束固定下来，防止后续再漂移。

### 8.4 兼容性说明

`failure_stage` 与 `offset_bytes` 均为 `Option`，序列化时用 `skip_serializing_if` 省略：

- 旧前端忽略未知字段 → **不破坏**
- 现有 12 个错误码行为完全不变 → **不破坏**
- 新增的 3 个错误码是**增量**，且都补了中英文案

**证据等级**：代码事实 + 测试通过（实测）。

### 8.5 尚未接线

本轮只完成**契约层**。以下仍是待办：

| 待办 | 说明 |
| --- | --- |
| 在解码路径调用 `staged_audio_error()` | 目前 `SymphoniaError` → `AudioCommandError` 的映射仍是 `InternalError`，未区分阶段 |
| 用 `corrupt_file_error()` 报告偏移 | 需要 symphonia 能给出错误位置；当前 API 未必提供 |
| 前端展示 `failureStage` | 目前只写入，未读取 |
| seektable 缺失时降级而非失败 | 需要先在解码器层探测 CUESHEET/SEEKTABLE 是否存在 |

**这几项改动面在 `symphonia_source.rs`（未读全）与解码错误映射处**，属于 Rust/Tauri Agent 的后续工作。
## 九、P0-2 实施记录（已完成）

### 9.1 基线扫描（改动前）

对 359 个前端文件（排除测试与临时目录）扫描：

| 类型 | 数量 |
| --- | --- |
| `setInterval` | **5** |
| `setTimeout` | 30 |
| `requestAnimationFrame` | 44 |

`setTimeout` 与 `requestAnimationFrame` 多为按需触发。**周期性空转风险集中在 5 个 `setInterval`。**

### 9.2 逐个核查结果

| # | 位置 | 周期 | 守卫条件 | 结论 |
| --- | --- | --- | --- | --- |
| ① | `ControlDock.tsx:271` | 500 ms | `!isPlaying` 时不启动 | 条件正确，缺可见性守卫 |
| ② | `PlayerSurface.tsx:2776` | 100 ms | `if (!session && !coverDragActive) return` | **条件正确**（仅过渡/拖拽期） |
| ③ | `useAudioPlayer.ts:999` | 1000 ms | **无条件** | **发现问题**（见 9.3） |
| ④ | `useAudioPlayer.ts:4550` | 500 ms | `phase !== 'playing'` 时返回 | 条件正确，缺可见性守卫 |
| ⑤ | `useAudioPlayer.ts:4597` | 100 ms | `document.hidden` 时停止 | **已正确实现**（唯一有可见性守卫的） |

**结论**：⑤ 是全项目唯一已经正确处理页面隐藏的定时器，可作为其他处的参照范式。

### 9.3 发现的问题：无变化的会话每秒都写盘

`persistCurrentSession`（`useAudioPlayer.ts:967`）有业务守卫，但**没有「值未变就不写」的判断**：

```ts
// 改动前
export function persistPlaybackSession(session: SavedPlaybackSession): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(session))
  } catch { /* ... */ }
}
```

checkpoint 定时器每秒调用一次 → **每秒一次 JSON 序列化 + 同步 localStorage 写入**，即使位置完全没变。

**这与逆向发现形成对照**：B 的 `metadb` 在热启动时**零重写**（R7.5），而此处是每秒必写。同一类问题的两种极端。

### 9.4 改动

| 文件 | 改动 |
| --- | --- |
| `src/features/player/model/playbackSessionStorage.ts` | 加入 `lastPersistedSession` 缓存，序列化后比对，相同则跳过；写入失败时清空缓存以便下次重试；`clearPlaybackSession` 同步清空缓存 |
| `src/features/player/hooks/useAudioPlayer.ts` | checkpoint 定时器增加 `visibilitychange` 守卫：页面隐藏时**先 flush 一次**再停止定时器，可见时恢复 |
| `src/features/player/model/playbackSessionStorage.test.mjs` | **新增** 5 项测试 |

**关键设计点**：

1. **用序列化字符串比对，不用对象身份** —— 调用方每 tick 构造新对象，身份比较会永远失配
2. **隐藏时先 flush 再停** —— 不能因为停表而丢掉最后一次位置
3. **写失败清空缓存** —— 否则会误以为已保存，而实际存储里什么都没有

### 9.5 量化结果

模拟 60 秒：

| 场景 | 改动前 | 改动后 |
| --- | --- | --- |
| **空闲（位置不变）** | **60 次写盘** | **1 次** |
| 播放中（位置每秒变化） | 60 次 | 60 次 |

**空闲写盘减少 98%，播放行为完全不变。**

（播放时必须写入：位置真的在变，跳过一次会丢进度。）

### 9.6 验证

| 检查 | 结果 |
| --- | --- |
| `npx tsc -b` | **exit 0** |
| `eslint`（改动文件） | **exit 0** |
| 新增 `playbackSessionStorage.test.mjs` | **5 / 5 通过** |
| 既有 `playbackSessionStorage.test.ts` | **3 / 3 通过**（无回归） |
| `playerArtworkRecovery.test.mjs` | 11 / 11 |
| `mostPlayedIndependent.test.mjs` | 6 / 6 |
| `audioCommands.summary` / `.errorContract` | 3/3、4/4 |

### 9.7 实机验收（已完成，2026-11-13 15:15–15:30）

趁 SpMusic 实机空闲，在真实运行的应用上做了测量。

#### 环境

| 项 | 值 |
| --- | --- |
| 构建 | `src-tauri\target\debug\app.exe`（连接 `npm run dev` 的 5173 端口） |
| 前端 | 已确认产物包含本轮改动（`dist` 于 14:23 重建，含 `if(t===Vn)return` 去重逻辑） |
| 状态 | 界面已显示、**未打开音频**、未播放 |
| 窗口 | 1647×1279，类名 `Tauri Window` |

#### 空闲 CPU 实测（60 秒）

| 时刻 | 累计 CPU | 瞬时占用 | 线程数 |
| --- | --- | --- | --- |
| 10 s | 0.000 s | 0.00% | 39 |
| 20 s | 0.000 s | 0.00% | 36 |
| 30 s | 0.000 s | 0.00% | 36 |
| 40 s | 0.000 s | 0.00% | 36 |
| 50 s | 0.000 s | 0.00% | 36 |
| 60 s | **0.000 s** | **0.00%** | 36 |

**验收标准「空闲 60 s CPU < 0.5 s」：✓ 通过（实测 0.000 s）**

#### 最小化状态（30 秒）

| 指标 | 值 |
| --- | --- |
| 最小化后 30 s CPU | **0.000 s** |
| 线程数 | 未增长 |

#### 与 foobaka 的直接对比

| 指标 | **SpMusic** | **foobaka（B）** | 差距 |
| --- | --- | --- | --- |
| 空闲 60 s CPU | **0.000 s** | 1.72–3.52 s / 20 s | — |
| 空闲瞬时占用 | **0.00%** | **8.6%–17.6%** | **数量级** |
| 线程数 | **36** | **133** | **-97** |

**SpMusic 在空闲功耗上已经优于 foobaka，且差距是数量级的。**

#### 未能完成的部分（如实记录）

**「无变化会话不写盘」的运行时验证未完成。**原因：

| 尝试的触发方式 | 结果 |
| --- | --- |
| 命令行传入音频路径 | **无效** —— `lib.rs` 未处理命令行参数 |
| 通过 CDP 注入 localStorage | **不可用** —— Rust 侧未启用 WebView2 remote debugging |
| 直接写 leveldb | **风险过高**，二进制格式不适合手写 |
| 文件对话框 / 拖放 | 需输入注入，本会话不可靠 |

**已完成的替代验证**：

1. **构建产物核对**：反编译 `dist/assets/app-*.js`，确认包含 `if(t===Vn)return` 去重、`catch{Vn=null}` 失败清缓存、`clear` 清缓存三处逻辑
2. **单元测试**：5 项新增测试覆盖「60 次调用只写 1 次」「内容变化写 2 次」「相同内容不同对象只写 1 次」「clear 后能重写」「写失败不污染缓存」
3. **量化模拟**：空闲 60 s 写盘 60 次 → 1 次

**结论**：代码正确性与构建产物已核实，**运行时行为未直接观测**，标记为「待有输入注入能力时补测」。
## 十、P0-1 实施记录（自检层已完成）

### 10.1 改动清单

| 文件 | 改动 |
| --- | --- |
| `src-tauri/src/startup_diagnostics.rs` | **新增模块**：`DependencySeverity` / `DependencyStatus` / `StartupVerdict` / `DependencyCheck` / `StartupDiagnostics` + 2 个探测函数 + `evaluate()` + **11 项测试** |
| `src-tauri/src/lib.rs` | 注册 `mod startup_diagnostics`；新增 `app_startup_diagnostics` 命令；加入 `invoke_handler` |
| `src/features/app/services/startupDiagnostics.ts` | **新增**：TS 契约类型 + `getStartupDiagnostics()` / `describeStartupProblem()` / `failedChecks()` / `isBlocked()` / `isStartupDiagnostics()` |
| `src/features/app/services/startupDiagnostics.test.mjs` | **新增 8 项测试** |

### 10.2 核心设计：severity 的**不对称**行为

这是整个模块存在的理由：

| 失败项 severity | verdict | 是否阻止启动 |
| --- | --- | --- |
| 全部 OK | `READY` | 否 |
| 仅 `OPTIONAL` 失败 | **`DEGRADED`** | **绝否** |
| 任一 `CRITICAL` 失败 | `BLOCKED` | 是 |

`StartupDiagnostics::from_checks()` 的实现保证了这一点：

```rust
let verdict = if checks.iter().any(|c| c.is_failure()
        && c.severity == DependencySeverity::Critical) {
    StartupVerdict::Blocked
} else if checks.iter().any(DependencyCheck::is_failure) {
    StartupVerdict::Degraded   // 可选失败只能到这里
} else {
    StartupVerdict::Ready
};
```

**可选失败在类型层面就无法升级为 `Blocked`。**这正是 foobaka 那个缺陷的反面。

### 10.3 已实现的两项检查

| 检查 id | severity | 判据 | 失败含义 |
| --- | --- | --- | --- |
| `paths.app` | **Critical** | `AppPaths::prepare()` 成功 | 无法持久化任何东西 |
| `audio.output` | **Critical** | `AudioOutputInfo.sample_rate_hz > 0` | 无法发声 |

**两项都被标为 Critical 是有意的**：缺配置目录无法记住播放列表，缺音频输出无法播放——都不是「降级」，是「不可用」。

**Optional 类检查目前为空**，因为 SpMusic 当前没有可选依赖。字段与判定逻辑已就位，等有可选能力时直接加行即可。

### 10.4 命令层

```rust
fn app_startup_diagnostics(paths: State<'_, AppPaths>) -> StartupDiagnostics
```

- 复用 **setup 阶段已 `manage` 的 `AppPaths`**，而不是重新探测——避免自检结果与实际启动状态不一致
- 失败时逐项 `tracing::warn!`，支持问题时可直接看日志
- 返回完整报告而非布尔值，让前端决定如何呈现

### 10.5 前端契约

`describeStartupProblem()` 的返回规则：

| 情况 | 返回 |
| --- | --- |
| 无报告（探测本身失败） | `null` |
| 全部通过 | `null`（**不显示「一切正常」的噪音**） |
| 有失败 | `detail + remedy`，多项时追加「另有 N 项需要处理。」 |
| 失败但无 detail | 退回显示 `id`（**永不返回空字符串**） |

**`getStartupDiagnostics()` 在命令不可用时返回 `null` 而不是抛异常** —— 诊断探针本身若把启动搞崩，比没有诊断更糟。

### 10.6 验证结果

| 检查 | 结果 |
| --- | --- |
| `cargo test --lib startup_diagnostics` | **11 / 11 通过** |
| `cargo test --lib`（全量） | **435 / 435 通过**（从 424 增至 435） |
| `npx tsc -b` | **exit 0** |
| `npm run lint` | **exit 0** |
| `node --test startupDiagnostics.test.mjs` | **8 / 8 通过** |

### 10.7 前端展示接入（已完成）

| 文件 | 改动 |
| --- | --- |
| `src/features/app/components/StartupDiagnosticsNotice.tsx` | **新增组件**：启动时调用一次自检，按 verdict 渲染提示条 |
| `src/features/app/styles/startup-diagnostics.css` | **新增样式**：使用项目既有 `--app-*` 变量，跟随外观主题 |
| `src/app/App.tsx` | 在 `AppearanceProvider` 内、`PlayerShell` 之前挂载 |
| `src/index.css` | 引入新增样式表 |

**渲染规则**：

| 情况 | 表现 |
| --- | --- |
| 全部通过 | **不渲染任何东西**（不显示「一切正常」的噪音） |
| `DEGRADED`（仅可选失败） | 中性色提示条 + 「知道了」按钮，**可关闭** |
| `BLOCKED`（关键失败） | 警示色提示条，**不可关闭**（role=`alert`） |

**设计取舍**：

1. **放在 `PlayerShell` 之前**：即使主界面初始化失败，提示条仍能显示——这正是它存在的意义
2. **关闭状态不持久化**：依赖问题比一次 UI 关闭更持久，下次启动应重新提示
3. **CSS 用 `--app-*` 而非 Tailwind 语义变量**：前者是外观主题实际覆盖的那一层
4. **`overflow-wrap: anywhere`**：依赖路径可能很长，避免整窗横向滚动

**验证**：

| 检查 | 结果 |
| --- | --- |
| `npx tsc -b` | **exit 0** |
| `npm run lint` | **exit 0** |
| `npm run build` | **exit 0**（3.70 s） |
| CSS 打包 | ✓ `startup-diagnostics` / `data-verdict` / `__dismiss` 均在产物中 |
| JS 打包 | ✓ `app_startup_diagnostics` 调用已包含 |
| `cargo test --lib` | **435 / 435** |
| 前端测试（3 组） | **8 + 5 + 4 全通过** |

### 10.8 仍未完成

| 项 | 说明 |
| --- | --- |
| 可选检查项 | 当前无 `OPTIONAL` 检查（SpMusic 无可选依赖）。等候选 2（能力隔离）落地时补 |
| Blocked 时真正阻断启动 | 目前只显示警示条，**未阻止应用继续初始化**。是否阻止需产品决定 |
| 更多检查维度 | 只覆盖「目录」与「音频输出」。可扩展：WebView2 版本、可用磁盘空间、字体、GPU 加速 |
| 运行时实测 | 未能构造真实失败场景（缺目录/缺设备），提示条的实际显示**未在实机上看到过** |

**结论**：自检链路**从探测到展示已全部接通并构建通过**，但「真实失败时的显示效果」仍未在实机验证——因为没有可靠的失败注入手段。


## 十一、P0-3 接线记录（解码器已接入阶段分类）

### 11.1 改动前的实际处境（与预期不同）

第 8.5 节曾把「接线」列为待办，理由是「需改 `SymphoniaError` 映射，面较大」。实际核查后发现**候选 15 的四点中已有三点原本就实现**：

| 候选 15 的要求 | 改动前状态 | 证据 |
| --- | --- | --- |
| ① 错误按阶段分类 | **未接线** | 所有 Symphonia 错误统一映射为 `UnsupportedFormat` |
| ② 连续错误计数器 | **已实现** | `symphonia_source.rs:749` `let mut decode_errors = 0;`，`MAX_DECODE_RETRIES = 3` |
| ③ seektable 缺失降级为线性 seek | **已实现** | `try_seek` 有 **7 处** `linear_seek()` 回退点 |
| ④ 错误带偏移位置 | **字段已备，无法填充** | `offset_bytes` 字段存在，但 symphonia 的 `Error` 不提供字节偏移 |

**所以真正的缺口只有 ①**：分类逻辑本身。

### 11.2 新增：`symphonia_failure.rs`

把 symphonia 的 6 个 `Error` 变体映射到应用的失败阶段词汇：

| Symphonia 变体 | code | stage | recoverable | 理由 |
| --- | --- | --- | --- | --- |
| `IoError(UnexpectedEof)` | **`TRUNCATED_FILE`** | Decode | 是 | 文件提前结束，可读前缀仍可能播放 |
| `IoError(_)` 其它 | `UNREADABLE_FILE` | Decode | 是 | 权限/掉盘，不是解码问题 |
| `DecodeError` | **`CORRUPT_FILE`** | Decode | 是 | 解码器已容忍连续 3 次，到此即流损坏 |
| `Unsupported` | `UNSUPPORTED_FORMAT` | **Detect** | 否 | 认识容器但不支持其中特性 |
| `LimitError` | `CORRUPT_FILE` | Decode | 否 | 触发安全上限，对用户等于播不了 |
| `SeekError(Unseekable/ForwardOnly)` | **`SEEK_TABLE_MISSING`** | Seek | 是 | **可播不可拖**，foobar2000 视为警告 |
| `SeekError(OutOfRange/InvalidTrack)` | `PlaybackFailed` | Seek | 是 | 真的是坏请求 |
| `ResetRequired` | `PlaybackFailed` | Decode | 是 | 控制流信号，不是数据损坏 |

**`is_seek_degradation()`** 把「只损失拖动、不损失播放」的判断收敛成一个具名谓词，避免调用方各自内联 match。

### 11.3 接线点

`source.rs` 的 `open_source` 错误分支：

```rust
let failure = symphonia_failure::classify(&error);
tracing::warn!(
    failure_code = ?failure.code,
    failure_stage = ?failure.stage,
    recoverable = failure.recoverable,
    ...
);
staged_code_error(failure.code, failure.stage, message, failure.recoverable)
```

**改动前的行为**：所有失败都是 `UNSUPPORTED_FORMAT`，用户与遥测都无法区分「格式不支持」与「文件坏了」。

### 11.4 一个测试预期被改变（并因此暴露了改进价值）

`source_tests.rs` 的 `load_track_ref_rejects_header_only_damaged_audio` 原本断言：

```rust
assert_eq!(error.code, AudioErrorCode::UnsupportedFormat);
```

该测试构造一个截断到 44 字节头的 WAV。按新分类，这应当是 `TRUNCATED_FILE` —— 容器已识别、编码受支持，只是文件提前结束。

**更新后的断言**：

```rust
assert_eq!(error.code, AudioErrorCode::TruncatedFile);
assert_eq!(error.failure_stage, Some(AudioFailureStage::Decode));
```

**这条测试从「验证一个笼统错误」变成了「验证错误能区分阶段」**，是本次改动价值的最小证据。

### 11.5 验证

| 检查 | 结果 |
| --- | --- |
| `cargo test --lib symphonia_failure` | **9 / 9 通过** |
| `cargo test --lib`（全量） | **444 / 444 通过**（435 → 444） |
| `npx tsc -b` | **exit 0** |
| `npm run lint` | **exit 0** |
| `startupDiagnostics.test.mjs` | 8 / 8 |
| `audioCommands.errorContract.test.mjs` | 4 / 4 |

### 11.6 仍未完成

| 项 | 说明 |
| --- | --- |
| **`offset_bytes` 无法填充** | symphonia 的 `Error` 只有 `&'static str`，**不携带字节偏移**。要填这个字段需要换用能给出位置的读取器，或自己在 `FormatReader` 外包装记录位置。当前 `corrupt_file_error()` 已定义但**未被调用** |
| 前端展示 stage | `failureStage` 已随错误传到前端，但**没有任何 UI 消费它**（提示文案仍按 `code` 走） |
| 连续错误的阈值可调 | `MAX_DECODE_RETRIES = 3` 是既有值，未验证 3 是否合适 |
| 实机验证 | 未构造真实损坏文件跑完整播放路径，仅在单元层验证分类 |

**结论**：候选 15 的**分类接线已完成**，`io/超时/损坏/截断/seek` 现在各自有独立错误码与阶段。但「带字节偏移」这一点受 symphonia API 限制，仍需另找方案。
