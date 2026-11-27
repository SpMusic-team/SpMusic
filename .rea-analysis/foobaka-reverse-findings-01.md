---
doc_id: "REA-FOOBAKA-REVERSE-FINDINGS-01"
title: "foobaka mixture 定点静态逆向 · 第一批：主题 JS 宿主链与按钮图缺陷归因"
doc_type: "research-findings"
status: "draft"
owner_agent: "Architecture Agent"
version_scope: "research"
created: "2026-11-12"
updated: "2026-11-12"
source_documents:
  - "docs/tasks/foobar2000-foobaka-ds-research-goals.md"
  - ".rea-analysis/foobaka-sample-inventory.md"
  - "增量更新.zip"
  - "foobaka Mixture ver1.7.12\\"
---

# 定点静态逆向 · 第一批

按任务卡 §1「对普通功能做定点静态逆向」执行。**每次只问一个明确问题**。本篇覆盖两个问题：

- **Q1**：foobaka 的主题界面由哪些层构成，谁是渲染宿主？
- **Q2**：增量包 C 改动了什么，为什么必须改？

## Q0 前置：编码规范化（否则无法分析）

18 个主题 JS 中 **16 个是 GBK/CP936 编码**，非 UTF-8。首次直接分析时 REA 报告 `invalid_utf8_files=16`，仅 2/18 文件被解析。

处置：建立规范化副本 `.rea-analysis/foobaka-themes-utf8/`（GBK→UTF-8，去 BOM）。复测结果：

| 指标 | 原始目录 | 规范化副本 |
| --- | --- | --- |
| parsed_javascript_files | **2 / 18** | **18 / 18** |
| invalid_utf8_files | 16 | **0** |
| parse_failures | 0 | 0 |
| visited_ast_nodes | 1,959 | **78,150** |
| semantic retained relations | 518 | **35,962** |

**证据**：`ev_5dc0d10a23f928496cd8873a2c79055d53da3335213afaa54e60e98bde7f4480`（规范化副本，完整解析）对照 `ev_dbf9820c7ae281ff312f384e2d4bf2cf5192d490df322eeb243d4edab7f83c72`（原始目录，仅 2 文件）。

**方法学结论**：该主题的静态分析必须先解决编码。规范化副本是派生物，源文件哈希仍以 `.rea-analysis/foobaka-manifest.csv` 为准。

## Q1 渲染宿主

### 观测

`foobaka-themes\Mix\` 下 18 个 JS 使用同一套宿主 API：

| API 家族 | 出现次数（合计） | 判定 |
| --- | --- | --- |
| `window.GetProperty` / `SetProperty` | 128 | WSH/SMP 系面板持久化属性 |
| `window.Repaint()` | 34（仅 left.js） | 面板重绘 |
| `on_paint(gr)` + `gr.GdiDrawText` | 逐文件均 ≥1 | GDI 自绘面板 |
| `on_notify_data(name, info)` | 逐文件均 1 | 面板间消息总线 |
| `window.NotifyOthers` | 44 | 面板间广播 |
| `fb.TitleFormat(...).Eval()` | 多 | foobar2000 格式化字段 |
| `gdi.Font` / `gdi.CreateImage` | 多 | GDI 资源 |

`on_paint` / `on_size` / `on_mouse_*` / `on_playback_*` 的回调命名与签名属于 **WSH Panel Mod / Spider Monkey Panel** 家族契约。

### 判定（经纯净目录对照）

```
foobar2000.exe  2.24.6 x86
 └─ foo_ui_columns 2.1.0                  Columns UI 布局容器
     └─ foo_uie_wsh_panel_mod_plus        WSH 面板加强版（JScript9）
         └─ Mix\left\left.js 等 18 个 JS
