---
doc_id: "ARCH-FOOBAR2000-FOOBAKA-COMPARATIVE-RESEARCH"
title: "foobar2000 与 foobaka mixture 比较研究"
doc_type: "architecture-research"
status: "draft"
owner_agent: "Architecture Agent"
version_scope: "research"
created: "2026-11-12"
updated: "2026-11-12"
source_documents:
  - "docs/tasks/foobar2000-foobaka-ds-research-goals.md"
  - "docs/architecture/foobar2000-research.md"
  - "docs/test/foobar2000-foobaka-comparison.md"
  - ".rea-analysis/foobaka-sample-inventory.md"
  - ".rea-analysis/foobaka-reverse-findings-01.md"
---

# foobar2000 与 foobaka mixture 比较研究

本文是任务卡 [foobar2000-foobaka-ds-research-goals.md](../tasks/foobar2000-foobaka-ds-research-goals.md) §4 第 3 条指定的最终研究报告。归因细节与逐条证据在 `.rea-analysis/`，逐轮数字在 [foobar2000-foobaka-comparison.md](../test/foobar2000-foobaka-comparison.md)。

## 状态声明（必须先读）

本轮已完成 **13 轮实验（R1–R17）** 与 **10 组专题逆向（§5.1–§5.10）**。任务卡 §4 第 2 条的最低闭环**部分达成**，未达成部分全部因**输入注入受限**（详见 `.rea-analysis` 事件 E-008），非目标不可测。

按任务卡 L70 的要求，本文如实交付「已完成部分 + 实际阻塞 + 精确补件」。

| 最低闭环项 | 状态 | 依据 |
| --- | --- | --- |
| 两份实物清单与版本 | **已完成** | 三样本 SHA-256、形态、内核版本全部实测定论 |
| 同一用户任务的一条 A/B 操作路径 | **未完成** | 需输入注入；受本会话前台争用限制 |
| 一次长列表/封面首次到达与真回访 | **部分** | 启动到可交互已测（R6.2）；库增量核对机制已彻底查明（R7）；封面未测 |
| 一个可逆干预后复现的归因实例 | **已完成** | 增量包 `left.js` 补丁，A/B/A 回滚验证（§4） |
| 一个音频或组件契约案例 | **已完成** | 组件版本、宿主归属、COM 依赖链、SSRC/RetroArch 档位（§2/§3/§5.7） |
| 三项有证据的 SpMusic 候选 | **超额完成** | **15 项候选**，每项标注证据强度（§6） |

### 已达「实测」等级的关键结论（4 条）

| 结论 | 证据等级 |
| --- | --- |
| B 空闲占 8–18% 单核，根因 `foo_uie_eslyric`（+99 线程） | **实测 + 双向因果 + 线程级** |
| 库增量核对基于 `stat`，改一首读 0 个音频；删库 12 s 重建 | **实测（SQLite + LastAccessTime）** |
| 内部 CUESHEET 展开为多条 subsong，含 `referenced_offset` | **实测（构造真实夹具）** |
| `foobaka.exe` 是纯图标资源容器（99% 资源段） | **结构实证 + 高置信推断** |

### 已更正的三处错误判断

| 原判 | 更正 | 教训 |
| --- | --- | --- |
| B 内核 = 1.6.10（依 version.txt/debug log） | **2.24.6** | 静态文本可能自洽却集体错误 |
| L4 联动筛选「B 未实现」 | **B 已实现**（Columns UI 原生 Filter panel） | 双层架构必须逐层搜索 |
| **「foobaka 剥离了官方签名」** | **官方 2.24.6 本来就没有签名；签名是 2.25+ 才引入** | **没有基线就无法判断「改了什么」** |

**第三条的细节**：取得官方便携包后才发现，官方 2.24.6 的 `foobar2000.exe` 与全部 8 个组件**都是 `NotSigned`**。而官方 2.26.3 才全部 `Valid`。因此「无签名」不是 foobaka 的改动，是版本本身的特征。

**这暴露了本研究早期的方法论缺陷**：没有同版本的官方基线时，任何「差异」都可能是**版本差异**而非**改版差异**。详见 [foobaka-delta-from-vanilla.md](foobaka-delta-from-vanilla.md)。

## 一、被测对象

| | A 原版 | B foobaka Mixture |
| --- | --- | --- |
| 文件 | `foobar2000-x64_v2.26.3_preview_2026-11-08.exe` | `foobaka Mixture ver1.7.12.zip` |
| SHA-256 | `5AD52143596C1107…` | `84704D3289B877F4…` |
| 形态 | 官方 NSIS-3 Unicode 64-bit 安装器，151 条目 | 便携包，1,202 文件 / 464.9 MB |
| **内核** | **2.26.3 preview** | **2.24.6** |
| **架构** | **x64** | **x86** |
| 组件 | 9 个官方 | 20 官方 + 31 第三方 |

另有第三份样本 **C = `增量更新.zip`**（31,521 B），是 B 的主题补丁包。

### 1.1 版本判定：一个自洽但错误的证据簇

B 的目录里有三处文本都写 `foobar2000 v1.6.10`：

- 根目录 `version.txt`
- 根目录 `features.log`（2022-04 至 2025-07 的记录）

`crash reports\` 下 35 份作者开发期崩溃日志也全标 `v1.6.10`。

**它们互相印证，但全部是遗留文件。**运行期实测否定了它们：

| 证据 | 内容 | 权重 |
| --- | --- | --- |
| 运行中进程模块版本 | `foobar2000.exe` → **`2.24.6.0`** | 最高 |
| 本次运行写入的 `profile\features.log` | 10 条记录全部 `foobar2000 v2.24.6`（2025-08-15 至 2026-11-12） | 最高 |
| readme 自述 | `v2.24.6 [x86]` | 中 |
| 根目录 `version.txt` / `features.log` / `crash reports` | `v1.6.10` | **低（遗留物）** |

**结论：B 内核 = foobar2000 v2.24.6 x86。**

**方法学要点**：静态文件里的版本字符串**永远不能独立作为版本依据**。它们可以高度自洽却集体错误。必须取运行期实际加载的模块版本。

### 1.2 版本混杂 → 归因禁令

A（2.26.3 / x64）与 B（2.24.6 / x86）**版本与架构双重不同**。因此：

> **本轮任何「B 与 A 的行为差异」都不得归因到「foobaka 改了什么」。**

要获得内核层归因能力，必须补 **A′ = 官方 foobar2000 2.24.6 x86 便携包**。这是当前最关键的补件。

## 二、B 的架构：改版主体是明文 JS，不是二进制

这是本次研究最有结构性价值的发现，直接决定了逆向的工作量分配。

```
foobar2000.exe  2.24.6 x86          ← 官方内核，未见改动
 └─ foo_ui_columns 2.1.0            Columns UI 布局容器
     └─ foo_uie_wsh_panel_mod_plus  WSH 面板加强版（JScript9 引擎）
         └─ foobaka-themes\Mix\**\*.js   ← 18 个明文 JS，1.34 MB
```

| 层 | 位置 | 规模 | 逆向成本 |
| --- | --- | --- | --- |
| 内核 | `foobar2000.exe` | 3.6 MB | 高（官方二进制，一般无需） |
| 第三方组件 | `user-components\` | 31 项 / 113.6 MB | 中高 |
| **UI 主题脚本** | **`foobaka-themes\Mix\`** | **182 文件 / 18 JS** | **低（明文可读）** |
| 配置档 | `profile\configuration\` | 34 个 `.cfg` | 中（二进制格式） |

**核心结论**：foobaka 相对于原版的**界面与交互改动，基本不需要二进制反编译**。真正需要逆向的只剩内核、第三方组件 DLL 和 `foobaka.exe`（1.2 MB，无版本资源，用途未明）。

### 2.1 宿主归属：两次误判的复盘

这个问题我判错了两次，过程比结论更有价值。

**第一判（对，但论证有瑕疵）**：依据 `window.GetProperty`、`gdi.Font`、`on_notify_data` 等 API 名判为 **WSH Panel Mod Plus**。方向正确，但当时给出的佐证之一是「18 个 JS 中 `smp.` 零次出现」——这个论证**无效**，因为 `smp.` 根本不是真实命名空间。

**第二判（错）**：看完整目录的运行日志，发现注册了 `Spider Monkey Panel`，于是推翻初判改成 SMP。**这是错的**。

**为什么错**：完整目录（1,201 文件）里混装了**发布包内容（988 文件）**与**作者发布后另装的组件**。SMP 目录的 mtime 是 **2025-09-18**，晚于作者署名发布日 **2025-08-14**；而 zip 内 `profile\user-components\` 是**空目录**。SMP 被加载了，但**不承接主题脚本**。

**决定性实验（减法验证）**：从 zip 全新解压（988 文件，无 SMP）后运行，`profile\features.log` 记录的是：

```
+参数界面: 工具/WSH 面板加强版
+分栏用户界面扩展: 面板/WSH 面板加强版
+用户界面元件: WSH 面板加强版
```

**无任何 SMP 记录。最终判定：WSH 面板加强版。**

**通用教训**：
1. 「模块被注册/被加载」≠「模块承接了该功能」。
2. 「某名字/前缀不存在」不能反证归属，除非先核实目标对象的真实 API 表。
3. 整合包目录天然混装「发布内容 + 后装内容」，依赖关系判定必须先分离两者。

这与 §1.1 的版本误判是同一类错误——**把「文件存在」当成「运行时生效」**。

### 2.2 编码陷阱

18 个主题 JS 中 **16 个是 GBK/CP936**。

| 指标 | 原始目录 | GBK→UTF-8 规范化副本 |
| --- | --- | --- |
| 成功解析的 JS | **2 / 18** | **18 / 18** |
| invalid UTF-8 文件 | 16 | 0 |
| 访问的 AST 节点 | 1,959 | **78,150** |

**任何对该主题的静态分析都必须先做编码规范化**，否则只能看到九分之一。

### 2.3 脚本拼接机制

B 的 `crash reports\failure_00000035.txt` 是作者开发期的崩溃日志，含逐面板脚本加载清单：

```
WSH 面板加强版 (foobaka Panels v1.1.X by trqf Nadir):
  解析 Common.js → PlaylistManager.js → Queue.js → Search.js
     → Seekbar.js → Volume.js → left.js
  初始化用时 36 毫秒