```

**决定性证据（纯净目录对照）**：从发布 zip 全新解压（988 文件，`profile\user-components` 为空）后运行，`profile\features.log` 记录：

```
+参数选项页面: 工具/WSH 面板加强版
+分栏用户界面扩展: 面板/WSH 面板加强版
+用户界面元件: WSH 面板加强版
+主菜单命令: 帮助/WSHM 帮助文档
```

**无任何 Spider Monkey Panel 记录。**

### 两次误判的复盘（这比结论本身更重要）

**第一判**：依据 API 名（`window.GetProperty`/`gdi.Font`/`on_notify_data`）判为 WSH。**方向正确**，但当时给出的佐证里有一条是错的——「18 个 JS 中 `smp.` 零次出现」这个论证无效，因为 `smp.` 根本不是真实命名空间。

**第二判（误推翻）**：看完整目录的运行日志，发现注册了 `Spider Monkey Panel`，于是把宿主改成 SMP。**错了**。原因是完整目录里的 SMP 是**作者发布之后（2025-09-18）另行安装**的组件，它注册了但**不承接主题脚本**。

**真正的判据**：**剔除后装组件的纯净目录对照**。只有在这种减法实验里，才能确定「谁在真正承接」。

**通用教训**：
1. 「模块被注册/被加载」≠「模块承接了该功能」。
2. 「某名字/前缀不存在」不能反证归属，除非先核实目标对象的真实 API 表。
3. 整合包目录天然混装「发布内容 + 后装内容」，任何依赖关系判定都必须先分离两者。

## Q2 增量包 C 的改动与缺陷归因

### 改动事实

C 与 B 逐文件 SHA-256 比对：5 个 JS + 1 sln 中 **4 个字节完全一致**，仅 `Mix\left\left.js` 变更（19 增 / 3 删，77,460 → 77,932 B）。

### 调用链（左栏面板）

```
on_init()                     left.js:202
  └─ InitButtons()            PlaylistManager.js:173
  └─ [C 新增] clear_off/ov/on = btnImgs.clear.*   left.js:208-212

on_size() ──► GetCoordinates() ──► refresh_bt()   left.js:193
                                        │
                                        ▼
                                   Queue.js:30
                                   clear.bt[i] = new button(clear_off, clear_ov, clear_on)

sxys()  (配色刷新入口)          left.js:2681
  ├─ changecolor(true)          Common.js:986  ← 按 ppt.setmode 切换 black/white
  ├─ btnImgs = createButtonImages(...)   Search.js:16
  │     └─ 内部先 Dispose 旧图：clear_off && clear_off.Dispose()   Search.js:18-24
  ├─ [C 新增] clear_off/ov/on = btnImgs.clear.*   left.js:2684-2688
  ├─ myinputbox.clear.bt.update(...)              left.js:2689
  ├─ InitButtons()
  ├─ init_icons()
  └─ [C 新增] refresh_bt() + window.Repaint()     left.js:2694-2698
```

### 缺陷机制

**根因**：`clear` 对象只在 `refresh_bt()`（Queue.js:30）里被填充。`createButtonImages()`（Search.js:18-24）会 **Dispose 掉旧的 `clear_off/ov/on` 图像对象**，但原版 `sxys()` 在此之后没有重新赋值，也没有调用 `refresh_bt()`。于是 `refresh_bt` 内 `new button(clear_off, clear_ov, clear_on)` 拿到的是**已被 Dispose 的失效句柄**。

**为何不易被发现**：`on_paint` 的绘制调用被静默捕获——

```js
try {
    clear.bt[i].draw(gr, ww - 30, ..., 255);
} catch (e) {}          // left.js:434-436
```

`catch (e) {}` 吞掉所有异常且无任何日志。表现是队列条目的「清除(×)」按钮**静默消失或画错**，用户只看到「切配色后按钮没了」，控制台无报错。

### 修复内容

C 版在 4 处打补丁，构成完整闭环：

| # | 位置 | 内容 | 作用 |
| --- | --- | --- | --- |
| 1 | left.js:208-212 | `on_init` 末尾从 `btnImgs` 回填 `clear_*` | 初始化时序兜底 |
| 2 | left.js:2684-2688 | `createButtonImages` 之后立即回填 `clear_*` | **正中根因**：接住被 Dispose 的新图 |
| 3 | left.js:2694-2696 | `refresh_bt()`（带 `typeof` 守卫） | 用新图重建按钮实例 |
| 4 | left.js:2698 | `window.Repaint()` | 让重建结果可见 |

三处均使用 `typeof x !== "undefined"` 或 `typeof x === "function"` 守卫，说明作者**已知目标符号可能未定义**——即他并不确定 `btnImgs`/`refresh_bt` 在本文件作用域内一定存在。这与实测一致：`createButtonImages` 定义在 `Search.js`、`refresh_bt` 定义在 `Queue.js`，二者都是 left.js 的**同目录兄弟文件**，实际可达性依赖面板脚本的拼接方式。这一层在文件系统层面**未被证实**，见 §未知。

附带改动：队列字体 `14→18`、副标题 `9→12`、副标题 Y 偏移 `+8→+16`，删除 `TODO:` 占位。属独立的外观调整，与缺陷修复无关。

### 证据分级

- **【实证·产物】** 全部行号、SHA-256、调用链、`catch(e){}` 静默吞噬、Dispose 顺序 —— 见 `.rea-analysis/foobaka-themes-utf8/`
- **【推断】** 「切配色后按钮消失」是用户可见症状。推断依据是根因必然导致失效句柄 + 异常被吞；**实际复现需运行验证**，见 §下一步

## 可逆性验证（已执行）

在隔离副本 `.\.rea-analysis\foobaka-test-B\`（1,199 文件，排除 3 个纯媒体大件）中做过回滚演练：

| 步骤 | left.js SHA-256（前 16） |
| --- | --- |
| 原版备份 `left.js.orig` | `422126B72639752F` |
| 增量包 C 版本 | `1A6D8F0397F6E883` |
| 恢复原版后 | `422126B72639752F`（与备份逐字节一致） |

结论：A/B/A 干预可用，回滚可靠。**原始样本目录 `foobaka Mixture ver1.7.12\` 未被修改**。

## U1 已解：面板脚本拼接机制（crash reports 一手证据）

样本自带 `crash reports\` 目录（35 组 `.dmp` + `.txt`，2024-12-11 至 2025-07-06），**是作者自己开发期的崩溃日志**，其中包含逐面板的脚本加载清单。这解开了 U1。

以 `crash reports\failure_00000035.txt` 的 `Recent events` 为例：

```
WSH 面板加强版 (foobaka Panels v1.1.X by trqf Nadir):
  解析文件"...\foobaka-themes\common\Common.js"
  解析文件"...\foobaka-themes\common\PlaylistManager.js"
  解析文件"...\foobaka-themes\common\Queue.js"
  解析文件"...\foobaka-themes\common\Search.js"
  解析文件"...\foobaka-themes\common\Seekbar.js"
  解析文件"...\foobaka-themes\common\Volume.js"
  解析文件"...\foobaka-themes\Mix\left.js"
  初始化用时 36 毫秒