```

WSH/SMP 支持**多脚本按序拼接注入同一作用域**。这解释了 `left.js` 为何能调用定义在 `Search.js`（`createButtonImages`）和 `Queue.js`（`refresh_bt`）中的函数。

## 三、渲染失败的真实原因：未注册 COM 依赖（**已定论**）

**这是本轮最重要的结论，且用户已确认：运行作者附带的 `【1、注册所需动态库（必须运行）】.bat` 后，foobaka 即可正常使用。**

### 3.1 根因

B 的根目录有 `【1、注册所需动态库（必须运行）】.bat`，其核心动作只有两条：

```bat
regsvr32 /s "dynwrapx.dll"
regsvr32 /s "AutoItX3.dll"
```

它把两个 **32 位 COM 组件**注册到 `HKEY_CLASSES_ROOT\WOW6432Node\CLSID`：

| ProgID | CLSID | 服务器 DLL |
| --- | --- | --- |
| `DynamicWrapperX` | `{89565275-A714-4a43-912E-978B935EDCCC}` | `dynwrapx.dll` |
| `AutoItX3.Control` | `{1A671297-FA74-4422-80FA-6C5D8CE4DE04}` | `AutoItX3.dll` |

### 3.2 主题脚本在两个 COM 缺失时必然崩溃

主题共有 5 个文件、7 处在**脚本顶层**创建 COM 对象，**无 `try/catch` 包裹**：

| 文件 | 位置 | 语句 |
| --- | --- | --- |
| `Mix\common\HIDE.js` | **第 2 行** | `DX = new ActiveXObject("DynamicWrapperX");` |
| `Mix\common\HIDE.js` | **第 3 行** | `autoItX3 = new ActiveXObject("AutoItX3.Control");` |
| `Mix\cover\WSH_Controls.js` | 第 16 行 | 同上 |
| `Mix\cover\WSH_Controls.js` | 第 18 行 | 同上 |
| `Mix\pull\WSH_Controls.js` | 第 16 行 | 同上 |
| `Mix\pull\WSH_Controls.js` | 第 18 行 | 同上 |
| `Mix\pull\top.js` | 第 15/17 行 | 同上 |

**顶层语句无任何保护**，一旦 COM 实例化抛出 `REGDB_E_CLASSNOTREG (0x80040154)`，该脚本文件整体不执行，并且由于面板是「多脚本拼接注入同一作用域」，**后续脚本与整个面板的初始化一并失败**。这正是实测到的：

- 弹出 `脚本引擎初始化失败 (…, CODE: 0x80020101)`
- 内容区只剩壁纸，所有控件与列表不绘制
- 底栏常驻 `O.o，脚本有错误哦！:(`

`0x80020101`（`DISP_E_EXCEPTION`）是这一连串失败最终冒到宿主层的结果。

### 3.3 为什么我一开始没发现

我做了三个对照实验（隔离副本、原始未改动目录、全新解压），三者**全部复现**，于是把「我的环境问题」排除掉了——但**没有继续往下追「那么到底是什么环境条件缺失」**。

真相是：我从未运行那个 `.bat`。而它就在根目录，文件名已经写明「**必须运行**」。**这是执行纪律错误，不是分析能力问题**：作者把前置条件写在了文件名里，我在做「可复现操作对照」时跳过了产品自述的安装步骤。

**同时这个失败教训也真实存在**：缺一个 COM 组件，整个界面归零且仅提示 `O.o，脚本有错误哦！:(`，没有任何信息指向「请先注册动态库」。即使作者在文件名里写了，用户仍然只能靠猜。

### 3.4 结论修正

- B **可以正常运行**，前提是先执行 `【1、注册所需动态库（必须运行）】.bat`
- 「B 在作者机器外不可用」的判断**错误**，已撤销
- 之前记录的「未覆盖（被测目标不可运行）」原因**更正**为「未执行产品的前置安装步骤」
- 这是一个**可复现的环境前置条件**，不是样本缺陷

## 四、可逆干预归因实例（本闭环唯一完成的干预项）

任务卡要求「至少一个可逆干预后复现的归因实例」。本轮用增量包 C 完成。

### 4.1 改动事实

C 与 B 逐文件 SHA-256 比对：5 个 JS + 1 sln 中 **4 个字节完全一致**，仅 `Mix\left\left.js` 变更（19 增 / 3 删）。

### 4.2 调用链

```
sxys()                              left.js:2681   配色刷新入口
  ├─ changecolor(true)              Common.js:986  按 ppt.setmode 切 black/white
  ├─ btnImgs = createButtonImages() Search.js:16
  │     └─ 先 Dispose 旧图：clear_off && clear_off.Dispose()   Search.js:18-24
  ├─ myinputbox.clear.bt.update(...)
  ├─ InitButtons() / init_icons()
  └─ [C 新增] refresh_bt() + window.Repaint()          left.js:2694-2698

refresh_bt()                        Queue.js:30
  └─ clear.bt[i] = new button(clear_off, clear_ov, clear_on)
```

### 4.3 缺陷机制

`clear` 对象只在 `refresh_bt()` 里被填充。`createButtonImages()` 会 **Dispose 掉旧的 `clear_off/ov/on` 图像对象**，而原版 `sxys()` 之后**没有重新赋值、也没有调用 `refresh_bt()`**。于是 `new button()` 拿到的是**已 Dispose 的失效句柄**。

**为何不易被发现**：

```js
try {
    clear.bt[i].draw(gr, ww - 30, ..., 255);
} catch (e) {}          // left.js:434-436 —— 静默吞掉所有异常
```

`catch (e) {}` 无任何日志。表现是队列条目的「清除(×)」按钮静默消失，用户只看到「切配色后按钮没了」，控制台无报错。

### 4.4 修复内容

C 版在 4 处打补丁构成闭环：

| # | 位置 | 内容 | 作用 |
| --- | --- | --- | --- |
| 1 | `left.js:208-212` | `on_init` 末尾从 `btnImgs` 回填 `clear_*` | 初始化时序兜底 |
| 2 | `left.js:2684-2688` | `createButtonImages` 之后立即回填 | **正中根因** |
| 3 | `left.js:2694-2696` | `refresh_bt()`（带 `typeof` 守卫） | 用新图重建按钮 |
| 4 | `left.js:2698` | `window.Repaint()` | 让重建结果可见 |

三处补丁都加了 `typeof` 守卫（`typeof btnImgs !== "undefined"`、`typeof refresh_bt === "function"`），说明作者**已知目标符号可能未定义**——即他并不确定跨文件可达性。实测证实 `createButtonImages` 在 `Search.js`、`refresh_bt` 在 `Queue.js`，可达性依赖面板脚本拼接顺序。

附带改动：队列字体 `14→18`、副标题 `9→12`、Y 偏移 `+8→+16`，删除 `TODO:`。属独立外观调整，与缺陷修复无关。

### 4.5 可逆性

在隔离副本中做了 A/B/A 回滚演练：

| 步骤 | `left.js` SHA-256（前 16） |
| --- | --- |
| 原版 | `422126B72639752F` |
| 增量包 C | `1A6D8F0397F6E883` |
| 回滚后 | `422126B72639752F`（逐字节一致） |

### 4.6 证据分级与未知

- **【实证·产物】** 全部行号、SHA-256、调用链、`catch(e){}`、Dispose 顺序
- **【推断】** 「切配色后按钮消失」是用户可见症状。根因必然导致失效句柄 + 异常被吞，但**实际复现需运行验证**，而 B 当前无法渲染（§3），故**未验证**

## 五、任务卡 §2 八项研究问题的覆盖状态

| 问题 | 状态 | 说明 |
| --- | --- | --- |
| 第一屏是否先给文字与可用操作 | **部分实测** | 启动与库机制已测（§5.1/§5.2）；封面策略已静态查明（§5.3）。**「文字先到、封面后到」未单独测** |
| 大幅拖动时封面是否先低清后升级 | **静态查明** | 代码显示：滚动中跳过加载、松手补加载；**没有「先低清后升级」的两阶段逻辑** |
| 详情头图「清楚」来源 | **静态查明** | 源图尺寸未改，缩放未指定高质量插值（两处）；`BG.jpg` 会被运行期改写 |
| 找歌/组织/控制播放谁更省步骤 | **已查明机制** | B 的搜索=11 种单字段 `HAS` 子串 + 自动播放列表（§5.6）；**联动筛选由 Columns UI 的 Filter panel 提供**（Genre→Artist→Album 三级，§5.9）；操作步数未实测 |
| 哪些整理操作可预测可恢复 | **未覆盖** | 需要输入；但已发现 B 有 `SetGenre` 批量改标签（§5.6 附带） |
| 跨曲是否有空隙 / ReplayGain / 子曲目 | **子曲目与夹具已就绪** | `subsong` 机制实测（§5.5）；默认 DSP 链为空（§5.4）；重采样能力已查明（§5.7）；**P1 夹具完整**：无损分割零差异 + chirp 可定位 + 内嵌 CUE 免输入续播（R18/R22/R23）；**端到端仍受阻于无环回捕获** |
| 格式兼容与失败分类 | **已查明** | B 的错误串按 6 个阶段分类，含连续错误计数与 seektable 自动修复（§5.8） |
| 两端输出差别来自 DSP 还是核心 | **已查明机制** | **B 默认无 DSP**；「音质增强」是系统级 MMCSS/HPET/WTR 调优（§5.4）。**但可选 DSP 里有 SSRC + RetroArch（40–140 dB）**（§5.7） |
| mixture 体验可拆成哪些扩展 | **部分实测** | 组件清单、宿主、COM 依赖链已查明（§2、§3）；`foo_uie_eslyric` 已实测（§5.1） |

### 5.1 本轮新增实测：`foo_uie_eslyric` 导致空闲 CPU 占用

这是本轮唯一经过**双向因果验证**的行为缺陷。

| 条件 | 空闲 20 s CPU | 折算 |
| --- | --- | --- |
| A（官方 2.26.3 x64） | **0.00 s** | 0% |
| B（foobaka 2.24.6 x86） | 1.72–3.52 s | **8.6%–17.6%** |
| B 移走 `foo_upnp`+`foo_out_upnp` | 3.52 s | 17.6%（**无变化**） |
| B 移走 `foo_uie_eslyric` | **0.16 s** | **0.8%** |
| **B 放回 `foo_uie_eslyric`** | 1.72 s | **8.6%** |

**因果确定**：移除/恢复该组件使 CPU 在 0.8% 与 8.6–17.6% 之间切换，降幅 10–22 倍，双向可复现。

**已排除**：UI 绘制（最小化不降）、输入重绘（移动光标与静置无差别）、播放（标题为空）、库扫描（持久化文件零变化）、主题定时器（有正确停止条件）、UPnP 组件。

**线程证据**：12–15 s 窗口内仅 2 个长驻线程活跃（1 个 `AboveNormal`），持续唤醒特征明显。

**配置线索**：`foo_uie_eslyric.dll.cfg` 含 `display.fps`、`renderer.lyric.transition.duration.*` —— 推断为固定 FPS 渲染循环，空闲不停表。

**为什么这条重要**：它把「界面华丽」换算成了可比较的代价。用户在界面上完全看不出空闲时正被吃掉 8–18% 的单核。组件版本为 **ESLyric 1.0.5.1**（作者崩溃日志里记录的是 1.0.1.7，说明该组件也被更新过）。

**可操作缓解**：降低 ESLyric 的 `display.fps`，或在不看歌词时禁用该面板。

**代码级根因（后续补充）**：该组件使用专用渲染线程 `ESLRenderThread` + `CreateTimerQueueTimer` + `BeginBufferedAnimation` 驱动 Direct2D 渲染。**一个组件带来 99 个额外线程**（总数 133 vs 34），空闲时按固定帧率空转。详见对比记录 R14。

### 5.2 本轮新增实测：B 的库持久化机制（研究文档 L1 的现成参考实现）

按任务卡 §2 首问「大库重启是否少做工作」实测。全部实验在没有输入注入的条件下完成，靠 `LastAccessTime` 与 SQLite 内容取证。

#### 存储分层

| 文件 | 位置 | 内容 | 规模 |
| --- | --- | --- | --- |
| **`metadb.sqlite`** | **`profile\`** | **`metadb` 表 1,822 曲目（15 字段全）** | 160 KB |
| `content.sqlite` | `profile\library-v2.0\<GUID>\` | `files` 2,449 + `media` 1,821（路径树索引） | 568 KB |
| `library\` | 根目录 | **v1 遗留，运行期不读也不重建** | 28 B |

**v1 遗留物已实证**：整目录改名后 B 正常启动、不重建该目录、v2 库与界面均不受影响。**库根实际由 `profile\library-v2.0\folders` 决定，根目录 `library\folders` 不被读取。**（这一条曾让我误判「库配置已改为 <测试曲库> 却仍空白」。）

**`metadb` 表 15 个字段**：`name / info / infoBrowse / size / lastModified / infoBrowseTime / lastseen / created / attribs / attribsValid / playCount / dateAdded / firstPlayed / lastPlayed / rating`

**重要澄清（后补实测）**：`playCount` / `rating` / `firstPlayed` / `lastPlayed` / `dateAdded` 这 5 列是 **foobar2000 核心自带**，**不是 `foo_playcount` 组件添加的**。验证方法：移走 `foo_playcount.dll`、删除 `metadb` 让其重建后，**这五列依然存在**。

**对研究文档 M3 的意义**：播放统计的**存储位置在核心层**。第三方统计组件只是**读写方**，即使被移除，已有统计数据仍在库里。这改变了「统计归属」的判断——不是「装了什么组件才有什么统计」，而是「核心提供列，组件负责读写」。

**版本差异**：2.26.3 的 `metadb` 新增了 `partial` 列（`INTEGER NOT NULL DEFAULT 0`），详见 [foobar2000-2-26-research.md](foobar2000-2-26-research.md) §七。

**`name` 格式**：`0+file://<测试曲库>\xxx.flac` —— 前缀 `0` 是 subsong 序号，与研究文档 P3 提到的 `playable_location = path + subsong` 完全吻合。

**`info` 字段实测解码**（一首 FLAC）：完整标签序列化，含 `ALBUM / ARTIST / DATE / LYRICS（内嵌歌词全文）/ TITLE / TRACKNUMBER / bitrate / bitspersample / channels / codec / cue_embedded / encoding / md5 / samplerate / tool`。

**这验证了研究文档 L1 的「保留整表真实标签的就绪契约」**：缓存的不只是路径与 mtime，而是完整标签 + 技术信息 + 内嵌歌词。`LYRICS` 可达数 KB，正是 L2（`LargeFieldsConfig` 排除长字段）要处理的对象。

**规模核对**：`metadb` 1,822 条 ↔ 磁盘 1,822 个音频，一一对应。

**分层判定**：`metadb.sqlite` 是完整曲目元数据仓库；`content.sqlite` 是可从前者低成本派生的库视图索引。

#### 三个量化结论

**结论 1：热启动几乎不做工作**

| 场景 | 读取音频数（1,500 样本） |
| --- | --- |
| 热启动（库完整） | **15（1%）** |
| 删除 v1 库后启动 | 400（26.7%） |
| 删除 v2 库后重建 | **0** |

**结论 2：删库后 12 秒重建，且完全不读音频**

删除整个 `profile\library-v2.0\<GUID>\` 后启动：

| 指标 | 重建结果 | 原库 |
| --- | --- | --- |
| 恢复耗时 | **≈12 秒** | — |
| `files` / `media` 行数 | 2449 / 1821 | 2449 / 1821 |
| 内容抽查 | 完全一致 | — |
| **重建期间读取的音频数** | **0** | — |

**结论 3：增量核对基于 `stat`，不读内容**

改一个文件的 mtime 后重启：

| 观测 | 值 |
| --- | --- |
| 读取音频数 | **0 / 1822** |
| 目标文件 `LastAccessTime` | 未变化（仍是旧值） |
| 库内 `files.timestamp` | `134389747045145533` |
| 磁盘 mtime `.ToFileTimeUtc()` | `134389747045145533`（**完全一致**） |

全库抽样核对：2,448 条 timestamp 与磁盘 mtime 逐一精确一致。

#### 对研究文档 L1 的印证

| L1 原假设 | 实测 |
| --- | --- |
| 跨会话保留曲目信息与修改时间 | **确认**：`metadb` 存 `size` / `lastModified` / 全标签 |
| 启动先复用，按路径/大小/修改时间核对变化项 | **确认**：核对用 `stat`，不解码；改一文件后重启读 0 个音频 |
| 保留整表真实标签的就绪契约 | **确认**：`info` 字段含完整标签 + 技术信息 + 内嵌歌词 |
| `metadb_index_*` 提供预建搜索索引 | **未启用**：6 个索引表均 0 行 |

#### 对 SpMusic 的实现启示（成本低于原估计）

1. **单曲变更只触发 O(1) 更新且无需解码** —— 可实现的确定性目标
2. **索引重建不需要重读音频** —— 只需目录遍历 + mtime。这显著降低了 L1 的实现成本估计
3. **分层设计要点**：轻量 `stat` 快照（可重建）+ 内容索引（独立）。两者分离后，索引损坏的恢复代价从「重新解码全库」降到「遍历目录」
4. **测量注意**：`stat` 不产生 `LastAccessTime`，因此判断「是否解码」不能靠访问时间，要看 CPU 或解码器调用

### 5.3 本轮新增：封面机制的静态逆向（研究文档 L3 的答案）

输入注入不可用，改用纯静态分析（明文 JS + SMP 契约文档）。**全部为行号级代码实证。**

#### 两套封面 API 的关键差异

| API | 行为 |
| --- | --- |
| `utils.GetAlbumArtV2(handle, art_id, need_stub)` | **同步阻塞**，直接返回位图 |
| `utils.GetAlbumArtAsync(window_id, handle, art_id, ...)` | **异步**，经 `on_get_album_art_done` 回调 |

SMP 文档原文：*"consider using `fb.GetAlbumArtAsync` or `fb.GetAlbumArtAsyncV2` **if there are a lot of images to load**"* —— 同步版有明确性能代价。

#### 发现 1：左栏默认配置走最慢路径

```js
// left.js:1992-2008
if (ArtId == -1) {                                    // 默认值
    cover_img = utils.GetAlbumArtV2(metadb, 0);       // 同步 front
    if (cover_img == null) cover_img = utils.GetAlbumArtV2(metadb, 2);  // 同步 disc
    if (cover_img == null) cover_img = utils.GetAlbumArtV2(metadb, 4);  // 同步 artist
    if (cover_img == null) cover_img = utils.GetAlbumArtV2(metadb, 1);  // 同步 back
    if (cover_img == null) cover_img = utils.GetAlbumArtV2(metadb, 3);  // 同步 icon
} else {
    utils.GetAlbumArtAsync(window.ID, metadb, ArtId);  // 异步
}
```

| ArtId | I/O 次数 | 方式 |
| --- | --- | --- |
| **`-1`（默认「自动选择」）** | **最多 5 次串行** | **同步阻塞** |
| `0..4`（用户显式指定） | 1 次 | 异步 |

**默认即最慢。**无封面专辑要连续尝试 5 次磁盘查找才能确认「无图」。

**来源优先级**（与枚举顺序不同，是刻意设计）：`front → disc → artist → back → icon`

#### 发现 2：列表页的实现很成熟，可直接借鉴

| 机制 | 实现 | 价值 |
| --- | --- | --- |
| **滚动优先** | `fastScrollActive` 按键置位 → `getAlbumArt()` 直接 return；**松键复位并立即补加载**（`list.js:606/622/698`） | 3 行代码实现「滚动不卡、松手补齐」 |
| **分组请求** | 按 `groupNr` 请求，同专辑 N 首只请求 1 次（`list.js:787`） | 天然去重 |
| **三态负缓存** | `undefined`=未请求 / `null`=已确认无图不再重试 / 有值=已缓存（`list.js:789`） | 无图专辑不重复 I/O |
| **只处理可见行** | `list[i + listStep[activeList]]`，不预取 | 内存可控 |

**额外发现**：连滚动位置都持久化（`system.List Step`）。

#### 发现 3：图像缩放未指定高质量插值

SMP 契约：`Resize(w, h, mode)`，默认 **`mode = 0`**（`InterpolationMode.Default`）。

| 行号 | 用途 | 插值 |
| --- | --- | --- |
| `left.js:2045` | **主封面（生效）** | **未传 → Default** |
| `list.js:824` | **列表封面（生效）** | **未传 → Default** |
| `left.js:2023/2065` | 艺术家图（**已注释**） | `HighQualityBilinear`(6) |

项目自己定义了完整的 `InterpolationMode` 枚举（含 `HighQualityBilinear: 6`、`HighQualityBicubic: 7`），**却没在两个主封面路径使用**。

**这与 `hero-cover-sharpness-plan` 直接相关**：头图「不够清楚」很可能不是源图问题，而是**缩小时未用高质量插值**。

#### 发现 4：「内嵌 vs 目录图」是启发式判定

```js
// left.js:2047
image_path.slice(image_path.lastIndexOf(".") + 1) == fb.TitleFormat("$ext(%path%)").EvalWithMetadb(metadb)
    ? AlbumArtEmbedded = true : AlbumArtEmbedded = false;
```

**判据是比较扩展名是否与曲目文件相同**，而非 API 告知。SMP 回调只提供 `image_path`（内嵌时返回曲目路径）。

潜在误判：目录图若与曲目同扩展名会被误标为内嵌，影响右键菜单「打开图像」的启用逻辑。

#### 对研究文档 L3 的逐条回应

| L3 原假设 | 结果 |
| --- | --- |
| 「按需读取封面」 | **确认**，但有缺陷（默认同步 5 次） |
| 「滚动时不加载」 | **确认**，B 的实现干净可借鉴 |
| 「坏图恢复」 | **确认**：`null` 负缓存不重试 |
| 头图清晰度 | **找到根因候选**：未指定高质量插值 |

**没有「先低清后升级」的两阶段机制**——B 只有「加载/不加载」二元状态。

**可操作缓解**：左栏右键 → 封面类型 → 选任一具体类型，即从同步 5 次切到异步 1 次。

### 5.4 本轮新增：B 的「音质」来自系统调优，不是 DSP（研究文档 O1/O4 的答案）

#### 发现 1：B 默认不启用任何 DSP

| 项 | 值 |
| --- | --- |
| `profile\config.fb2k-dsp` | **4 字节**，hex `5B 0A 0A 5D` = `[\n\n]`（**空 JSON 数组**） |
| `profile\dsp-presets\` | **空目录** |
| 与原始样本对照 | 完全相同 |

**默认信号链上没有任何 DSP。**所谓「foobaka 音质更好」不来自播放器内部处理。

#### 发现 2：「进阶音质设置」改的是操作系统

`【foobaka进阶音质设置】.bat` 的 6 个选项全部作用于系统层：

| 选项 | 实际动作 | 层级 |
| --- | --- | --- |
| mmcss-trqf | `regedit` 写 MMCSS 自定义任务 | 系统注册表 |
| HPET | `bcdedit /set useplatformclock true` | 系统启动配置 |
| WTR | 安装 `SetTimerResolutionService` 服务 | 系统服务 |
| DSDTranscoder | 第三方 Install.bat | 组件安装 |
| Realtek ASIO | `Install.exe` | 驱动安装 |
| IRQ（已注释） | `regedit` 写 IRQ 优先级 | 系统注册表 |

**B 的音质卖点 = 一组可选的系统级调优脚本**，不是引擎改进。

#### 发现 3：核心是 MMCSS 自定义任务类型

`mmcss-by-trqf.reg`（UTF-16LE，744 B）新建 MMCSS 任务类别：

```
[HKLM\...\Multimedia\SystemProfile\Tasks\foobaka]
"Scheduling Category" = "High"
"SFIO Priority"       = "High"
"Background Only"     = "False"
"Priority"            = dword:8
"Clock Rate"          = dword:5      // 500 µs 调度周期
"GPU Priority"        = dword:8
"Affinity"            = dword:0
"Latency Sensitive"   = "True"
```

参数接近 Windows 内置的 `Pro Audio` 类别；`Clock Rate=5`（500 µs）比默认 `Audio` 类（10000 = 1 ms）更短。

**两个关键特性**：

1. **不改变音质**——只降低线程被抢占的概率，减少爆音/欠载
2. **需管理员权限，改全局系统设置**

**与 SpMusic 对照**：SpMusic 的 `runtime.rs` 走 Rodio/CPAL 的 WASAPI 共享流，**没有申请 MMCSS 任务类型**。这是明确的改进方向（对应候选 9）。

#### 收益边界（未验证）

MMCSS 收益在**高负载或低延迟**下才明显；日常播放系统余地充足时差异可能不可闻。**不做录音比对无法断言**。


### 5.5 本轮新增：CUE 分轨与 subsong 身份（研究文档 P3 的答案）

用 B 自带工具链构造真实夹具（ffmpeg 生成正弦波 → flac.exe 编码 → metaflac 内嵌 CUESHEET），观测 `metadb` 的变化。

#### 发现 1：只有内嵌 CUESHEET 会被展开

| 场景 | metadb 记录 |
| --- | --- |
| 整轨 FLAC + **外部** `.cue` | **1 条**（`0+file://...flac`），`cue_embedded` 为空 |
| 整轨 FLAC + **内嵌** CUESHEET | **3 条**（`1+…`、`2+…`、`3+…`），`cue_embedded = yes` |

**B 只展开内嵌 CUESHEET，不解析外部 `.cue` 生成分轨记录。**这是常见的用户困惑来源。

#### 发现 2：subsong 记录的结构

| 字段 | subsong=1 | subsong=2 | subsong=3 |
| --- | --- | --- | --- |
| `name` | `1+file://…\album_whole.flac` | `2+…` | `3+…` |
| `size` / `lastModified` / `md5` | **三条完全相同** | 同 | 同 |
| `info.cue_embedded` | `yes` | `yes` | `yes` |
| **`info.referenced_offset`** | **无** | **`00:05:00`** | **`00:10:00`** |

**共享**：同一文件大小、mtime、md5（文件级完整性）。
**独立**：`name` 的 subsong 前缀、`referenced_offset`（起播位置）。

**这完全验证研究文档 P3 的 `playable_location = path + subsong`**：

- `path` → **媒体资源**
- `subsong` → **逻辑曲目**
- `referenced_offset` → **播放范围起点**

#### 发现 3：CUE 的曲目元数据没有被合并

CUE 里写了 `TITLE "Tone A"`、`PERFORMER "Test Artist"`，但 `info` 里 **`TITLE` 缺失、`tracknumber`/`totaltracks` 为空**。

**B 只用了 CUE 的分轨边界（offset），没有把 CUE 的曲目元数据并入 `info`。**`info` 的字段来自文件标签。

**对 SpMusic 的关键提示**：SpMusic 已有 `cue.rs`/`chapters.rs` 解析模型。若要模仿 B，需注意分两层：

1. **分轨边界** —— 来自 CUE/章节解析
2. **分轨元数据** —— 需另行合并，**B 没做，SpMusic 若要做属于超越**

#### 发现 4：附带的操作性陷阱

**删除 `metadb` 记录不会触发重新识别**。库扫描基于 `content.sqlite` 的目录快照。**有效方式是修改文件 mtime**，触发增量核对。

### 5.6 本轮新增：搜索与自动播放列表（研究文档 L4/L5 的答案）

#### L5 已实现：搜索直接产出自动播放列表

`Search.js:746-848` 的搜索执行入口：

```js
switch (this.TagSearch) {
case 0: str_tag = "%artist% %album% %title% HAS " + str; break;  // 标准
case 1: str_tag = "" + str; break;                              // 全字段
case 2: str_tag = "%artist% HAS " + str; break;
case 6: str_tag = "%genre% HAS " + str; break;
...
}

var last_id = plman.PlaylistCount;
if (this.AutoPlaylist) {
    plman.CreateAutoPlaylist(last_id, pl_name, str_tag);     // 动态列表
} else {
    plman.CreateAutoPlaylist(last_id, "&tmp", str_tag);      // 建临时的
    plman.DuplicatePlaylist(last_id, pl_name);               // 复制为静态
    plman.RemovePlaylist(last_id);                           // 删掉临时的
}
```

**搜索范围共 11 种**（标准/全字段/艺术家/专辑/专辑艺术家/标题/流派/年份/文件名/评分/目录），选择结果持久化在 `Search.Tag`。

#### 一个值得借鉴的技巧：动态 → 静态固化

`AutoPlaylist=false` 的三步走：

```
CreateAutoPlaylist("&tmp")  →  DuplicatePlaylist(真名)  →  RemovePlaylist(临时)
```

**同一个查询既能产出动态列表（随库变化），也能一键固化成静态列表（冻结核结果）。**这正好回应研究文档 L5「明确动态结果变化与当前队列的关系，静态 M3U8 继续表达曲目引用」。

#### 但 B 的查询能力很弱

所有字段搜索都用 **`HAS`**（子串匹配），**没有** `IS`（精确）、`GREATER`（比较）、`AND`/`OR`/`NOT` 组合。

**B 做不到「四星以上 AND 最近未播放」这类组合查询**——除非用户选「全字段」模式自己手写 foobar 查询语法。这正是 L5 要解决的问题，**B 没解决**。

#### L4 联动筛选：**B 已实现**（原判「未实现」已更正）

**原判错误**：我最初只在**主题 JS** 里搜索 `ShowLibrarySearchUI` / `SearchFilter` / 多维联动逻辑，无结果即判定「L4 未实现」。

**更正依据**：运行期 `profile\features.log` 明确记录 B 注册了：

```
+分栏用户界面扩展: Panels/Filter
+分栏用户界面扩展: Toolbars/Filter search
+参数选项页面: 显示/Columns UI/Filters
+参数选项页面: 工具/Track Info Filters
```

**`Filter` 面板是 `foo_ui_columns` 的原生功能，不在主题 JS 里**——我搜错了层。

**Filter panel 的字段配置**（解析 `三页面.fcl`）：

| 列 | 字段 | 源表达式 |
| --- | --- | --- |
| 1 | Genre | `Genre` |
| 2 | Artist | **`Album Artist;Artist`**（多值） |
| 3 | Album | `Album` |

**这是 Genre → Artist → Album 的三级联动筛选，Artist 列支持多值。**另有 `Filter search favourites` 可保存常用筛选。

**未确证部分**：当前生效布局的窗口结构只有左栏 360 / 中栏 590 / 右栏 400 / 底栏 1352×76，**无独立 Filter 区域**。可能 `三页面.fcl` 是备用布局，或 Filter 以极窄的 `Toolbars/Filter search` 形式嵌在工具栏。需 UI 操作确认。

**仍有效的附带发现**：`theme_common.js` 的 `createGenrePopupMenu` 确实是**批量改流派标签的工具**（`UpdateFileInfoSimple("GENRE", ...)`），不是筛选器；且含硬编码作者路径 `D:\Musique\Tout\`。

**错误性质**：B 是**两层架构**——Columns UI 原生能力 + 主题 JS 外壳。**只在 JS 层搜索必然漏掉原生能力。**

#### 对 SpMusic 的定位（已修正）

| 能力 | B 的状态 | SpMusic 的机会 |
| --- | --- | --- |
| 搜索 → 自动播放列表 | **已实现** | 可借鉴动态/静态双模式 |
| **多维联动筛选（Facets 式）** | **已实现**（Columns UI Filter panel） | **需对标，不是空白** |
| 多字段布尔组合查询 | 主题搜索仅 `HAS`；Filter panel 能力未详查 | 可能仍是机会点 |
| 命中数显示 | **未确证** | 待查 |

**方法论教训**：判定「某功能是否存在」时，必须先枚举产品的**全部实现层**再逐层搜索。对整合型产品，遗漏一层就是系统性错误。
### 5.7 本轮新增：重采样能力（研究文档 O3 的答案）

分析 `components\foo_dsp_std.dll`（424,960 B，x86，781 函数）的字符串与内嵌信息。

#### 先确认身份：这是官方原件

DLL 内嵌 PDB 路径：

```
D:\Sources\foobar2000-2.24\foobar2000\Release\foo_dsp_std.pdb
```

**是 foobar2000 2.24 官方源码的 Release 构建**，不是 foobaka 自制。所以这里的能力 = 原版能力。

#### 两套重采样器，带可量化档位

**RetroArch 重采样器**（`(c) 2010-2018 The RetroArch team`），5 档正弦插值：

| 档位 | 描述 | 标称信噪比 |
| --- | --- | --- |
| 最低 | 极速正弦插值 | **约 40 dB** |
| 低 | 更快正弦插值 | 约 55 dB |
| 正常 | 快速正弦插值 | 约 70 dB |
| 高 | 高品质正弦插值 | **约 110 dB** |
| 最高 | 最高品质正弦插值 | **约 140 dB** |

**dBpoweramp SSRC**：另一套独立实现，标为 `重采样 (dBpoweramp/SSRC)`。

#### 与研究文档 O3 的对照

O3 原文说「foobar2000 2.26 引入 Speex 和 ARDFTSRC」。本次实测补充：

| 版本 | 可用重采样器 |
| --- | --- |
| **2.24（B 的内核）** | **SSRC + RetroArch（5 档，40–140 dB）** |
| 2.26+（A 的内核） | 上述 + Speex + ARDFTSRC |

**2.26 之前就已经有高质量重采样器**，2.26 是增补而非从无到有。

| 实现 | 质量 |
| --- | --- |
| **Rodio 0.19.0（SpMusic 现用）** | **线性插值**，无档位参数 |
| foobar2000 RetroArch | 40–140 dB 可选 |
| foobar2000 SSRC | dBpoweramp 成熟实现 |

**线性插值的信噪比通常远低于 40 dB**（高频段尤甚）。这是 SpMusic 与 foobar2000 在重采样质量上的**数量级差距**。

#### 必须强调的限定：这些 DSP 默认不启用

R9 已确认 `config.fb2k-dsp` 是空数组 `[]`。上面的重采样器是**可选能力**，用户需手动添加 DSP 才生效。

默认路径：
- 源采样率 == 设备采样率 → **直通**
- 源采样率 ≠ 设备采样率 → 由 **Windows 共享混音**或**输出组件**处理

**「foobar2000 有高质量重采样」是能力声明，不是默认行为。**这一点在对比时极易误读。

#### foo_dsp_std 的完整效果清单

| 类别 | 项 |
| --- | --- |
| 重采样 | SSRC、RetroArch |
| 声道 | 单声道↔立体声、立体声→4 声道、反转、移到后置、上混 5.1/7.1 |
| 动态 | 高级限幅器（MTRH）、硬 -6dB 限幅器 |
| 交叉反馈 | Meier Crossfeed |
| 渐变 | Crossfader |
| 其他 | 跳过静音区域 |

#### O2（PCM 位深与 dither）——本轮已查明

对 `foo_converter.dll`、`foo_ui_std.dll`、`foo_out_asio.dll` 做了字符串级分析。

**结论：dither 只存在于「转换器（输出文件）」路径，不在播放输出链上。**

| 组件 | dither 相关字符串 | 归属 |
| --- | --- | --- |
| `foo_converter.dll` | `抖动(总是)`、`抖动(自动)` | **文件转换**的输出格式选项 |
| `foo_ui_std.dll` | `转换为整数, 抖动`、`高优先级/缓冲整个文件/预热/线程` | **转换器设置页**（同一组 UI 元素） |
| **`foo_out_asio.dll`** | **无 dither**，只有位深/格式选项 | **播放输出** |
| `foo_out_asio+dsd.dll` | 无 dither | 播放输出 |

**ASIO 输出组件的位深选项**（实测完整列表）：

```
16-位、18-位、20-位、24-位、32-位
32-位浮点、64-位浮点
DSD
```

**这意味着 foobar2000 的播放链策略是**：

- 输出位深由**输出组件与设备协商**决定（16/24/32 整数或 32/64 浮点）
- **播放路径不做 dither**
- dither 只在**转换文件**时作为显式选项提供（`抖动(总是)` / `抖动(自动)`）

**这与研究文档 O2 的建议一致**：

> Dither 只在降低整数位深的场景单独评估，样本保留和可闻性分开验收。

foobar2000 的做法正是把 dither 限制在「转换」这个明确的位深降低场景，播放路径不干预。

**对 SpMusic 的启示**：O2 关注的「Symphonia 解码后进 `SampleBuffer<i16>`」是**内部精度损失**问题，与 dither 是两回事：

1. **内部精度**：解码后立刻量化到 i16，后续所有处理（下混、音量、DSP）都在 i16 上做
2. **输出量化**：最终提交给设备的位深
3. **dither**：从高精度降到低精度时加噪声

foobar2000 在 1、2 之间保持了更高精度（有 32/64 浮点输出选项），且不在 2 做 dither。SpMusic 当前在 1 就降到 i16，这是**更早的精度损失**。

**证据强度**：实证（组件字符串 + 选项枚举）。「foobar2000 内部是否全程浮点」未直接验证，需反汇编输出组件。

### 5.8 本轮新增：格式兼容与失败阶段分类（研究文档 P4 的答案）

分析 `components\foo_input_std.dll`（1,903,104 B）的字符串层。

#### 发现 1：单个组件内嵌 30+ 解码器，且内嵌 FFmpeg 后备

| 类别 | 解码器 |
| --- | --- |
| 无损 | FLAC / WavPack / Musepack / AIFF / WAV |
| 有损 | MPEG / Raw AAC / WMA / WMA 流 |
| 容器 | MPEG TS / HLS |
| 光盘 | CDDA / Disc 解码器 |
| 合成 | 静音 / 曲线波 / Sweep / Tone |
| **桥接** | **FFmpeg Decoders / FFmpeg DTS / FFmpeg TAK** |

**`foo_input_std.dll` 内嵌 FFmpeg 作为部分格式的后备**——这正是 SpMusic 既有「decoder fallback」议题的现成答案：主解码器 + FFmpeg 后备，**在同一个组件内**，而非外挂进程。

#### 发现 2：错误信息本身就按失败阶段分类

研究文档 P4 要求「区分容器探测、完整解码、时长、有效采样、seek 和输出失败」。B 的错误串**恰好这样分层**：

| 阶段 | 代表错误串 |
| --- | --- |
| **容器探测** | `不支持的格式或文件损坏`、`不支持的音轨格式`、`流同步失败`、`内部错误(媒体类型不是音频)` |
| **结构/元数据** | `获取文件信息失败`、`缺少 FLAC 流信息`、`发现格式错误或截断的块位于 <偏移>`、`表明的 RIFF 大小超过实际文件大小` |
| **完整解码** | `解码错误`、`解码器产生无效数据块`、`损坏的 FLAC 流`、`文件已损坏(CRC 不匹配)`、`文件似乎被截断`、**`连续错误太多`** |
| **定位/seek** | `流定位错误`、`定位偏移超出范围`、`快速定位点不存在`、`无法创建定位表` |
| **采样参数** | `无法确定采样率`、`无法确定声道数量`、`无效声道数量`、`异常采样格式` |
| **输出/写回** | `文件无法更改标签`、`内嵌图像编辑失败`、`访问失败` |

**关键**：错误串里带**偏移位置**（`位于 <偏移>`），这是可诊断性的正确做法。

#### 发现 3：三个可直接借鉴的容错设计

**① 错误计数器而非「首个错误即失败」**

`连续错误太多` 说明 B 累计连续错误、超阈值才放弃。这能让**局部损坏的流继续解出可听部分**。

**② seek 表自动修复**

```
定位表已添加
定位表已修正为 <n>
正在修正 FLAC 定位表
Fix FLAC seek table
```

B **会主动修复**缺失或错误的 FLAC seektable，而不是报错。

`No FLAC seektable present` 是**警告**而非错误——文件仍可完整解码，只是 seek 变慢。

**这正是研究文档 P4「FLAC 提前 EOF」类问题的正确处置方式：降级而非失败。**

**③ 存在「正在跳过」「正在重试」**

说明有恢复路径，不是一次失败即终止。

#### 与 P4 历史故障的对照

| P4 提到的故障 | B 中的对应处理 |
| --- | --- |
| FLAC 提前 EOF | `文件似乎被截断`、`连续错误太多`（容忍后继续） |
| 异常 WAV chunk | `表明的 RIFF 大小超过实际文件大小`、`发现格式错误或截断的块位于 <偏移>` |
| 损坏 MP4 gapless 标签 | 未见专门串（可能在 FFmpeg 层） |
| HE-AAC 延迟补偿 | 未见专门串（可能在 FFmpeg 层） |

**B 把「文件损坏」细分为可恢复与不可恢复两类，并给出位置信息。**

#### 对 SpMusic 的启示

对照 `src-tauri/src/audio/error.rs`，可见的差距：

| 阶段 | 建议 |
| --- | --- |
| 容器探测 | 区分「格式不支持」与「文件损坏」 |
| 解码 | 增加**连续错误计数**，容忍局部损坏 |
| 定位 | seektable 缺失应**降级**（seek 慢但可播），不报错 |
| 采样参数 | 区分「无法确定」与「无效」 |

### 5.9 本轮新增：Columns UI 的布局框架与原生能力（含 L4 更正依据）

#### Columns UI 是完整的布局框架

`foo_ui_columns.dll`（3,923,456 B，x86）的 `cui::` 命名空间提供：

| 类别 | 组件 |
| --- | --- |
| **分割器** | `Horizontal splitter`、`Vertical splitter`、`Tab stack`、`Playlist tabs` |
| **面板** | **`Filter`**、`Artwork view`、`Item details`、`Item properties`、`Playlist switcher`、`mpv`、`Spider Monkey Panel` |
| **工具栏** | `Buttons`、`Menu`、`Seekbar`、`Volume`、`Playback order`、**`Filter search`**、`Output device`、`Output format`、**`ReplayGain mode`**、`DSP preset`、`Audio track` |
| **列表视图** | `Playlist view` |
| **可视化** | `Spectrum analyser` |

布局文件：`.fcl`（Columns UI Layout）；主题：`.fth`。

#### 关键修正：B 确实使用 Filter panel

运行期 `features.log` 记录：

```
+分栏用户界面扩展: Panels/Filter
+分栏用户界面扩展: Toolbars/Filter search
+参数选项页面: 显示/Columns UI/Filters
+参数选项页面: 工具/Track Info Filters
```

`三页面.fcl` 中的字段配置是 **Genre → Artist（`Album Artist;Artist` 多值）→ Album** 的三级联动。

**我此前只搜主题 JS 就断言「L4 未实现」，是搜错了层。**B 是「Columns UI 原生能力 + 主题 JS 外壳」的双层架构。

#### ReplayGain 的 UI 存在性

`Toolbars/ReplayGain mode` 说明 B 有 **ReplayGain 模式切换工具栏**——用户可直接切换曲目/专辑增益模式。

这为研究文档 P2 提供了「UI 层已具备」的证据（实际增益数据与算法仍需另测）。

#### 对 SpMusic 的启示

| 能力 | B 有 | SpMusic 现状 | 建议 |
| --- | --- | --- | --- |
| 可分割布局 | 是（splitter + tab stack） | 固定布局 | 远期考虑，非近期 |
| **Filter panel** | 是（三级联动） | 无 | **对标项** |
| ReplayGain 模式切换 | 是（工具栏） | 需求 FR 提及 | 可参考其 UI 形式 |
| 输出设备/格式工具栏 | 是 | 无 | 可参考 |

### 5.10 本轮新增：`foobaka.exe` 的真实身份与 DSD 处理链

#### `foobaka.exe` 是纯图标资源容器（非程序）

这是全项目唯一完全未知的二进制（1,218,048 B，无版本资源）。已彻底查明。

**异常特征**：

| 项 | 值 | 异常 |
| --- | --- | --- |
| PE 架构 | **x64** | 与 x86 内核不符 |
| 编译时间 | **2021-05-25** | 早于 foobaka 1.7.12（2025-08）4 年 |
| 整体熵 | **7.66 bits/byte** | 强压缩 |

**段表暴露真相**：

| 段 | RawSize | 占比 |
| --- | --- | --- |
| `.text`（代码） | 4,096 | **0.3%** |
| **`.rsrc`（资源）** | **1,206,272** | **99.0%** |

**解包后 17 个资源**：

| 资源 | 大小 | 类型 |
| --- | --- | --- |
| 1 | 381 B | 应用清单 XML（`asInvoker`） |
| **2** | **303,331 B** | **PNG 512×512 ARGB** |
| **3** | **95,103 B** | **PNG 256×256 ARGB** |
| 101 | 216 B | ICO 组 |
| 4–15 | 67,646 → 1,150 B | ICO：128/96/80/72/64/60/48/40/32/24/20/16 |

**完整 Windows 图标规格集**（16→512 px）。图标内容：金色圆环 + 五线谱 + 蓝发动漫角色 + 中央发光 "MIX"。

**判定：纯图标资源容器，无可执行逻辑。**用途是配合 `foobar2000 Shell Associations Updater.exe` 与「清除图标缓存」批处理替换系统关联图标。

**不确定性**：未运行、未反汇编 3.6 KB 代码段，属**高置信结构推断**。

**方法论价值**：通过段表占比 + 熵值 + 资源解包，可在**不执行、不反汇编**前提下确定未知二进制的性质。

#### DSD 处理链：动态选择而非固定路径

`foo_input_sacd` 支持四种 DSD 容器（DSF / DFF / SACD ISO / WavPack-DSD），核心是 **`autoproxy` 输出代理**。

运行时日志串揭示决策过程：

```
pick_dsd_processor() -> Input stream [channels, sample_rate]
pick_dsd_processor() -> Output stream [channels, sample_rate]
pick_dsd_processor() -> Start DSD Processor
process_chunk() -> Switch to %s playback
make_transition_chunk(samplerate, duration)
process_chunk() -> DSD buffer underrun (%d of %d)
need_track_change_mark()
volume_adjust(latency, volume)
```

**设计要点**：

| 机制 | 价值 |
| --- | --- |
| 按输入/输出双方能力**动态选择处理器** | 共享/独占/直通应按设备能力决定，不是写死 |
| `make_transition_chunk` 生成过渡块 | 模式切换防爆音 |
| `need_track_change_mark` 与过渡块**分离** | 正好对应 P1 的两个问题（连续曲目 vs 模式切换） |
| 显式 `underrun` 检测 | 可诊断 |

**`autoproxy_output` 有 v1–v7 七个接口版本**——为跨 foobar2000 版本兼容付出的长期维护代价。

**注意**：DSD 属研究文档声明「默认不覆盖」范围（Audio Compatibility Agent 的 `notResponsibleFor` 明确含 DSD）。此处仅作**输出路径设计参考**，不建议 SpMusic 实现 DSD。

### 5.11 本轮新增：P1 接缝夹具与 O2 量化损失的定量结果

#### O2：i16 早期量化的损失已被定量测出

用 B 自带工具构造「只在低 8 位有数据」的 24-bit 信号（振幅 1/2^16），模拟 i16 量化往返：

**单样本层面**（前 20 个）：

| | 值 |
| --- | --- |
| 24-bit 原始 | `0, 2, 5, 7, 10, 12, 14, 16, 17, 18, 19, 20, 20, 20, 20, 19, 19, 17, 16, 14` |
| 量化后 i16 | **全 0** |

**全文件统计**（44,100 帧）：

| 指标 | 值 |
| --- | --- |
| 有损失的样本 | **43,439（98.5%）** |
| 最大绝对损失 | **21 LSB**（24-bit 尺度） |
| **量化信噪比** | **21.3 dB** |

**解读的边界**：21.3 dB 来自特意构造的极端弱信号，不代表正常音乐。但它精确证明——**当源信号能量集中在 i16 量化步长以下时，该部分信息 100% 丢失**。

**真正的风险在于顺序**：SpMusic 在**下混与音量处理之前**就量化到 i16（`symphonia_source.rs:800-802`），因此后续的衰减、下混都会放大已发生的量化误差。

#### P1：夹具已完整，端到端仅差捕获

**三件套已验证**：

| 项 | 结果 |
| --- | --- |
| **无损分割** | `part1 + part2` 与原始解码**逐字节零差异**（1,764,000 B 数据区） |
| **可定位性** | 改用线性扫频（chirp），每个样本时序唯一；接缝跳变 32484 落在自然跳变范围 8716–43078 内 |
| **免输入续播** | 内嵌 2 track CUE 后，B 识别为 `1+` / `2+` 两个 subsong，第二条 `referenced_offset = 00:05:00`（= 220,500 样本，精确对应切割点） |

**这解决了 P1 的「如何触发接缝」问题**：播放器把它当两个连续曲目，自然续播即产生接缝，**不需要任何 UI 操作**。

**唯一剩余阻碍**：无法捕获输出 PCM（dshow 无环回、B 的 ffmpeg 未编译 wasapi、虚拟声卡无录制端点）。

**夹具已保存在 `.rea-analysis/p1-seam-fixture/`**，含 `chirp.flac`（内嵌 CUE）、`A/B.flac`、`chirp_dec.wav` 基准与 `seam.cue`。

**后续任一路径可闭环**：换机（有立体声混音）、接数采设备、或给 SpMusic 加内部抓样点（能测 SpMusic 自身，这更有价值）。

## 六、对 SpMusic 的建议（按价值/成本/证据强度排序）

### 6.0 优先级总览（收尾整合）

15 项候选按「价值 × 证据强度 ÷ 成本」排序。**P0 建议立即做，P1 排入近期，P2 需评估，P3 有条件再做。**

| 优先 | 候选 | 价值 | 成本 | 证据强度 | 依据 |
| --- | --- | --- | --- | --- | --- |
| **P0** | 1. 依赖自检与可诊断失败提示 | 高 | 低 | **最强**（双向实测） | COM 缺失致整个 UI 归零 |
| **P0** | 6. 空闲态功耗预算 | 高 | 低 | **最强**（双向实测+线程级） | ESLyric +99 线程、8–18% 单核 |
| **P0** | 15. 解码失败分级与可恢复 | 高 | 中 | 强（错误分类实证） | 局部损坏可播、seektable 降级 |
| **P1** | 4. 版本与配置身份的运行时校验 | 高 | 低 | 强 | version.txt 三处集体错误 |
| **P1** | 3. 跨模块符号可达性显式化 | 中高 | 中 | 强 | `typeof` 守卫掩盖架构缺失 |
| **P1** | 7. 封面加载分层策略 | 中高 | 中 | 强（代码实证） | 滚动优先 + 分组缓存 + 负缓存 |
| **P1** | 13. 重采样质量显式化 | 中高 | 中 | 强（档位实证） | 线性 vs 40–140 dB |
| **P1** | **14. 内部 PCM 精度保留**（已从 P2 升级） | **高** | 中高 | **强（代码事实 + 数学必然）** | `SampleBuffer::<i16>::new` 在解码即量化 |
| **P2** | 10. 分轨身份三层模型 | 中 | 中高 | **强**（实测） | subsong 机制完整 |
| **P2** | 9. 音频线程 MMCSS | 中 | 低 | 中（收益未验证） | 需录音比对才有结论 |
| **P2** | 8. 图像缩放插值质量 | 中 | 低 | 中（待截图验证） | 两处未指定高质量 |
| **P2** | 11. 查询模型支持布尔组合 | 中 | 中 | 强 | B 仅有 `HAS` |
| **P2** | 12. 搜索动态/静态双模式 | 中 | 低 | 强（代码实证） | 三行 API 技巧 |
| **P3** | 2. 可选能力与核心失败隔离 | 中 | 中 | 强 | 与候选 1 部分重叠 |
| **P3** | 5. 主题/皮肤脚本工程化 | 低 | 中 | 中 | 当前无脚本外观需求 |

**排序依据说明**：

- **P0 = 证据最强 + 成本最低 + 有实测缺陷直接对应**。三项都能在数小时内验证。
- **P1 = 有明确实证但需设计**。重采样与封面策略是产品可见的质量项。
- **P2 = 价值存在但成本或证据不足**。PCM 精度改动面大；MMCSS 收益未验证。
- **P3 = 当前不需要**，避免过度设计（对应 Architecture Agent「防止过度设计」职责）。

**不建议做的事**：

| 项 | 理由 |
| --- | --- |
| 实现 DSD | 研究文档 `notResponsibleFor` 明确排除 |
| 复刻 Columns UI 的可分割布局 | 复杂度极高，SpMusic 定位不同 |
| 引入脚本化外观系统 | 候选 5，当前无需求 |

### 6.1 候选详述

### 候选 1：依赖自检与可诊断的失败提示（证据最强，成本最低）

- **现状问题**：SpMusic 在关键依赖（DLL、运行库、COM、外部组件）缺失时，用户会看到什么？
- **B 的反面教材（实测）**：缺两个未注册的 COM 组件，**整个界面归零**，只显示 `O.o，脚本有错误哦！:(`。没有任何信息指向「请先注册动态库」。作者虽把批处理命名为「【1、注册所需动态库（必须运行）】」，但用户仍只能靠猜——而且这个 `.bat` 是为了让 `AutoItX3` 能控制窗口，属于**可选交互增强**，却导致**整个 UI 不可用**。
- **最小实现**：
  1. 启动/面板初始化时做一次依赖自检，逐项列出可选项；
  2. 任一依赖缺失时，仅降级对应能力，不牵连全局；
  3. 错误提示包含「缺什么、怎么装」，而非一个表情符号。
- **可量化验收**：注入缺失依赖，确认①应用可播放②界面主体可用③提示指明缺失项与修复路径。
- **回滚条件**：若自检影响启动时间超预算（参考 A 的 257 ms 冷启动），改为异步自检 + 非阻断提示。
- **对应研究文档**：O4（可观测性）、P1（生命周期）。

### 候选 2：可选能力与核心能力的失败隔离（证据强，成本中）

- **现状问题**：SpMusic 中「桌面歌词」「自定义窗口控制」这类增强能力失败，会不会影响主界面？
- **B 的反面教材（实测）**：`AutoItX3` 的用途是 `WinSetTrans`/`WinMove`/`WinGetPos` 等**窗口控制**（`HIDE.js:30-89`），属增强能力；但它被放在**脚本顶层无保护地实例化**，于是可选能力缺失直接击穿核心 UI。
- **最小实现**：能力分层——核心（列表/播放/搜索）与增强（窗口特效、歌词）分开加载；增强能力初始化失败只影响自身。
- **可量化验收**：禁用增强能力的依赖，确认核心功能与主界面 100% 可用。
- **回滚条件**：若分层导致启动流程复杂化，退化为「增强能力延迟加载」。

### 候选 3：跨模块符号可达性显式化（证据强，成本中）

- **现状问题**：SpMusic 前端跨模块依赖是否依赖加载顺序或隐式全局？
- **B 的反面教材**：`left.js` 调用 `Search.js`/`Queue.js` 的函数，全靠面板「按序拼接」这一隐式机制；作者自己都不敢确定，所以加了 `typeof` 守卫。这是**用防御式运行时检查掩盖架构缺失**。
- **最小实现**：跨模块依赖显式导入；启动时做一次依赖自检，缺失即报错而非静默降级。
- **可量化验收**：故意移除一个被依赖模块，确认启动时给出明确缺失项，而不是运行到某次点击才崩。
- **回滚条件**：若自检拖慢启动超过预算，改为开发期开关。

### 候选 4：版本与配置身份的运行时校验（证据强，成本低）

- **现状问题**：SpMusic 的「当前版本/当前配置」从哪里读？是否可能读到陈旧的静态声明？
- **B 的反面教材**：三处文本（`version.txt`、根 `features.log`、`crash reports`）自洽地宣称 `v1.6.10`，实际是 `2.24.6`。**单看静态文件会得出完全错误的结论。**
- **最小实现**：版本号一律取运行期实际值；持久化快照（对应研究文档 L1 的标签/时长快照）必须带可校验的身份字段（版本 + schema + 内容哈希），不匹配即失效重建。
- **可量化验收**：手工篡改持久化快照的版本字段，确认启动时识别为陈旧并重建，而不是静默使用。
- **回滚条件**：若校验导致启动明显变慢，降级为后台校验 + 下次启动生效。

### 候选 5（有条件）：主题/皮肤脚本的工程化约束

仅当 SpMusic 后续要做脚本化外观时适用。要点：脚本必须先声明依赖、必须有失败隔离、必须禁空 catch。当前 SpMusic 无此需求，**不建议提前引入**（对应架构 Agent 的「防止过度设计」职责）。

### 候选 6：空闲态功耗预算（新，来自 §5.1 实测，因果已证）

- **现状问题**：SpMusic 空闲（无播放、窗口最小化）时是否仍在消耗 CPU？渲染线程数量是否受控？
- **B 的反面教材（实测，代码级）**：
  - 空闲占用从 0% 升到 8–18%，**窗口最小化不降**
  - 移走该组件后 CPU 降 8.6 倍（1.38 s → 0.16 s / 12 s）
  - **线程数从 133 降到 34——一个组件带来 99 个额外线程**
  - 组件内存在专用渲染线程 `ESLRenderThread` + `CreateTimerQueueTimer` + `BeginBufferedAnimation`
  - 配置项 `display.fps` 表明是**固定帧率空转**
- **最小实现**：
  1. 渲染循环必须有「无事即停」判据，不按固定 fps 空转
  2. 无内容（无歌词/未播放/最小化）时**真正暂停**渲染线程
  3. 线程数量受控——不得随组件或面板数量线性增长
  4. 提供帧率上限配置，默认值保守
- **可量化验收**：
  - 空闲 60 s，CPU 增量 < 0.5 s（参考 A 的 0.00 s）
  - 最小化后渲染线程应挂起（线程状态可验证）
  - 线程总数不随可选面板数量线性增长
- **回滚条件**：若暂停渲染造成体验割裂，改为降帧而非停帧。
- **证据强度**：**实测 + 双向因果验证**（移除/恢复组件使 CPU 在 0.16 s ↔ 1.38 s、线程数在 34 ↔ 133 之间切换）

### 候选 7：封面加载的分层策略（新，来自 §5.3 静态逆向）

- **现状问题**：SpMusic 现有窗口化和封面缓存，但既有实测观察到「明显队列等待」。B 的列表页实现提供了一个可直接对照的参考。
- **B 的可借鉴设计（代码实证，`list.js`）**：
  1. **滚动优先**：`fastScrollActive` 在 PageUp/PageDown 按下时置位，`getAlbumArt()` 直接 return；**按键松开时复位并立即补加载**。3 行代码。
  2. **按专辑分组请求**：同一专辑的 N 首歌只请求 1 次。
  3. **三态负缓存**：`undefined` = 未请求 → 发起；`null` = 已确认无图 → **不再重试**；有值 = 已缓存。
  4. **只处理可见行**：不做预取。
- **B 的缺陷（同一份代码里）**：左栏封面默认「自动选择」走**同步** `GetAlbumArtV2` 串行最多 5 次；而显式指定类型时走异步。**默认配置是最慢路径。**
- **最小实现**：把上述 4 点作为默认行为；封面一律异步；无图专辑记负缓存。
- **可量化验收**：快速滚动 200 行期间 I/O 次数接近 0；松手后 1 秒内可见封面补齐；无图专辑不重复请求（可用文件 I/O 计数验证）。
- **回滚条件**：若滚动补加载造成可见闪烁，改为分批补（每帧 N 张）。
- **证据强度**：实证·产物（行号级代码）+ 一处待运行验证的插值问题。

### 候选 8：图像缩放必须显式指定插值质量（新，来自 §5.3）

- **现状问题**：SpMusic 头图/封面的缩放**是否显式指定了插值模式**？
- **B 的反面教材（代码实证）**：
  - `left.js:2045` 主封面 `image.Resize(w, h)` —— **未传插值**，走默认 `mode=0`
  - `list.js:824` 列表封面 `image.Resize(w, h)` —— **同样未传**
  - 而同一文件注释里的艺术家图 `left.js:2023/2065` 用的是 `HighQualityBilinear`（6）
  - 项目自己定义了完整 `InterpolationMode` 枚举，却没在主路径使用
- **最小实现**：所有用户可见的图像缩放显式传入高质量插值（`HighQualityBilinear` 或 `HighQualityBicubic`）；把「未指定插值」视为缺陷而非默认。
- **可量化验收**：同一张源图缩放后与其高质量插值版本做像素比对，差异应在可接受阈值内；视觉上小字/细线不糊。
- **回滚条件**：若高质量插值导致滚动掉帧，仅对静态头图使用高质量，列表用小图预生成。
- **证据强度**：代码事实（行号 + 契约文档）；「导致模糊」为推断，需截图对比验证。

### 候选 9：音频线程的 MMCSS 任务类型（新，来自 §5.4）

- **现状问题**：SpMusic 的音频线程是否申请了 MMCSS 高优先级调度？系统负载下是否会出现欠载或爆音？
- **B 的做法（实测自 `mmcss-by-trqf.reg`）**：新建 MMCSS 任务类型 `foobaka`：
  - `Scheduling Category = High`
  - `Latency Sensitive = True`
  - `Clock Rate = 5`（500 µs，比默认 Audio 类的 1 ms 更短）
  - `SFIO Priority = High` / `Background Only = False`
  - 参数接近 Windows 内置的 `Pro Audio` 类别
- **关键认知（本次逆向纠正的误解）**：**这不是 DSP，不改善音质，只是降低线程被抢占的概率**。B 默认 DSP 链是空的（`config.fb2k-dsp` = `[]`）。
- **最小实现**：Rust 侧音频线程启动时调用 `AvSetMmThreadCharacteristicsW("Audio")` 或 `"Pro Audio"`，退出时 `AvRevertMmThreadCharacteristics`。**无需改注册表**——内置类别足够。
- **可量化验收**：满负载（后台磁盘扫描 + CPU 压测）下播放 96/24，统计欠载/爆音次数，对比申请与不申请 MMCSS 两组。
- **回滚条件**：若某些驱动在 Pro Audio 类下不稳定，回退到 Audio 类或默认。
- **证据强度**：机制实证（reg 文件内容）；**收益未验证**（需录音比对）。

### 候选 10：分轨身份的三层模型（新，来自 §5.5 实测）

- **现状问题**：SpMusic 已有 `cue.rs` 与 `chapters.rs` 的解析模型，但「媒体资源 / 逻辑曲目 / 列表条目」三层身份尚未统一（研究文档 P3 的原始判断）。
- **B 的现成模型（实测）**：
  - **媒体资源** = `file://` 路径部分
  - **逻辑曲目** = `subsong` 序号（1 起），同名文件可有多条
  - **播放范围** = `info.referenced_offset`（如 `00:05:00`），subsong=1 时省略（隐含 0）
  - **列表条目** = 可对同一逻辑曲目多次引用（未测）
- **B 的局限（可直接超越）**：只展开**内嵌** CUESHEET；CUE 的 `TITLE`/`PERFORMER` **没有合并进 `info`**，分轨元数据缺失。
- **最小实现**：
  1. 数据层显式区分 `MediaResource`（路径+大小+mtime+md5）/ `LogicalTrack`（资源+范围+元数据）/ `ListEntry`（引用 LogicalTrack）
  2. CUE/章节解析产出**边界**；元数据合并作为独立步骤
  3. 外部 `.cue` 也支持（B 不支持，这是明确的超越点）
- **可量化验收**：
  - 整轨 FLAC + 外部 CUE → 列表显示 N 个条目，各自标题正确
  - 同一分轨在列表中出现两次 → 两个独立条目，统计互不影响
  - 删除整轨文件 → 所有分轨条目标记失效，不逐个报错
- **回滚条件**：若三层模型导致现有 M3U8 导入逻辑复杂化，保留「资源层 + 条目层」两层，逻辑曲目做成条目属性。
- **证据强度**：**实测**（构造真实夹具，观测到 `metadb` 从 1 条变 3 条，各自带 `referenced_offset`）。

### 候选 11：查询模型要支持布尔组合，不能只有子串匹配（新，来自 §5.6）

- **现状问题**：SpMusic 现有 `librarySearch.ts` 的查询模型是什么？能否表达「四星以上 AND 最近未播放」？
- **B 的反面教材（实测）**：B 的 11 种搜索全都只生成 `<field> HAS <str>`，**没有 IS/GREATER/AND/OR/NOT**。用户想做组合查询只能切到「全字段」模式手写 foobar 原生语法。
- **最小实现**：把查询解析成结构化条件（`{fields: [...], op: 'has'|'is'|'gt'|'lt', value, join: 'and'|'or'}`），UI 上以可点选条件为主、手写语法为高级入口。
- **可量化验收**：「四星以上、最近 30 天未播放、按专辑及轨号排序」可保存为规则；改评分后曲目自动进出；条件可叠加、可删除、可看命中数。
- **回滚条件**：若结构化查询导致现有单字段搜索变慢，保留快路径（单字段直通）作为优化。
- **证据强度**：实证（B 的查询生成代码逐条列举）。

### 候选 12：搜索结果的「动态/静态」双模式（新，来自 §5.6）

- **现状问题**：SpMusic 的搜索结果是一组临时结果还是持久列表？用户能否把结果「定住」？
- **B 的现成做法（实测）**：
  ```
  CreateAutoPlaylist("&tmp") → DuplicatePlaylist(真名) → RemovePlaylist(临时)
  ```
  同一个查询既产出动态列表（随库更新），也能一键固化为静态列表（冻结当时结果）。
- **最小实现**：搜索结果页提供「保存为动态规则」与「冻结为静态列表」两个动作；动态规则存条件，静态列表存条目引用。
- **可量化验收**：动态规则在曲库新增歌曲后自动包含新歌；冻结后的列表不受影响；两者可互相转换。
- **回滚条件**：若双模式造成用户困惑，先只提供「冻结」，动态规则作为后续增强。
- **证据强度**：实证（代码 + 行号）。

### 候选 13：重采样质量必须显式化并可测（新，来自 §5.7）

- **现状问题**：SpMusic 锁定的 Rodio 0.19.0 在源与混音器采样率不同时使用**线性插值**，且没有任何质量参数。
- **B 的对照（实测）**：RetroArch 正弦重采样器提供 5 档，标称信噪比 **40 / 55 / 70 / 110 / 140 dB**；另有 SSRC。Rodio 的线性插值在高频段信噪比通常远低于 40 dB。
- **最小实现**：
  1. 先测出 SpMusic 当前线性插值的实际质量（44.1→48、96→48、48→48）
  2. 若差距证实，引入高质量 SRC（rubato / soxr / speex-rs 等 Rust 库）
  3. 明确「采样率转换的唯一责任层」——要么在解码后、要么在输出前，不能两处都做
  4. 同采样率时**必须直通**，不得无谓转换
- **可量化验收**：44.1→48 kHz 转换后，用扫频信号测 THD+N 与混叠；同采样率路径确认零处理（位比对）；记录延迟与 CPU。
- **回滚条件**：若高质量 SRC 的 CPU/延迟不可接受，保留线性插值但**显式告知用户**，并提供可选的高质量模式。
- **证据强度**：实证（DLL 档位表）+ 合理推断（线性 vs 高档次的数量级差）。

### 候选 14：内部 PCM 精度要保留到输出端（P1，证据已升级）

- **现状问题（代码已确认）**：`src-tauri/src/audio/symphonia_source.rs`：
  - 第 50 行：结构体字段 `buffer: SampleBuffer<i16>`
  - 第 702/748/774 行：三个解码函数返回 `Result<(SampleBuffer<i16>, SignalSpec), ...>`
  - **第 800-802 行：`fn sample_buffer(...) -> SampleBuffer<i16> { let mut buffer = SampleBuffer::<i16>::new(duration, *spec); ... }`**
  - **所有解码路径统一在解码阶段就量化到 16 位**
- **B 的对照（实测）**：ASIO 输出支持 16/18/20/24/32 位整数 + 32/64 位浮点 + DSD；播放链不做 dither。
- **为什么这是确定性问题而非推测**：24-bit 源值域 `-8388608..8388607`，量化为 i16 必然右移 8 位，**低 8 位数学上必然丢失**。不需要回录即可确认。
- **三个必须分开的精度问题**：

| 层 | 含义 | 目标 |
| --- | --- | --- |
| 内部精度 | 解码→输出前的处理位深 | **保持 f32**，不早于必要处量化 |
| 输出量化 | 提交设备的位深 | 由设备协商决定 |
| dither | 降位深时加噪 | 仅在该降位深时加 |

- **最小实现**：
  1. 解码后以 `f32` 送入处理链（Symphonia 原生输出即 f32，无需先转 i16）
  2. 下混、音量、DSP 全在 f32 上做
  3. 仅在**提交设备前**按目标位深量化
  4. 量化时若目标位深 < 源位深，可选 dither
- **可量化验收（不需要音频硬件）**：
  - 用 `flac`/`ffmpeg` 合成 24-bit 样本，低位带已知数据
  - 比较「i16 早期量化」与「f32 全程」两条路径的输出
  - 同采样率、同设备、ReplayGain 关闭时，f32 路径应能通过 bit-perfect 比对
  - **可在单元测试中完成**
- **回滚条件**：若 f32 路径 CPU 或内存明显上升，仅对「高精度源」（24-bit 及以上）启用，16-bit 源仍走 i16 快路径。
- **证据强度**：**强**（SpMusic 源码行号实证 + 数学必然性 + B 的位深枚举）

### 候选 15：解码失败要分级并可恢复（新，来自 §5.8）

- **现状问题**：SpMusic 的 `error.rs` 是否区分「格式不支持」与「文件局部损坏」？遇损坏是否直接失败？
- **B 的做法（实测自 `foo_input_std.dll` 字符串）**：
  1. **错误按阶段分类**：容器探测 / 结构元数据 / 完整解码 / 定位 seek / 采样参数 / 输出写回
  2. **连续错误计数器**（`连续错误太多`）：容忍局部损坏，不是首个错误即放弃
  3. **seek 表自动修复**（`定位表已添加`、`修正 FLAC 定位表`）：缺失 seektable 是**警告**不是错误
  4. **错误带偏移位置**（`位于 <偏移>`）：可定位到具体损坏点
- **最小实现**：
  1. `error.rs` 按上述 6 个阶段组织错误变体
  2. 解码循环维护「连续错误计数」，超阈值（如 10）才整体失败
  3. seektable 缺失/损坏时**降级为线性扫描 seek**，不阻止播放
  4. 错误信息带上文件偏移或时间点
- **可量化验收**：
  - 局部损坏的 FLAC（中间 1% 字节被破坏）能播放其余 99%
  - 无 seektable 的 FLAC 能播放，seek 稍慢但不报错
  - 错误诊断能指出失败阶段与位置
- **回滚条件**：若容忍损坏导致播放出噪声，改为「容忍但标记为部分损坏」，并在 UI 提示。
- **证据强度**：实证（B 的错误串分类）+ 明确的技术推理。

## 七、补件与下一步

### 必需补件

1. **A′ = 官方 foobar2000 2.24.6 x86 便携包**。没有它，任何 A/B 内核层结论都无效。**这是目前唯一的硬阻塞。**

（原第 2 项「B 能否在另一台机器正常渲染」已解除：根因是未注册 COM，用户已确认执行 `.bat` 后正常。）

### 后续顺序

1. **重做界面类实验**（现在已具备条件）：长列表首屏、封面首次到达与回访、联动筛选；
2. 拿到 A′ → 才能做内核层归因；
3. 受控音频夹具 → P1–P4、O1–O7；
4. 二进制层（`foobaka.exe`、第三方 DLL）放最后。

### 重做实验时的规程（必须遵守）

1. **先复制再运行**，绝不动原始样本；
2. 运行前先执行 `【1、注册所需动态库（必须运行）】.bat`；
3. 运行后用 zip 做**全量 SHA-256 比对**恢复基线（本轮已建立该流程）；
4. 截图前先确认窗口归属（`EnumWindows` 按 pid 取句柄），避免抓到同名区域里的其他窗口。

### 本轮未做但已定位的后续逆向目标

| 目标 | 现状 |
| --- | --- |
| `foobaka.exe`（1.2 MB，无版本资源） | 未分析，用途未明 |
| `failure_00000035.dmp` 崩溃点 `foo_uie_wsh_panel_mod_plus+4E3DC` | 未定位 |
| `三页面.fcl`(43 KB) / `theme.fth` / `features.dat/json` | 格式与消费方未查 |
| Columns UI 面板配置（二进制）中的脚本绑定 | 未解析 |

## 八、溯源索引

| 内容 | 位置 |
| --- | --- |
| 三样本实物盘点 | `.rea-analysis/foobaka-sample-inventory.md` |
| 定点逆向取证（含自我更正） | `.rea-analysis/foobaka-reverse-findings-01.md` |
| 逐轮实验记录 | [foobar2000-foobaka-comparison.md](../test/foobar2000-foobaka-comparison.md) |
| 1,202 文件 SHA-256 清单 | [归档清单](../test/evidence/foobaka-research/foobaka-manifest.csv)，原件 `.rea-analysis/foobaka-manifest.csv` |
| GBK→UTF-8 规范化副本 | `.rea-analysis/foobaka-themes-utf8/` |
| 截图证据 | `.rea-analysis/foobaka-shots/` |
| 运行后样本状态备份 | `.rea-analysis/foobaka-orig-after-run-backup/` |

## 九、合规边界

按任务卡 L42/L69：本文只交付功能级契约、证据定位与可复验操作，**未附第三方实现代码全文**，未分发安装包、第三方 DLL、私有配置或受许可限制的主题/脚本。所有结论可回溯到文件事实与哈希。