```

**机制**：WSH 面板加强版支持「多脚本按序拼接注入同一作用域」。`left.js` 之所以能调用 `createButtonImages`（Search.js）与 `refresh_bt`（Queue.js），是因为面板配置把 `Common.js`、`PlaylistManager.js`、`Queue.js`、`Search.js`、`Seekbar.js`、`Volume.js`、`left.js` **依次载入同一面板上下文**。

由此确认三个面板名与其脚本集：

| 面板名（日志原文） | 载入脚本 |
| --- | --- |
| `foobaka Playlist v1.1.X by Nadir` | Common.js, ControlScrollbar.js, HIDE.js, list.js |
| `foobaka Panels v1.1.X by trqf Nadir` | Common.js, PlaylistManager.js, Queue.js, Search.js, Seekbar.js, Volume.js, left.js |
| `foobaka Groups Palylist v1.0 by trqf Nadir` | （初始化用时 12 毫秒，脚本清单未在该段完整列出） |

**注意**：日志中的路径形如 `foobaka-themes\common\Common.js`（缺 `Mix\` 层），与实际磁盘布局 `foobaka-themes\Mix\common\Common.js` **不一致**。这是作者开发机当时的目录结构，发布版已重组。因此**不能**直接拿日志路径当本样本的路径依据，只能取「拼接顺序」这一结构性事实。

### 附带产出：组件版本清单（比版本资源可靠）

`failure_00000035.txt` 的 `Components` 段给出了 B 内核当时的完整组件版本，比读 PE 版本资源更可靠（本样本多数 DLL 无版本资源）：

- `foobar2000 核心 1.6.10`
- `Columns UI 2.1.0`
- `WSH Panel Mod Plus 1.5.7.5`
- `ESLyric 1.0.1.7 (Beta)`
- `播放统计信息 3.0.2`（foo_playcount）
- `SACD 解码器 1.4.7`、`FFmpeg Decoder Wrapper 0.7`、`ASIO+DSD 输出 0.1.6` 等

**这与发布包 `version.txt` 的 `v1.6.10` 一致**，却与 `foobar2000.exe` 的 `2.24.6.0` 资源冲突。见下一条重要更正。

### ⚠ 更正：B 的内核版本已实测定论

初次盘点依据 `version.txt` 与 PE 资源存在冲突，一度存疑。**运行期实测已定论**：

| 证据 | 内容 | 权重 |
| --- | --- | --- |
| **运行中进程模块版本** | `foobar2000.exe` → `2.24.6.0` | **最高** |
| **运行期 `profile\features.log`** | 全部 10 条记录均为 `foobar2000 v2.24.6`（2025-08-15 至 2026-11-12） | **最高** |
| 根目录 `features.log` | 5,319 B，全部 `v1.6.10`（2022-04 至 2025-07） | 中等（**上游 foobaka 遗留文件**） |
| 根目录 `version.txt` | `foobar2000 v1.6.10` | 低（同为遗留） |
| readme 自述 | `v2.24.6 [x86]` | 中等 |
| `crash reports\`（35 份） | `App: foobar2000 v1.6.10`，2024-12 至 2025-07 | 低（**作者开发期旧时代产物**） |

**定论：B 内核 = foobar2000 v2.24.6，x86。**

**教训**：`version.txt`、根目录 `features.log`、`crash reports\` 三处都是上游/开发期的**陈旧遗留文件**，作者发布时未清理。它们一致指向 v1.6.10，形成一个**自洽但错误的证据簇**——单看三者会得出完全错误的结论。只有运行期实际加载的模块版本与本次会话写入的 `profile\features.log` 才是权威。

这条对 SpMusic 有直接方法论意义：**静态文件里的版本字符串永远不能独立作为版本依据**，必须取运行期自报。（研究文档 L1 关于「跨会话持久化」的讨论同样受益于这个教训——快照必须能被校验，而非盲信。）

## 未知与待证伪

| 编号 | 未知 | 性质 | 下一步 |
| --- | --- | --- | --- |
| ~~U1~~ | ~~跨文件函数可达性~~ | **已解决**（见 §U1） | — |
| ~~U5~~ | ~~B 内核实际版本~~ | **已定论：2.24.6 x86**（运行期实测） | — |
| U2 | 上述缺陷的实际用户可见症状 | 推断，未运行验证 | 隔离环境「切深浅色 → 观察队列×按钮」录像 |
| U3 | `foobaka.exe`（1.2 MB 无版本资源）用途 | 未分析 | 后续批次 |
| U4 | `Exception` 是否真的被抛出 | 推断。若 `clear` 未定义则 `clear.bt` 先抛，同样被吞 | 运行期注入探针 |
| **U6** | **本次运行 `O.o，脚本有错误哦！:(` 的脚本错误内容** | **实测到的现象，具体错误未取到**。`features.log` 只记录功能增删，不记录脚本异常；图标/内容区未绘制 | 打开 foobar2000 控制台（View → Console）或面板右键 → 报错详情 |
| U7 | 日志提到的 `foobaka Groups Palylist v1.0` 对应哪组脚本 | 未查。B 中无该名称的明显文件 | 解析 Columns UI 面板配置 |
| U8 | `failure_00000035.dmp` 崩溃点 `foo_uie_wsh_panel_mod_plus+4E3DCh` | 未定位。`C0000005` 读 `43570008h`，栈含 SendDlgItemMessageW/SendMessageW | 需对该 DLL 做静态反汇编（后续批次） |
| U9 | ~~主题实际宿主是 WSH 还是 SMP~~ | **已定论：WSH 面板加强版**（纯净目录对照，见 §Q1） | — |
| U10 | 发布包（988 文件）与用户目录（1,201 文件）的差异来源 | **已查明**：`profile\user-components\` 下 SMP、foo_scrobble、foo_playlist_attributes 均为发布后（2025-09-18）另装，不在 zip 内 | — |
| U11 | 脚本错误 `CODE: 0x80020101` 的具体抛出位置 | 未定位。纯净解压版同样报错，与 SMP 无关 | 需 `foo_uie_wsh_panel_mod_plus` 反汇编或 JScript 调试 |

## 对 SpMusic 的可迁移原则

1. **静默 catch 是缺陷放大器。** `catch (e) {}` 把「资源句柄失效」变成「UI 元素无提示消失」。SpMusic 的 Rust/TS 边界应区分「可忽略的绘制失败」与「必须上报的状态错误」，绘制层降级也应留可观测信号。
2. **资源重建必须通知持有方。** 图像/句柄被 Dispose 后，所有持有引用的消费者必须收到失效通知。这与研究文档 P1 提的「DSP 缓冲生命周期」、O5「设备切换后重建」是同一类问题：**生命周期变更需显式传播**。
3. **初始化顺序需要守卫。** 三处补丁都加了 `typeof` 守卫，本质是承认「跨文件符号可达性不确定」。SpMusic 的 Tauri 前端应把跨模块依赖显式化，而非依赖加载顺序。

## 合规

本篇仅记录文件事实、哈希、行号与功能级契约，**未附第三方实现代码片段以外的方法体全文**，未分发安装包或组件二进制。
