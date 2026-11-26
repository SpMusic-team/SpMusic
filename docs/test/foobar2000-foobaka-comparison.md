---
doc_id: "TEST-FOOBAR2000-FOOBAKA-COMPARISON-RUN1"
title: "foobar2000 与 foobaka mixture 对照实验记录 · 第 1 轮"
doc_type: "test-report"
status: "draft"
owner_agent: "Test Agent"
version_scope: "research"
created: "2026-11-12"
updated: "2026-11-12"
source_documents:
  - "docs/tasks/foobar2000-foobaka-ds-research-goals.md"
  - "docs/tasks/foobar2000-foobaka-ds-research-goals.md §3 实验规程"
  - ".rea-analysis/foobaka-sample-inventory.md"
  - ".rea-analysis/foobaka-reverse-findings-01.md"
---

# 对照实验记录 · 第 1 轮

按任务卡 §3「普通路径的实验规程」执行。本记录只放**逐轮数字、失败与复核建议**；归因与方法论文档在 `.rea-analysis/foobaka-reverse-findings-01.md`。

## 0 执行环境（对应能力记录表首行）

| 项 | 值 |
| --- | --- |
| 会话编号 / 时间 | S-2026-11-12 / 2026-11-12 21:50–22:15 (Asia/Shanghai) |
| 执行器 | DeepSeek V4.1 Flash (DSH) |
| OS | Windows 10.0.26100 x64 |
| 终端 | PowerShell 7 (pwsh) |
| 工作目录 | `.` |
| 交互桌面 | **可用**（Console session 1，双屏 2560×1440 + 1920×1080） |
| 文件写入 | 可用 |
| 子代理 | 可用 |
| 可调用的分析工具 | pwsh / python / node / 7-Zip 21.05 / git 2.55 / REA（静态分析、PE、JS 应用图） |

**已知限制**：本会话自身正在同一桌面运行，`SetForegroundWindow` 会被 DSH 前台窗口抢占，截图偶发抓到 DSH 界面而非被测窗口。处置：改用 `ShowWindow + SetWindowPos` 后按 `GetWindowRect` 区域抓屏，并以进程模块/日志作为主证据，截图为辅。

**已知编码陷阱**：B 的多数字典文件为 GBK(CP936)。用 UTF-8 强读会得到乱码。本轮曾因此在修正文档时误将本文件写坏一次，已重写。**读 B 的任何文本都必须先判编码**。

## 1 被测对象

| 标签 | 路径 | 内核 | 架构 | 形态 | 组件数 |
| --- | --- | --- | --- | --- | --- |
| **A** | `.\.rea-analysis\foobar2000-A-2.26.3\` | 2.26.3 preview 2026-11-08 | x64 | 官方 NSIS 安装器解包 + `portable_mode_enabled` | 9（全官方） |
| **B** | `.\.rea-analysis\foobaka-test-B\` 与原始目录 | **2.24.6** | x86 | 便携包原样副本 | 31 第三方 + 20 官方 |

隔离状态：两者各自独立目录、独立 `profile\`、独立 DLL 搜索路径。原始样本已恢复至发布状态（见 §3）。

**版本混杂声明**：A 与 B 内核既不同版本（2.26.3 vs 2.24.6）也不同架构（x64 vs x86）。**本轮所有跨样本差异均不可归因到「foobaka 改了什么」**，只能作为「两个完整产品的默认体验差异」。要归因内核层，必须补 **A′ = 官方 2.24.6 x86 便携包**作控制。

## 2 首轮观测

### R1 冷启动到窗口可见

| 样本 | 状态 | 首窗耗时 | 首次内存 | 稳态内存 | 线程 |
| --- | --- | --- | --- | --- | --- |
| A | 冷 profile（首次运行，无配置） | **257 ms** | 32.3 MB | 46.1 MB | 16 |
| B | 热 profile（沿用作者发布配置） | 未同口径测量 | 160 MB | 176.8 MB | 90–97 |

**判定：不可比。** 状态不同（冷／热），测量口径不同。**不作为任何结论依据**。

**重测条件**：两侧都用全新空 profile、同法轮询 `MainWindowHandle`、同盘同机、各 3 次交错，报告中位与范围。

### R2 默认界面与面板状态

| 样本 | 界面 | 面板渲染 |
| --- | --- | --- |
| A | 官方默认 UI（`foo_ui_std`），Quick Appearance Setup 欢迎页 + 默认播放列表，菜单栏/播放控制/音量条/列头齐全 | **正常** |
| B | foobaka Mixture 自绘主题（Columns UI + Spider Monkey Panel） | **异常**。背景壁纸与淡色文字可见，控件、图标、播放列表内容**全部未绘制**；底栏常驻 `O.o，脚本有错误哦！:(` |

**证据**：`foobaka-shots\a-default.png`、`b-restored.png`、`b-original-dir2.png`。

### R3 B 的脚本错误（实测现象）——**已定论，根因是未注册 COM 依赖**

**用户确认**：运行作者附带的 `【1、注册所需动态库（必须运行）】.bat` 后，foobaka 即可正常使用。

#### 根因

该 `.bat` 的核心动作只有两条：

```bat
regsvr32 /s "dynwrapx.dll"
regsvr32 /s "AutoItX3.dll"
```

注册两个 **32 位 COM 组件**（`HKEY_CLASSES_ROOT\WOW6432Node\CLSID`）：

| ProgID | CLSID | DLL |
| --- | --- | --- |
| `DynamicWrapperX` | `{89565275-A714-4a43-912E-978B935EDCCC}` | `dynwrapx.dll` |
| `AutoItX3.Control` | `{1A671297-FA74-4422-80FA-6C5D8CE4DE04}` | `AutoItX3.dll` |

主题脚本在**顶层无保护地**创建这两个对象：

| 文件 | 位置 |
| --- | --- |
| `Mix\common\HIDE.js` | **第 2–3 行** |
| `Mix\cover\WSH_Controls.js` | 第 16/18 行 |
| `Mix\pull\WSH_Controls.js` | 第 16/18 行 |
| `Mix\pull\top.js` | 第 15/17 行 |

COM 未注册 → `REGDB_E_CLASSNOTREG (0x80040154)` → 顶层抛错 → 该脚本不执行 → 因面板是多脚本拼接同一作用域，**整个面板初始化连带失败** → 冒到宿主层成 `CODE: 0x80020101`，界面只剩壁纸 + `O.o，脚本有错误哦！:(`。

#### 我的执行错误

三个对照实验（隔离副本、原始目录、全新解压）都复现了错误，我据此排除了「环境差异」，**却没有追问「到底缺了什么环境条件」**。真相是：**我从头到尾没运行那个 .bat**，而它的文件名已写明「必须运行」。

**这是执行纪律错误。**作者把前置条件写进了文件名，我在做「可复现操作对照」时跳过了产品自述的安装步骤。

**验证**：32 位 PowerShell（与 foobar2000 x86 同架构）实测：
```
DynamicWrapperX: OK
AutoItX3.Control: OK
```
64 位 PowerShell 则报 `REGDB_E_CLASSNOTREG`——这正是为什么用 64 位视角看会误以为「未注册」。

#### 结论修正

- B **可以正常运行**，前提是先执行 `【1、注册所需动态库（必须运行）】.bat`
- 「B 在作者机器外不可用」的判断**错误，已撤销**
- 之前「未覆盖（被测目标不可运行）」的原因**更正**为「未执行产品前置安装步骤」

### R3.1 三个对照实验（说明「排除什么」而非「结论」）

| # | 实验对象 | 路径与状态 | 结果 |
| --- | --- | --- | --- |
| 1 | 隔离副本（曾排除文件后补回） | `.rea-analysis\foobaka-test-B\`（1,204 文件，含 SMP） | 报 `O.o，脚本有错误哦！:(` |
| 2 | **原始未改动目录** | `foobaka Mixture ver1.7.12\`（1,201 文件，含 SMP） | **同样报错** |
| 3 | **全新从 zip 解压**（最纯净） | `.rea-analysis\foobaka-fresh-from-zip\`（988 → 运行后 989 文件，**无 SMP**） | **同样报错** |

**这三个实验正确排除了两件事**：

- 与我的隔离副本改动无关；
- 与是否安装 SMP 无关。

**但它们没有回答问题**。三者都在**同一台机器、同一个未注册 COM 的环境**下运行，所以「全部复现」恰恰是预期结果。真正缺的是**第四个实验：先运行 `.bat` 注册 COM 再跑**。这个实验已被用户实际完成并确认有效。

**教训**：多组对照全部复现同一现象时，很容易被当作「已排除环境因素」。但如果所有对照组共享同一个未被检验的环境前提，**它们的「一致性」不提供任何信息**。此时应改为「逐项审视产品的自述前置条件」，而不是继续加对照组。

### R3.2 一个此前未知的发布差异

比对 zip 与磁盘后发现**发布包与用户手上的目录并不相同**：

| 项 | zip 内 | 磁盘原样本 |
| --- | --- | --- |
| 文件数 | **988** | 1,201 |
| `profile/user-components/` | **空目录（0 文件）** | 含 SMP、foo_scrobble、foo_playlist_attributes 等 200+ 文件 |
| SMP 目录 mtime | — | **2025-09-18**，晚于作者署名发布日 **2025-08-14** |

**判定**：SMP 等 `profile\user-components` 组件是**作者发布之后另行安装**的，不在发布包内。用户手上这份是「发布包 + 后装组件」的混合状态。

**这意味着**：研究 B 时必须区分「发布包内容」与「用户目录内容」。本报告的静态分析基于用户目录（含 SMP），而运行测试证明 SMP 存在与否**都不影响**渲染失败。

### R3.3 宿主归属的最终判定（推翻了前一次结论）

**纯净目录（无 SMP）运行后**，`profile\features.log` 记录的组件注册是：

```
+参数选项页面: 工具/WSH 面板加强版
+分栏用户界面扩展: 面板/WSH 面板加强版
+用户界面元件: WSH 面板加强版
+主菜单命令: 帮助/WSHM 帮助文档
```

**没有** `Spider Monkey Panel` 相关记录。

| 运行对象 | 注册的脚本宿主 |
| --- | --- |
| 完整目录（含 SMP 后装组件） | Spider Monkey Panel **和** WSH 面板加强版 |
| **纯净发布包目录（无 SMP）** | **仅 WSH 面板加强版** |

**最终判定：主题脚本由 `foo_uie_wsh_panel_mod_plus`（WSH 面板加强版）承接。**

这意味着我之前在 `.rea-analysis/foobaka-reverse-findings-01.md` 里做的「更正」（把宿主从 WSH 改成 SMP）是**对自己正确初判的误推翻**。误推翻的成因：我只看了完整目录的日志（那里 SMP 也被注册，因为它是后装组件），没有做纯净目录对照。

**方法论教训（比结论本身更重要）**：当一个目录同时存在「发布包内容」和「后装组件」时，运行日志里的组件注册**不能区分谁是主题宿主**。必须用**剔除后装组件的纯净目录**做对照，才能确定依赖关系。

**这条经验对 SpMusic 直接有用**：诊断「某个能力由哪个模块提供」时，必须做减法验证（移除模块看功能是否消失），而不是看「模块是否存在/是否被加载」。

### R3.4 对实验设计的影响（已随根因澄清而修正）

原先的判断是「B 无法运行，故界面类条目全部不可测」。**这个结论已作废。**

修正后：

- B 在运行 `【1、注册所需动态库（必须运行）】.bat` 后**可正常运行**，界面类实验**可以继续做**；
- 本轮之所以没做，原因是我**没有执行该前置步骤**，不是目标不可测；
- 因此 L1–L5、M1–M5 等界面类条目的状态应为「**本轮未测（待补）**」，而非「未覆盖（不可运行）」。

**但这仍是真实的产品级教训**（保留）：把关键 UI 逻辑全押在外部脚本引擎上，一旦依赖缺失，**整个界面归零、仅剩一行无版本无堆栈的错误提示**，且不提示「缺哪个依赖」。即使作者把 `.bat` 命名为「必须运行」，用户仍只能靠猜。产品级失败表现应是：面板级降级 + 可诊断错误（指明缺失依赖）+ 核心播放功能仍可用。

### R4 持久化文件清单

B 首次运行后写出了这些（都在 `profile\` 内，未外溢）：

| 文件 | 大小 | 含义 |
| --- | --- | --- |
| `metadb.sqlite` | 7,102,464 | 媒体库元数据（跨会话缓存，对应研究 L1） |
| `features.log` | 5,319 → 52,398 | 功能增删日志，**本次会话新增记录写在这里** |
| `config.sqlite` | 65,536 | 组件配置 |
| `library-v2.0\<GUID>\content.sqlite` | 581,632 | v2 媒体库内容索引 |
| `playlists-v2.0\*.fplite` + `-props.sqlite` | 95,844 + 20,480 | 播放列表 |
| `thumbcache.db` | 12,288 | 缩略图缓存 |

**确认**：B 是**真便携**，无注册表写入（`HKCU:\Software\foobar2000` 与 `HKLM:\SOFTWARE\WOW6432Node\foobar2000` 均不存在），无 `%APPDATA%\foobar2000` 目录。这是本轮实验能安全多开隔离实例的前提。

### R6 第二轮实测：B 可运行后的新发现（2026-11-12 22:33–22:52）

前置条件解除（COM 已注册）后重做实测。本轮建立了两条**可复用的客观判据**，绕开了截图不可靠的问题。

#### R6.1 渲染成功的客观判据

不依赖截图，用窗口树结构判定：

| 状态 | 可见子窗口数 | 特征 |
| --- | --- | --- |
| **失败态**（COM 未注册） | 极少 | 只有整窗 + 一条错误提示，无面板分割 |
| **成功态** | **16 个** | 含 `P`/`u` 类面板，尺寸分割合理（左栏 360×629、中栏 992、右栏 590/400、底栏 1352×76） |

**判据**：主窗口下可见子窗口 ≥15 且存在多个不同宽度的面板，即视为渲染成功。此判据稳定、可脚本化，不受窗口焦点影响。

#### R6.2 启动耗时（口径统一后）

| 场景 | 首窗口 | metadb 变化 |
| --- | --- | --- |
| B 冷 profile（1,190 文件全新解压 + 后装组件） | **3,159 ms**（首次含库初始化） | 331 ms 起一次性写入 151,552 → 172,032 B |
| B 热启动（同 profile 二次启动） | **501–652 ms** | **无变化**（172,032 B 不变） |
| A 冷 profile（2.26.3 x64，9 官方组件） | **257 ms** | 无库配置 |

**说明**：A 与 B 版本／架构双重不同（§1），**不可做归因比较**，仅并列记录。B 自身冷/热差异显著（3,159 → 501 ms），这是「跨会话保留曲目信息」的直接证据：热启动不重写元数据。

#### R6.3 「改一首是否只重读一首」——首轮失败，后由 R7.5 解决

**首轮（R6.3）结论作废**：当时 lab 的 `profile\library-v2.0\folders` 为空（复制时把已清空的版本覆盖了过去），B 根本没有监控任何目录。后续在 R7 系列用正确配置重做并得到确定结论，见 **R7.5**。

| 步骤 | 结果 |
| --- | --- |
| 修改 `<测试曲库>\sample-cover.flac` 的 mtime | 成功 |
| 重启 B，观测 metadb / content.sqlite / meta-0001 | **三个文件全部零变化** |

**但该结果无效**：核查发现 lab 副本的 `profile\library-v2.0\folders` 为**空**（复制时把已清空的版本覆盖了过去），B 根本没有监控任何目录。修正配置后重测：

| 步骤 | metadb | content.sqlite | meta-0001 |
| --- | --- | --- | --- |
| 修正配置后热重启（30 s 观测） | 172,032 不变 | 581,632 不变 | 38,670 不变 |

**仍未观察到重扫**。可能原因未区分：

1. B 只在特定条件下核对（如启动后延时、或仅在库面板打开时）；
2. 库处于某种错误态（`library-error-log.txt` 记录过 `<测试曲库>\sample-error.mp3 不支持的格式或文件损坏`）；
3. mtime 变更不足以触发重读（B 可能按 路径+大小 判定）。

**判定：未结论。**需进一步实验区分。

#### R6.4 实测缺陷：`foo_uie_eslyric` 导致空闲时持续占用 8–18% 单核 CPU

**这是本轮唯一经过完整因果验证的性能缺陷。**

##### 现象

| 播放器 | 状态 | 观测窗口 | CPU 增量 | 折算单核占用 |
| --- | --- | --- | --- | --- |
| **A（官方 2.26.3 x64）** | 空闲 | 10 s | **0.00 s** | **0%** |
| **B（foobaka 2.24.6 x86）** | 空闲·窗口可见 | 10 s | 0.78 s | 7.8% |
| **B** | 空闲·窗口最小化 | 10 s | 0.72–1.17 s | 7.2–11.7% |
| **B**（独立复测） | 空闲 | 6×10 s | 1.61/1.72/1.89/1.64/2.08 s | **平均 17.9%** |

复现性良好：两次独立运行、多组采样，非偶发。

##### 已排除的解释

| 解释 | 排除依据 |
| --- | --- |
| UI 绘制/动画 | 窗口最小化后 CPU 不降（0.72–1.03 s/10s） |
| 输入或重绘驱动 | 移动光标画圈（0.11 s/s）与静置（0.12 s/s）**无差别** |
| 正在播放 | 主窗口标题为空 |
| 曲库扫描/写盘 | 空闲期 metadb / content.sqlite / meta-0001 **全部零变化** |
| 主题 `ScrollTimer`（10 ms） | `PlaylistManager.js:343-381` 有正确停止条件，且只在拖拽时启动 |
| `foo_upnp` / `foo_out_upnp` | 移走这两个组件后仍 **17.6%** |

##### 因果定位（双向验证）

采用「移走组件目录 → 观察 → 放回 → 再观察」的 A/B/A 方法：

| 条件 | 空闲 CPU（20 s 窗口） |
| --- | --- |
| 移走 `foo_upnp` + `foo_out_upnp` | 3.52 s → **17.6%**（无变化，排除） |
| 移走 `foo_uie_eslyric` | 0.16 s → **0.8%** |
| **放回 `foo_uie_eslyric`** | 1.72 s → **8.6%** |

**降幅 10–22 倍，且可双向复现。归因确定：`foo_uie_eslyric`（ESLyric 歌词组件，v1.0.5.1）是空闲 CPU 占用的来源。**

##### 线程级证据

12–15 s 采样窗口内只有 2 个线程活跃：

| 线程 | 增量 | 状态 | 优先级 |
| --- | --- | --- | --- |
| `Tid 12488` | 1.23 s | Wait(UserRequest) | Normal |
| `Tid 31756` | 0.53 s | Wait(UserRequest) | **AboveNormal** |

两个线程启动时间在进程启动后 1–2 秒（23:35:36/37），是长驻工作线程，与「持续轮询」特征一致。

##### 配置线索

`profile\configuration\foo_uie_eslyric.dll.cfg`（4,626 B）中含：

- `display.fps` —— **存在 FPS 上限配置项**
- `display.background.transition.duration`
- `renderer.lyric.transition.duration.max` / `.min` / `.percent`
- `%pref.lyric.notimestamps.scroll.factor`

**推断**：该组件以固定 FPS 驱动渲染循环，即使无歌词、无播放也不停表。`display.fps` 可能是可调项。

##### 用户影响与处置建议

- 症状：笔记本续航下降、风扇常转、与其他应用争抢 CPU
- **可操作缓解**：在 Preferences → 工具 → ESLyric 中降低 `display.fps`，或在不看歌词时禁用该面板
- 这是「功能丰富但空转代价高」的典型案例，且**用户在界面上完全看不出来**

##### 未完成

- 未能定位具体是哪一段渲染循环（需调试器取栈或读组件源码）
- 未能验证 `display.fps` 调整后的实际降幅（需在 UI 内操作，输入注入受限）

### R7 第三轮实测：库持久化与增量核对机制（2026-11-13 00:17–00:35）

本轮改用**不依赖输入注入**的指标：文件系统 `LastAccessTime`、SQLite 数据库内容、进程 CPU。全部实验在 `foobaka-lab` 隔离副本中进行。

#### R7.1 先修正一个认知：曲目元数据在 `metadb.sqlite`（含全字段）

初次查询时我得到「`metadb` 表 1 行」的错误结论，原因是 `SELECT COUNT(*)` 恰好被 SQLite CLI 的多语句输出干扰。**严格重查后**：

| 文件 | 表 | 行数 | 内容 |
| --- | --- | --- | --- |
| **`profile\metadb.sqlite`** | **`metadb`** | **1,822** | **全部曲目，含全字段** |
| 同上 | `metadb_indexes` | 6 | 索引注册 |
| 同上 | 6 个 `metadb_index_*` | 均 0 | 索引数据表空（未启用对应插件） |
| `profile\library-v2.0\<GUID>\content.sqlite` | `files` / `media` | 2,449 / 1,821 | 库视图索引（路径树） |

**`metadb` 表结构**（15 列）：`name / info / infoBrowse / size / lastModified / infoBrowseTime / lastseen / created / attribs / attribsValid / playCount / dateAdded / firstPlayed / lastPlayed / rating`

**`name` 字段格式**：`0+file://<测试曲库>\xxx.flac`（`0` 是 subsong 序号，与 `playable_location` 的 `path + subsong` 设计一致）。

**`info` 字段是完整标签序列化**（实测解码一首 FLAC 的记录）：

```
[前 32 字节二进制元数据]
ALBUM\0 do you need me?\0
ARTIST\0 -Prey\0
DATE\0 2023\0
LYRICS\0 [by:TayTay美女]...（内嵌歌词全文，数 KB）\0
TITLE\0 do you need me?\0
TRACKNUMBER\0 1\0
bitrate\0 884\0
bitspersample\0 16\0
channels\0 2\0
codec\0 FLAC\0
cue_embedded\0 no\0
encoding\0 lossless\0
md5\0 C595FBACEF94A76D48FF8244D39A96ED\0
samplerate\0 44100\0
tool\0 reference libFLAC 1.3.2 20170101\0
```

**这直接验证了研究文档 L1 的「保留整表真实标签的就绪契约」**：`metadb` 缓存的不只是路径和 mtime，而是**完整标签 + 技术信息 + 内嵌歌词**。其中 `LYRICS` 字段可长达数 KB，正是研究文档 L2（`LargeFieldsConfig` 把歌词等长字段排除缓存）要处理的对象。

**规模核对**：`metadb` 1,822 条 ↔ 磁盘 1,822 个音频，完全对应。

**判定**：`metadb.sqlite` 是完整曲目元数据仓库；`content.sqlite` 是可从前者派生的库视图索引。「重建索引不读音频」正是因为它从 `metadb` 取数据。

#### R7.2 增量核对：mtime 被精确跟踪

改过 mtime 的文件在库中记录为：

| 来源 | 值 |
| --- | --- |
| `content.sqlite` 的 `files.timestamp` | `134071639660000000` |
| 磁盘文件 `.LastWriteTime.ToFileTimeUtc()` | `134071639660000000` |

**完全一致。**这证明 B 用 `lastModified`（FileTime）作为增量判断依据之一。

#### R7.3 热启动 vs 冷启动的文件读取量

用 `<测试曲库>` 下 1,500 个音频的 `LastAccessTime` 变化统计（该卷已启用 last-access 更新，`DisableLastAccess = 2 (System Managed, ENABLED)`）：

| 场景 | 读取音频数 | 说明 |
| --- | --- | --- |
| **热启动**（库完整） | **15 / 1500（1%）** | 只有少量被触碰 |
| **删除 v1 库后的「冷启动」** | **400 / 1500（26.7%）** | 连续读取索引 0–400，另加索引 949 一个 |
| **删除 v2 库后的真重建** | **0 / 1822** | 见 R7.4 |

**R7.3 中途的一个误判已纠正**：首次统计时我把「启动时刻」记在访问时间之后 7–9 秒，导致 1484 个「早于启动但不同于基线」的记录被误分类。修正时间线后确认热启动只读 15 个。

#### R7.4 关键发现：删除 v2 库后，B 在 12 秒内完整重建且**不重读音频**

**实验**：删除整个 `profile\library-v2.0\<GUID>\`（含 `content.sqlite`），启动 B。

| 时刻 | `content.sqlite` | 进程 CPU |
| --- | --- | --- |
| t=12 s | **581,632 B（已恢复原大小）** | 6.0 s |
| t=120 s | 581,632 B | 27.0 s |

**重建结果核对**：

| 指标 | 新库 | 备份的旧库 |
| --- | --- | --- |
| `files` 行数 | **2449** | 2449 |
| `media` 行数 | **1821** | 1821 |
| 首 2 条 media | `sample-cover.flac` / `1HXSX,wnorg17 - REVENGE...` | **完全相同** |
| 文件大小 | 581,632 B | 581,632 B |
| SHA-256 | `216E6803…` | `83FD613C…`（不同，SQLite 页布局差异） |

**同时**：全库 1,822 个音频的 `LastAccessTime` **没有任何一个晚于建库起点**（全库最大访问时间 00:25:19，建库起点 00:26:22）。

**结论**：

1. B 能在约 **12 秒**内从零重建 2,449 文件的库索引
2. 重建过程**完全不重新解码/读取音频文件**
3. 因此它必然是从 **`metadb.sqlite`（2.5 MB，含 name/size/lastModified/playCount/rating 全字段）** 或**文件系统元数据**快速生成索引

**这与研究文档 L1 的假设高度一致**：foobar2000 的「跨会话保留曲目信息」正是通过分层持久化实现——轻量元数据常驻 `metadb`，库视图索引 `content.sqlite` 可从前者低成本重建。

**对 SpMusic 的直接价值**：这是「持久化轻量标签快照 + 启动先复用」的现成参考实现。**重建索引不需要重读音频**，这一条把 L1 的实现成本估计显著拉低了。

#### R7.5 核心结论：「改一首是否只重读一首」——**是，且连读都不读**

**实验**（R7 系列的收尾实验）：

1. 修改 `<测试曲库>\sample-scan.flac`（全库排序索引 700 处）的 mtime 为新时间
2. 重启 B
3. 统计本次启动后所有音频的 `LastAccessTime`

**结果**：

| 观测项 | 值 |
| --- | --- |
| 启动后读取的音频文件数 | **0 / 1822** |
| 目标文件 `LastAccessTime` | `19:40:20.059`（旧值，**未被触碰**） |
| 库内 `files.timestamp`（目标） | `134389747045145533` |
| 目标文件新 mtime `.ToFileTimeUtc()` | `134389747045145533` |
| **是否一致** | **完全一致** |

**并进一步验证全库一致性**：

```
库内记录数 2449，含 timestamp 的 2448（1 条是内部记录）
抽样 5 个文件：库内 timestamp 与磁盘 mtime.ToFileTimeUtc() 全部一致
```

**判定：B 的增量核对完全基于文件系统 `stat` 元数据（mtime/size），不读取音频内容。**

这解释了 R7.4 的谜题——删除 `content.sqlite` 后能在 12 秒内重建 2,449 条索引且不读任何音频，因为它只需要 `stat` 遍历目录树，用 mtime 填入 `timestamp` 字段即可。

**对研究文档 L1 的直接印证与量化**：

| 研究文档 L1 的假设 | 本次实测 |
| --- | --- |
| 「跨会话保留曲目信息和修改时间」 | **确认**：`files.timestamp` 精确存储 FileTime |
| 「启动先复用，再按路径、大小、修改时间核对新增和变化项」 | **确认**：核对用 `stat`，不读内容 |
| 「保留整表真实标签的就绪契约」 | 未直接验证（标签内容是否在 `metadb` 中缓存需另测） |

**对 SpMusic 的实现启示**（成本显著低于原估计）：

1. **单曲变更只触发 O(1) 更新，且无需解码**——这是可实现的
2. **索引可低成本重建**——因为重建只需目录遍历 + mtime，不必重读音频。SpMusic 若采用同样分层（轻量 stat 快照 + 可重建索引），首次建库后的恢复成本极低
3. **`stat` 遍历不产生 LastAccessTime**，这是测量上的便利，也意味着「读了多少文件」不能靠 LastAccessTime 判断——判断「是否解码」必须换指标（如 CPU 时间、解码器调用）

#### R7.6 根目录 `library\`（v1）是纯遗留物——已实证

**实验**：把 `foobaka-lab\library\` 整个改名（相当于删除），启动 B。

| 观测 | 结果 |
| --- | --- |
| 进程是否正常启动 | **正常**（WS 168.6 MB） |
| v1 `library\` 是否被重新创建 | **不会**（`Test-Path` = False） |
| v2 `content.sqlite` 是否受损 | **未变化**（581,632 B，2449 files / 1821 media） |
| 面板是否正常渲染 | **正常**（16 个大子窗口） |

**判定**：根目录 `library\` 是 v1 格式的**纯遗留物**，运行期完全不使用、也不会重建。真正生效的是 `profile\library-v2.0\`。

**这解释了先前的一个困惑**：为什么我把根 `library\folders` 改成 `<测试曲库>` 后库视图仍然空白——因为那个配置根本不被读取。库根实际由 `profile\library-v2.0\folders` 决定。

#### R7.7 一个测量陷阱（记录备查）

`content.sqlite` 在被进程持有的状态下，`Get-Item` 报告的 `Length` 与 `[System.IO.File]::ReadAllBytes()` 的实际读取可能不一致（曾出现「显示 581,632 B 却读出 0 字节」）。**处置**：先 `Copy-Item` 到临时路径再读，或等进程退出。此类不一致曾被误读为「库是 0 字节」，已纠正。

同样，`sqlite3` CLI 执行 `SELECT COUNT(*) FROM metadb;` 时若混入其它输出，可能误读为「1 行」。**处置**：单语句查询并核对 `MIN(rowid)/MAX(rowid)`。

### R8 第四轮：封面机制的静态逆向（2026-11-13 00:38–）

输入注入不可用，改用纯静态分析。**不需要运行任何东西**，直接从明文 JS 读出完整实现。

#### R8.1 两套封面 API 与它们的差异（SMP 契约）

| API | 签名（SMP 文档） | 行为 |
| --- | --- | --- |
| `utils.GetAlbumArtV2(handle, art_id, need_stub)` | 返回 `GdiBitmap` | **同步阻塞**，直接返回位图 |
| `utils.GetAlbumArtAsync(window_id, handle, art_id, need_stub, only_embed, no_load)` | 返回 `void` | **异步**，结果经 `on_get_album_art_done(metadb, art_id, image, image_path)` 回调 |

SMP 文档明确写道：

> *Performance note: consider using `fb.GetAlbumArtAsync` or `fb.GetAlbumArtAsyncV2` **if there are a lot of images to load**.*

也就是说，**同步版有明确性能代价**。

#### R8.2 封面类型枚举与「自动选择」的实现

`AlbumArtId` 枚举（`Common.js:289` 与 `:360` 各定义一次，内容相同）：

```js
front : 0,   back : 1,   disc : 2,   icon : 3,   artist : 4
```

`theme_common.js:77` 另有一份**缺少 `artist`** 的版本（只有 front/back/disc/icon）——三处重复定义，其中一处不完整。

**「自动选择」= `ArtId == -1`**（`left.js:105` 初始值），实现为**依次尝试 5 种类型直到命中**：

```js
// left.js:1992-2005
if (ArtId == -1) {
    cover_img = utils.GetAlbumArtV2(metadb, 0);   // front
    if (cover_img == null) cover_img = utils.GetAlbumArtV2(metadb, 2);  // disc
    if (cover_img == null) cover_img = utils.GetAlbumArtV2(metadb, 4);  // artist
    if (cover_img == null) cover_img = utils.GetAlbumArtV2(metadb, 1);  // back
    if (cover_img == null) cover_img = utils.GetAlbumArtV2(metadb, 3);  // icon
} else {
    utils.GetAlbumArtAsync(window.ID, metadb, ArtId);
}
```

**优先级顺序**（实测自代码）：`front → disc → artist → back → icon`。

注意这与枚举顺序（front/back/disc/icon/artist）**不同**——是刻意的产品决策：优先用碟片图，最后才用封底和图标。

#### R8.3 一个真实的性能问题：默认路径走同步、最坏 5 次串行 I/O

**矛盾点**：默认值 `ArtId = -1` 走的是**同步**分支，即最坏情况 **5 次串行 `GetAlbumArtV2`**。而只要用户显式选择任一具体类型（`ArtId = 0..4`），走的就是**异步**分支。

也就是说：**默认配置是最慢的路径**。

单次切歌的同步 I/O 次数（左栏面板）：

| ArtId 设置 | 调用次数 | 方式 |
| --- | --- | --- |
| **`-1`（默认「自动选择」）** | **最多 5 次** | **同步阻塞** |
| `0..4`（指定类型） | 1 次 | 异步回调 |

此外 `cover\WSH_Controls.js:1357` 与 `pull\WSH_Controls.js:1200` 还用 `GetAlbumArtV2(metadb, ppt.wallpapermode)` 取壁纸用图，**也是同步**。

**用户可见后果**：切歌时左栏封面若走自动选择，且专辑没有 front/back 图，就要连续尝试 5 次磁盘查找才能确定「无图」。在小尺寸或无图专辑上，这会表现为**切歌卡顿**。

**缓解方式（已验证自代码，未运行验证）**：右键封面 → 封面类型 → 选任一具体类型（如「封面」），即从同步 5 次切到异步 1 次。

#### R8.4 封面尺寸与缩放策略

`left.js` 常量：

| 变量 | 值 | 用途 |
| --- | --- | --- |
| `CoverSize` | **360** | 封面绘制区域边长 |
| `cover_x` / `cover_y` | `tf_x` / `0` | 位置 |

`on_get_album_art_done`（`left.js:2033-2052`）的缩放逻辑：

```js
if (image) {
    if (image.Height >= image.Width) { this.size = image.Width / image.Height; ... }
    else { this.size = image.Height / image.Width; ... }
    cover_img = image.Resize(this.newWidth, this.newHeight);   // ← 未传第 3 参数
```

**SMP 契约**（`docs/js/foo_spider_monkey_panel.js`）：

```
@param {number=} [mode=0] See Flags.js > InterpolationMode
this.Resize = function (w, h, mode) { };
```

**默认 `mode = 0`**。而项目自己定义的 `InterpolationMode` 枚举（`Common.js:297-307`）中：

```js
Default : 0,   LowQuality : 1,   HighQuality : 2,
Bilinear : 3,  Bicubic : 4,      NearestNeighbor : 5,
HighQualityBilinear : 6,  HighQualityBicubic : 7
```

**同一文件内的三处 `Resize` 对照**：

| 行号 | 用途 | 插值参数 |
| --- | --- | --- |
| `left.js:2023` | 艺术家图（注释代码） | `HighQualityBilinear`（6） |
| `left.js:2065` | 艺术家图（注释代码） | `HighQualityBilinear`（6） |
| **`left.js:2045`** | **主封面（生效代码）** | **未传，即 `Default`（0）** |

**这是一处明确的不一致**：同一作者在注释掉的艺术家图逻辑里用了高质量插值，但**正在生效的主封面缩放用的是默认插值**。

**这与研究文档 L3 和项目既有 `hero-cover-sharpness-plan` 直接相关**：头图清晰度问题很可能部分源于这里——**不是源图不够清，而是缩放时未指定高质量插值**。

**证据强度**：代码事实（行号 + 契约）为【实证·产物】；「导致模糊」为【推断】，需实际截图对比验证（可用 `InterpolationMode` 改值前后对照）。

`cover\WSH_Controls.js:1380` 则用 `FormatWallpaper(tmp_img, cover_w, wh+2, 2, 0, 0, false, "", true)` 处理壁纸，走另一套格式化函数。

#### R8.5 与「嵌入式 vs 目录图」的判定

`left.js:2047` 有一行判定图源：

```js
image_path.slice(image_path.lastIndexOf(".") + 1) == fb.TitleFormat("$ext(%path%)").EvalWithMetadb(metadb)
    ? AlbumArtEmbedded = true : AlbumArtEmbedded = false;
```

**判据**：比较 `image_path` 的扩展名与曲目文件自身扩展名是否相同。相同 → 认为是**内嵌**图；不同 → 视为**目录图**。

**这是一个启发式判定，不是 API 直接告知的**。SMP 的回调只给 `image_path`（内嵌图时返回曲目文件路径）。

**潜在误判**：若目录图恰好与曲目同扩展名（如 `track.flac` 旁的 `cover.flac`，罕见但可能），会被误标为内嵌。反向，若内嵌图路径被判为外置，右键菜单「打开图像」的禁用逻辑（`left.js:2340-2341`）就会出错。

#### R8.6 封面类型菜单（用户可控项）

右键封面给出的选项（`left.js:2330-2337`）：

| 菜单项 | 内部值 | 实际 ArtId |
| --- | --- | --- |
| 自动选择 | 50 | **-1** |
| 封面 | 51 | 0 |
| 封底 | 52 | 1 |
| 碟片 | 53 | 2 |
| 图标 | 54 | 3 |
| 艺术家 | 55 | 4 |

映射关系：`ArtId = ret - 51`（`left.js:2437`）。

另外「内嵌图像」子菜单可对 front/back/disc/icon/artist 分别执行嵌入操作，并调用 foobar2000 内置上下文命令（`fb.RunContextCommand("标签/移除图像/艺术家")` 等）。

#### R8.7 列表页的封面缓存与限流（`list.js`）——一个可借鉴的设计

列表页的实现比左栏成熟得多，是一套**带三重守卫的按需加载 + 分组级缓存**。

##### 三重加载守卫（`list.js:768-777`）

```js
function getAlbumArt() {
    if (!showAlbumArt)   return;   // ① 用户关闭则不加载
    if (fastScrollActive) return;  // ② 快速滚动中不加载
    if (!listLength)      return;  // ③ 空列表不加载
```

② 是关键优化：**快速滚动时跳过封面加载**，避免滚动过程中触发大量 I/O。这正是研究文档 L3 所说的「滚动时不加载图片」策略的现成实现。

##### 分组级去重（`list.js:779-801`）

```js
for (var i = 0; i != maxRows; i++) {
    var ID = list[i + listStep[activeList]];
    var groupNr = ID.groupNr;
    if (ID.isGroupHeader) {
        if (groupNr != tempGroupNrOnGetAlbumArt) {
            if (!artArray[groupNr] && artArray[groupNr] !== null) {   // ← 三态判断
                utils.GetAlbumArtAsync(window.ID, ID.metadb, ArtId);
            }
        }
        tempGroupNrOnGetAlbumArt = groupNr;
    }
}
```

三个设计要点：

1. **按分组（专辑）而非按曲目请求**：同一专辑的多首歌只请求一次
2. **只对可见行**（`i + listStep[activeList]` 是当前视口偏移）请求，不预取
3. **三态缓存判定** `!artArray[groupNr] && artArray[groupNr] !== null`：
   - `undefined` → 未请求过 → 发起请求
   - `null` → 已请求但无图 → **不再重复请求**
   - 有值 → 已缓存

**第 3 点是关键**：用 `null` 作为「已确认无图」的负缓存标记，避免对无封面专辑反复重试。这是研究文档 L3「坏图恢复」议题的正确做法。

##### 回调中的分组回填（`list.js:807-853`）

```js
on_get_album_art_done(metadb, art_id, image, image_path) {
    ... 缩放 ...
    for (var i = 0; i != maxRows; i++) {
        var ID = list[i + listStep[activeList]];
        if (ID.isGroupHeader && (artArray[groupNr] !== null) && groupNr != tempGroupNr &&
            ID.metadb.Compare(metadb)) {        // ← 用 Compare 匹配
            artArray[groupNr] = image;
            repaintList();
        }
    }
}
```

用 `metadb.Compare()` 精确匹配回调对应的曲目，回填到对应分组并重绘。

##### 快速滚动的启停（`list.js:606/622/698`）

这是整套机制里**最值得借鉴的一处**，实现非常干净：

```js
// 按下 PageUp / PageDown 时
case VK_PRIOR:
    if (needsScrollbar) {
        fastScrollActive = true;        // ← 滚动开始
        onScrollStep(1, maxRows);       // PAGE UP
        ...
case VK_NEXT:
    if (needsScrollbar) {
        fastScrollActive = true;        // ← 滚动开始
        onScrollStep(-1, maxRows);      // PAGE DOWN

// 松键时
function on_key_up(vkey) {
    if (vkey == VK_PRIOR || vkey == VK_NEXT) {
        fastScrollActive = false;       // ← 滚动结束
        getAlbumArt();                  // ← 立即补加载
    }
}
```

**模式**：滚动期间跳过封面加载（`getAlbumArt` 直接 return），**松手后立即补一次**。这样：

- 滚动过程不受 I/O 拖累，保持顺滑
- 松手后封面立刻到位，用户无感

**这正是研究文档 L3「滚动时不加载、停下再加载」的直接实现**，且只用了 3 行代码。

##### 四个可借鉴的要点

| 做法 | 价值 | 代码位置 |
| --- | --- | --- |
| 快速滚动时跳过加载，松键补加载 | 避免滚动风暴引发 I/O 峰值 | `list.js:606/622/698` |
| 按专辑分组请求 | 同专辑只请求一次，天然去重 | `list.js:787` |
| `null` 负缓存 | 无图专辑不重复重试 | `list.js:789` |
| 只处理可见行 | 不预取，内存可控 | `list.js:779` |

##### 但仍有一处与左栏相同的问题

`list.js:824` 的 `image = image.Resize(newWidth, newHeight)` **同样未传插值模式**，与 `left.js:2045` 一致。**两个主要的封面渲染路径都没用高质量插值。**

#### R8.8 虚拟列表的实现方式（list.js）

列表不是真控件，而是**全量数据 + 视口偏移的手绘虚拟列表**：

| 变量 | 含义 | 来源 |
| --- | --- | --- |
| `list` | 全量条目数组（含组头与曲目） | 每次列表变化重建 |
| `listStep[activeList]` | 当前视口起始偏移 | 持久化于 `system.List Step` |
| `maxRows` | 视口可容纳行数，随窗口高度变化 | `on_size` 重算 |
| `rowsInGroup` | 每专辑展开行数（默认 8） | 持久化于 `user.Rows In Group` |
| `groupRowH` | 组头行高 = 25 | 常量 |

**绘制与加载都只处理 `[listStep, listStep + maxRows)` 区间**：

```js
var ID = list[i + listStep[activeList]];   // list.js:400/608/624/781/838/1223/1240
```

**关键设计**：`listStep` 被持久化（`window.SetProperty("system.List Step", ...)`），所以**重启后恢复滚动位置**。这与 `metadb` 保存播放统计是同一思路——把用户状态的每一层都持久化。

**代价**：每次列表内容变化（切播放列表、增删曲目）都要重建整个 `list` 数组。`listLength` 变化会触发 `resizeDone → getAlbumArt`。

#### R8.9 本节结论对研究文档的回应

| 研究文档条目 | 本次静态分析的答案 | 证据强度 |
| --- | --- | --- |
| L3「按需读取封面」 | **确认**，列表页有成熟实现（三重守卫 + 分组缓存 + 负缓存） | 实证·产物 |
| L3「滚动时不加载」 | **确认**：`fastScrollActive` 键按下置位、松键复位并补加载 | 实证·产物 |
| L3「坏图恢复」 | **确认**：`null` 负缓存，不重复请求 | 实证·产物 |
| 头图清晰度 | **找到可疑点**：主封面 `Resize` 未指定高质量插值（`left.js:2045`、`list.js:824` 两处都是） | 代码事实 + 待运行验证 |
| 「来源优先级」 | **已查明**：front → disc → artist → back → icon | 实证·产物 |
| 左栏性能 | **找到缺陷**：默认「自动选择」走同步串行，最坏 5 次 I/O | 代码事实 |
| L1「跨会话持久化」 | **额外发现**：连滚动位置都持久化（`system.List Step`） | 实证·产物 |

**证据分级**：R8 全部为【实证·产物】（行号 + 明文代码 + SMP 契约文档），**除注明外未运行验证**其实际影响。

B 的 `profile\library-v2.0\folders` 配置的曲库根是 `<测试曲库>\`：

| 项 | 数值 |
| --- | --- |
| 总文件 | 2,448 |
| 总大小 | 47.9 GB |
| 音频文件 | **1,822**（.flac 1358 / .mp3 457 / .m4a 5 / .wav 1 / .ogg 1） |
| 封面图片 | 624（.jpg） |

自然形成的真实语料，规模适合长列表与封面实验（任务卡要求「数百首即可起步」）。但**不是 §3 要求的受控夹具**——缺「已知 PCM 的可播放样本」「同专辑共享图/无图/多值标签」等设计项。后续需补受控小语料。

### R9 第五轮：音频链路与「音质增强」的真实构成（2026-11-13 00:49–）

对应研究文档 P2（ReplayGain）与 O1/O5（信号链、DSP、设备策略）。

#### R9.1 关键发现：B 默认**不启用任何 DSP**

| 项 | 值 |
| --- | --- |
| `profile\config.fb2k-dsp` | **4 字节**，hex `5B 0A 0A 5D` = `[\n\n]`（**空 JSON 数组**） |
| `profile\dsp-presets\` | **空目录** |
| 与原始样本对照 | 完全相同（4 字节，同一内容） |

**判定：B 出厂默认 DSP 链为空，不做任何 DSP 处理。**

这直接回答了研究文档 O1「报告实际信号链」的第一层：**默认路径上没有任何 DSP**。所谓「foobaka 音质更好」不来自 DSP。

#### R9.2 「进阶音质设置」实际改的是系统层，不是播放器

`【foobaka进阶音质设置】.bat` 提供 6 个选项，与音质相关的都作用于**操作系统**：

| 选项 | 实际操作 | 层级 |
| --- | --- | --- |
| 1. mmcss-trqf 模式 | `regedit` 写入 MMCSS 自定义任务 | **系统注册表** |
| 2. HPET | `bcdedit /set useplatformclock true` | **系统启动配置** |
| 3. WTR | 安装 `SetTimerResolutionService` 服务 | **系统服务** |
| 4. DSDTranscoder | 第三方 Install.bat | 组件安装 |
| 5. Realtek ASIO 驱动 | `Install.exe` | 驱动安装 |
| （IRQ，已注释） | `regedit` 写 IRQ 优先级 | 系统注册表 |

**B 的「音质卖点」本质是一组可选的系统级调优脚本**，不是播放器内部处理链。它们改变 Windows 的调度、时钟、定时器精度。

#### R9.3 核心机制：MMCSS 自定义任务类型（`mmcss-by-trqf.reg`）

该 reg 文件（UTF-16LE，744 B）新建一个 MMCSS 任务类别：

```
[HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Multimedia\SystemProfile\Tasks\foobaka]
"Scheduling Category" = "High"        // 高优先级调度类
"SFIO Priority"       = "High"        // 高 I/O 优先级
"Background Only"     = "False"       // 视为前台任务
"Priority"            = dword:8       // 线程优先级 8
"Clock Rate"          = dword:5       // 调度周期 5 × 100ns = 500 µs
"GPU Priority"        = dword:8
"Affinity"            = dword:0       // 不绑定核心
"Latency Sensitive"   = "True"        // 延迟敏感
```

**机制**：Windows MMCSS 通过注册表「任务类型」为音频线程提升调度优先级。内置类型有 `Audio`、`Pro Audio`、`Capture`、`Games`。**B 新建了自己的 `foobaka` 类型**，参数接近 `Pro Audio`；`Clock Rate = 5`（500 µs）比默认 Audio 类（10000 = 1 ms）更短，调度更频繁。

**两个重要特性**：

1. **不改变音质本身**——只降低「被抢占」概率，减少爆音/欠载
2. **需管理员权限，修改全局系统设置**

**与 SpMusic 对照**：SpMusic 的 `runtime.rs` 走 Rodio/CPAL 的 WASAPI 共享流，**没有申请 MMCSS 任务类型**。这是可借鉴点（对应研究文档 O4「消除爆音」）。

#### R9.4 收益的边界（未验证）

MMCSS 收益在**高负载或低延迟**下才明显；日常播放系统余地充足时差异可能不可闻。**不做录音比对无法断言**，标记为未验证。

#### R9.5 音频组件清单

| 组件 | 大小 | 架构 | 角色 |
| --- | --- | --- | --- |
| `foo_out_asio.dll` | 100,864 B | i386 | ASIO 输出 2.1.2 |
| `foo_out_asio+dsd.dll` | 334,848 B | i386 | ASIO+DSD 输出 0.1.6 |
| `foo_dsd_processor.dll` | 6,497,280 B | i386 | DSD 处理器 1.1.5 |
| `dsd_transcoder.dll` | 95,232 B | i386 | DSD 转码 |

全部 32 位，与内核一致。这些都是**可选输出组件**，默认仍走 WASAPI 共享混音；启用 ASIO 需用户手动配置。

#### R9.6 本节对研究文档的回应

| 条目 | 答案 | 证据强度 |
| --- | --- | --- |
| O1「实际信号链」 | **默认无 DSP**（`config.fb2k-dsp` = 空数组） | 实证（文件内容） |
| O5「按设备选择 DSP」 | 组件齐备但**默认不启用** | 实证 |
| O4「消除爆音」 | **系统级 MMCSS 调优**，非播放器内部 | 实证（reg + bat） |
| P2「ReplayGain」 | 未测（需播放与扫描）；`foo_rgscan.dll` 存在 | 未覆盖 |
| O6「独占输出」 | ASIO 组件随包，非默认 | 实证 |

**结论：B 的「音质」卖点主要是系统级调度调优，而非播放器内部 DSP。**这与「整合包」的产品定位一致——卖的是「调好的环境」，不是「更好的引擎」。

### R10 第六轮：CUE 分轨与 subsong 身份的实测（2026-11-13 01:57–02:10）

对应研究文档 P3（`playable_location = path + subsong`）。

#### R10.1 曲库过滤器：B 明确收录 CUE

`profile\library-v2.0\filters`（14 B）二进制解码：

```
hex: 01 00 00 00 | 2A | 05 00 00 00 | 2A 2E 43 55 45
     count=1        '*'   len=5        '*.CUE'
```

**B 的曲库扫描收录所有文件（`*`）+ 额外显式收录 `*.CUE`。**

对照：根目录 v1 `library\filters`（8 B）为空，佐证 v1 是遗留（见 R7.6）。

#### R10.2 实测方法（构造真实夹具）

用 B 自带的工具链构造：

```powershell
# 1) ffmpeg 生成 3 段不同音调的 WAV（440/554/659 Hz，各 5 秒）
ffmpeg -f lavfi -i "sine=frequency=440:duration=5" -ar 44100 -ac 2 tone_a.wav
# 2) ffmpeg 合并为 WAV（注意：B 自带 ffmpeg 无 flac 编码器）
ffmpeg -i a.wav -i b.wav -i c.wav -filter_complex "...concat=n=3..." merged.wav
# 3) B 自带 flac.exe 编码
flac -f --best -o album_whole.flac merged.wav
# 4) 写外部 CUE
# 5) metaflac 把 CUE 嵌入 FLAC
metaflac --import-cuesheet-from=album_whole.cue album_whole.flac
```

**一个附带发现**：B 自带的 `ffmpeg.exe` 编译参数含 **`--disable-encoders --enable-encoder='pcm*'`**——**只能编码 PCM，没有 flac/mp3 等编码器**。它只用于解码与转封装，不能当通用编码器用。

#### R10.3 关键结论：外部 CUE 不被展开，内嵌 CUE 才展开

| 场景 | metadb 记录 |
| --- | --- |
| 仅有 `album_whole.flac` + 外部 `album_whole.cue` | **1 条** `0+file://...album_whole.flac`，`cue_embedded` 为空 |
| **FLAC 内嵌 CUESHEET** | **3 条**：`1+...`、`2+...`、`3+...`，`cue_embedded = yes` |

**B（foobar2000 2.24.6）只展开内嵌的 CUESHEET，不解析外部 `.cue` 文件来生成分轨记录。**

这解释了一个常见困惑：把整轨 FLAC 配上外部 `.cue` 放进曲库，只有一个条目；必须把 CUE 嵌入 FLAC 才会出现分轨。

#### R10.4 subsong 记录的结构（实测全字段）

| 字段 | subsong=1 | subsong=2 | subsong=3 |
| --- | --- | --- | --- |
| `name` | `1+file://...\album_whole.flac` | `2+...` | `3+...` |
| `size` | 227457 | 227457 | 227457 |
| `lastModified` | `134389801194448391` | **相同** | **相同** |
| `playCount` / `rating` | 空 | 空 | 空 |
| `info.cue_embedded` | `yes` | `yes` | `yes` |
| `info.tracknumber` | （空） | （空） | （空） |
| `info.totaltracks` | （空） | （空） | （空） |
| **`info.referenced_offset`** | **无** | **`00:05:00`** | **`00:10:00`** |
| `info.md5` | `71EF045F...` | **相同** | **相同** |

**三条记录共享**：同一 `size`、同一 `lastModified`、同一 `md5`。

**三条记录独立**：各自的 `name` 前缀（subsong）、各自的 `referenced_offset`（起播位置）。

**这完全验证了研究文档 P3 的 `playable_location = path + subsong` 设计**：

- `path`（`file://<测试曲库>\_cue_test\album_whole.flac`）标识**媒体资源**
- `subsong`（1/2/3）标识**逻辑曲目**
- `referenced_offset`（`00:05:00` / `00:10:00`）记录该逻辑曲目在文件内的**起播位置**

#### R10.5 对 SpMusic 的实现启示

研究文档 P3 建议「区分媒体资源、逻辑曲目及播放范围、列表条目」。B 的实现给出了一个可直接对照的模型：

| B 的字段 | 对应 SpMusic 概念 | 说明 |
| --- | --- | --- |
| `name` 的 `file://` 部分 | **媒体资源** | 磁盘上的实际文件 |
| `name` 的 subsong 前缀 | **逻辑曲目** | 用于区分同文件内的不同曲目 |
| `info.referenced_offset` | **播放范围起点** | 该曲目从哪开始 |
| 播放列表条目 | **列表条目** | 可引用同一逻辑曲目多次 |

**关键设计点**：

1. **`md5` 三条相同**——说明 B 用文件级 md5 做完整性校验，不做分轨级校验
2. **`referenced_offset` 只在 subsong ≥ 2 时出现**——subsong=1 隐含从 0 开始
3. **`tracknumber` / `totaltracks` 为空**——即使 CUE 里有 TRACK 编号，B 也没把它们写进 `info` 的可读键。这说明 `info` 里的字段来自**文件标签**而非 CUE 解析结果

**第 3 点值得注意**：CUE 里的 `TITLE "Tone A"` 没有被写入 `info.TITLE`。B 只处理了**分轨边界**（offset），没有把 CUE 的曲目元数据合并进 `info`。

**这与 SpMusic 现有模型的关系**：SpMusic 已有 `cue.rs` 和 `chapters.rs` 的解析模型。如果要模仿 B，需要明确：

- 分轨**边界**来自 CUE/章节解析
- 分轨**元数据**（标题、艺术家）需要另行合并，B 没有做这件事

#### R10.6 一个操作性陷阱

**删除 `metadb` 记录不会触发重新识别**。我试过：

```sql
DELETE FROM metadb WHERE name LIKE '%_cue_test%';
```

重启后该文件**没有被重新加入**——库扫描基于 `content.sqlite` 的目录快照，不因 `metadb` 记录缺失而重扫。

**有效方式是修改文件 mtime**，触发增量核对（见 R7.5）。

#### R10.7 本轮对 P3 的结论

| P3 原假设 | 实测 |
| --- | --- |
| `playable_location` 使用路径 + `subsong` | **确认**：`name` 字段格式即 `subsong+file://path` |
| 输入服务枚举并独立访问子曲目 | **部分确认**：内嵌 CUESHEET 会展开为多条记录，各自有独立 offset |
| 同一分轨可在列表中有多个独立条目 | **未测**（需播放列表操作） |
| CUE 分轨的元数据合并 | **B 未做**：CUE 的 TITLE/PERFORMER 没写进 `info` |

**证据强度**：构建了真实夹具并观测到数据库变化，全部为【实证·产物】。

### R11 第七轮：搜索与自动播放列表的实现（2026-11-13 06:55–）

对应研究文档 L4（联动筛选）与 L5（保存搜索为自动播放列表）。

#### R11.1 L5 已完整实现：搜索即建自动播放列表

`Search.js:746-848` 的 `this.func(str)` 是搜索执行入口。核心逻辑：

```js
var pl_name = prefix + "搜索 [ " + str + " ] " + "结果";

// 先删除所有名字含"搜索"的旧列表（防脚本中断残留多条）
for (var i = plman.PlaylistCount - 1; i >= 0; i--) {
    if (plman.GetPlaylistName(i).indexOf("搜索") !== -1) {
        plman.RemovePlaylist(i);
    }
}

switch (this.TagSearch) {          // 构造查询语句
case 0: str_tag = "%artist% %album% %title% HAS " + str; break;   // 标准
case 1: str_tag = "" + str; break;                                // 全字段（原样）
case 2: str_tag = "%artist% HAS " + str; break;
case 3: str_tag = "%album% HAS " + str; break;
case 4: str_tag = "%album artist% HAS " + str; break;
case 5: str_tag = "%title% HAS " + str; break;
case 6: str_tag = "%genre% HAS " + str; break;
case 7: str_tag = "%date% HAS " + str; break;
case 8: str_tag = "%_filename% HAS " + str; break;
case 9: str_tag = "%rating% HAS " + str; break;
case 10: str_tag = "%directoryname% HAS " + str; break;
}

var last_id = plman.PlaylistCount;
if (this.AutoPlaylist) {
    plman.CreateAutoPlaylist(last_id, pl_name, str_tag);       // ← 直接建自动列表
} else {
    plman.CreateAutoPlaylist(last_id, "&tmp", str_tag);        // ← 先建临时的
    plman.DuplicatePlaylist(last_id, pl_name);                 // ← 复制成静态列表
    plman.RemovePlaylist(last_id);                             // ← 删掉临时的
}
plman.ActivePlaylist = last_id;
```

#### R11.2 一个值得借鉴的「动态→静态」转换技巧

`AutoPlaylist = false` 分支的三步走非常巧妙：

```
CreateAutoPlaylist(name="&tmp")  →  DuplicatePlaylist(新名字)  →  RemovePlaylist(临时)
```

**目的**：把「按查询条件动态生成」的结果**固化成静态播放列表**，此后不再随曲库变化更新。

这是研究文档 L5 提到的「明确动态结果变化与当前队列的关系，静态 M3U8 继续表达曲目引用」的一个现成实现方案——**同一个查询既能产出动态列表，也能一键固化为静态列表**，用户自己选。

#### R11.3 搜索范围：11 种字段，可切换

`window.SetProperty("Search.Tag", myinputbox.TagSearch = i)` —— 搜索范围是**面板级持久属性**。

| 索引 | 名称 | 生成的查询 |
| --- | --- | --- |
| 0 | 标准 | `%artist% %album% %title% HAS <str>` |
| 1 | 全字段 | `<str>`（原样，交给 foobar 解析） |
| 2 | 艺术家 | `%artist% HAS <str>` |
| 3 | 专辑 | `%album% HAS <str>` |
| 4 | 专辑艺术家 | `%album artist% HAS <str>` |
| 5 | 标题 | `%title% HAS <str>` |
| 6 | 流派 | `%genre% HAS <str>` |
| 7 | 年份 | `%date% HAS <str>` |
| 8 | 文件名 | `%_filename% HAS <str>` |
| 9 | 评分 | `%rating% HAS <str>` |
| 10 | 目录 | `%directoryname% HAS <str>` |

**关键观察**：所有字段搜索都用 **`HAS`** 操作符（子串匹配），**没有** `IS`（精确）、`GREATER`（比较）、布尔组合（`AND`/`OR`/`NOT`）。

**这意味着 B 的搜索是「单一字段 + 子串」模型**，做不到「四星以上 AND 最近未播放」这类组合查询——除非用户选「全字段」模式手写 foobar 查询语法。

**这正是研究文档 L5 要解决的问题**：「将多字段搜索和固定规则收敛为同一组字段、条件和排序」。**B 没有解决它**，只是把 foobar 原生的查询语法暴露给用户手写。

#### R11.4 搜索的触发方式

| 触发点 | 位置 | 行为 |
| --- | --- | --- |
| 点击搜索范围标签按钮 | `left.js:986-993` | 切换范围并**立即执行搜索** |
| 点击搜索按钮（放大镜） | `Search.js:312-315` | 用当前文本执行 |
| 输入框失去焦点且文本改变 | `Search.js:150-158`（`Close`） | 执行搜索并 Reload |

**没有 Enter 键直接触发搜索**（`on_char` 里只处理了 Ctrl+A/C/V/X/Z 与字符输入）。

#### R11.5 L4 联动筛选：B **没有实现**（已核实）

研究文档 L4 描述的是 Facets/ReFacets 式**多维联动筛选**（流派 → 年代 → 艺术家逐层缩小，显示命中数）。

我在 B 的主题中做了全局搜索：

| 搜索项 | 结果 |
| --- | --- |
| `ShowLibrarySearchUI` | **无** |
| `SearchFilter` / `mediaLibrarySearch` | **无** |
| 多维联动逻辑 / 命中数显示 | **无** |
| `createGenrePopupMenu` | **有**，但**不是筛选器** |

**`createGenrePopupMenu` 的真实用途**（读了完整实现，`theme_common.js:157-220`）：

它构建的是一个**批量修改流派标签的弹出菜单**，配套函数 `SetGenre()` 执行：

```js
plist_items.UpdateFileInfoSimple("GENRE", genreArray[GenreNumber][0]);
```

即「把选中曲目的流派批量改成 X」。**这是标签编辑工具，不是筛选 UI。**

顺带发现该函数里有**硬编码的作者开发机路径**：

```js
// theme_common.js:169
var firstFilePath = firstFile.Path.replace("D:\\Musique\\Tout\\", "");
```

`D:\Musique\Tout\` 是原作者（法语环境）的音乐目录。发布版没清理——这与前面发现的 `F:\同步资源库\...`、`I:\` 视频路径是同一类遗留问题。

**最终判定：L4 多维联动筛选在 B 中完全未实现。**B 的「筛选」只是「选择搜索字段 + 输入文字」的单维形态。

#### R11.6 本轮对 L4/L5 的结论

| 条目 | 答案 | 证据强度 |
| --- | --- | --- |
| L5「保存搜索为自动播放列表」 | **B 已实现**，且提供动态/静态两种模式 | 实证（代码 + 行号） |
| L5「多字段布尔组合查询」 | **未实现**：仅 `HAS` 子串，组合需用户手写 foobar 语法 | 实证 |
| L4「联动筛选」 | **未实现**：全局搜索无 Facets 式逻辑 | 实证（含 `createGenrePopupMenu` 已核实为标签编辑器） |
| L4「命中数显示」 | **未实现** | 实证 |

**对 SpMusic 的价值**：

- L5 的**动态→静态固化技巧**可直接借鉴（三行 API 调用）
- L5 的**多字段布尔组合**是 B 的空白，SpMusic 若能做就是明确超越
- L4 的**联动筛选**在 B 中完全空缺，SpMusic 参照 Facets 设计即可领先

运行 B 会**改写自身目录内的 profile**。本轮做了前后比对与恢复。
### R12 第八轮：DSP 组件与重采样能力（2026-11-13 07:09–）

对应研究文档 O2（PCM 精度）与 O3（重采样）。

用 REA + 直接字符串扫描分析 `components\foo_dsp_std.dll`（424,960 B，x86，781 个函数）。

#### R12.1 先确认组件身份：官方原件

DLL 内嵌 PDB 路径：

```
D:\Sources\foobar2000-2.24\foobar2000\Release\foo_dsp_std.pdb
```

**这是 foobar2000 2.24 官方源码的 Release 构建产物**，不是 foobaka 自制。所以这里的能力就是**原版 foobar2000 的能力**，不是改版增强。

#### R12.2 「标准 DSP 组」包含的全部效果

从 DLL 字符串提取（中文为简体版本）：

| 类别 | 项 |
| --- | --- |
| **重采样** | 重采样 (dBpoweramp/SSRC)、重采样 (RetroArch) |
| **声道处理** | 转换单声道为立体声、转换立体声为 4 声道、缩混声道为单声道、缩混声道为立体声、反转立体声声道、移动立体声为后置声道、上混为 5.1、上混为 7.1 |
| **动态** | 高级限幅器（由 MTRH 编写）、硬 -6dB 限幅器 |
| **交叉反馈** | Meier 交叉反馈（Meier Crossfeed） |
| **渐变** | 交叉渐变器（Crossfader） |
| **其他** | 跳过静音区域 |

#### R12.3 关键发现：两套重采样器，且带明确的质量档位

**RetroArch 重采样器**（`(c) 2010-2018 The RetroArch team`）提供 **5 档正弦插值**：

| 档位 | 描述 | 标称信噪比 |
| --- | --- | --- |
| 最低 | 极速正弦插值 | **约 40 dB** |
| 低 | 更快正弦插值 | 约 55 dB |
| 正常 | 快速正弦插值 | 约 70 dB |
| 高 | 高品质正弦插值 | **约 110 dB** |
| 最高 | 最高品质正弦插值 | **约 140 dB** |

质量映射：`最低 / 低 / 正常 / 高 / 最高`。

**dBpoweramp SSRC** 重采样器：另一套独立实现，字符串中标为 `重采样 (dBpoweramp/SSRC)`。

**这直接回答了研究文档 O3**：foobar2000 2.24 内置了**两种高质量重采样器**，并给出**可量化的信噪比档位**（40–140 dB）。

#### R12.4 与研究文档 O3 的对照

研究文档 O3 原文：

> foobar2000 2.26 引入 Speex 和 ARDFTSRC，2.26.2 按质量档选择。锁定的 Rodio 0.19.0 在源与混音器采样率不同时使用线性插值。

本次实测补充了一个重要事实：**在 2.26 之前（2.24），foobar2000 就已经有 SSRC 与 RetroArch 两套高质量重采样器**。2.26 新增的是 Speex 和 ARDFTSRC。

| 版本 | 可用重采样器 |
| --- | --- |
| **2.24（B 的内核）** | **SSRC、RetroArch 正弦插值（5 档）** |
| 2.26+（A 的内核） | 上述 + Speex + ARDFTSRC |

**关键数值对比**：

| 实现 | 质量 | 说明 |
| --- | --- | --- |
| **Rodio 0.19.0（SpMusic 现用）** | **线性插值** | 无信噪比参数，仅在两采样率不同时启用 |
| foobar2000 SSRC | 未标数值 | dBpoweramp 的成熟实现 |
| foobar2000 RetroArch | **40–140 dB 可选** | 5 档 |

**线性插值的信噪比通常远低于 40 dB**（高频段尤甚）。这是 SpMusic 与 foobar2000 在重采样质量上的**数量级差距**。

#### R12.5 重要限定：这些 DSP 默认不启用

R9 已确认 `config.fb2k-dsp` 是空数组 `[]`，即 **B 出厂默认不启用任何 DSP**。

所以上面的能力是**「可选能力」**，用户需手动添加 DSP 才会生效。默认播放路径仍依赖：

- 源采样率 == 设备采样率 → **直通，无重采样**
- 源采样率 ≠ 设备采样率 → 由 **Windows 共享混音**或 **输出组件**处理

**这意味着**：「foobar2000 有高质量重采样」是**能力声明**，不是**默认行为**。这一点在对比时极易误读。

#### R12.6 对研究文档 O2 的说明（已由 R12.8 补充完成）

`foo_dsp_std.dll` 中**没有**位深转换或 dither 的标识。但进一步分析发现 dither 不在 DSP 组件里，而在**转换器**中——详见 R12.8。

#### R12.7 本节结论

| 条目 | 答案 | 证据强度 |
| --- | --- | --- |
| O3「foobar2000 的重采样实现」 | **SSRC + RetroArch（5 档，40–140 dB）** | 实证（DLL 字符串 + 档位表） |
| O3「Rodio 线性插值的差距」 | **数量级差距**（线性 vs 40–140 dB） | 实证 + 合理推断 |
| O3「默认是否启用」 | **不启用**（DSP 链为空） | 实证（R9） |
| O2「PCM 位深与 dither」 | **播放链无 dither；dither 仅在转换器** | 实证（R12.8） |
| O2「输出位深选项」 | **16/18/20/24/32 位 + 32/64 位浮点 + DSD** | 实证（ASIO 组件字符串） |

#### R12.8 补充：O2（位深与 dither）也已查明

对三个组件做字符串级分析：

| 组件 | dither 字符串 | 归属 |
| --- | --- | --- |
| `foo_converter.dll` | `抖动(总是)`、`抖动(自动)` | **文件转换**输出选项 |
| `foo_ui_std.dll` | `转换为整数, 抖动`（与`高优先级/缓冲整个文件/预热/线程`同处） | **转换器设置页** |
| **`foo_out_asio.dll`** | **无 dither** | **播放输出** |
| `foo_out_asio+dsd.dll` | 无 dither | 播放输出 |

**ASIO 输出组件的完整位深选项**（实测）：

```
16-位、18-位、20-位、24-位、32-位
32-位浮点、64-位浮点
DSD
```

**结论：foobar2000 的播放链不做 dither，dither 只在转换文件时显式提供。**

这与研究文档 O2 的建议一致（「Dither 只在降低整数位深的场景单独评估」）。

**对 SpMusic 的关键区分**（三个不同的精度问题，不能混为一谈）：

| 问题 | 含义 | foobar2000 | SpMusic 当前 |
| --- | --- | --- | --- |
| **内部精度** | 解码后到输出前的处理位深 | 有 32/64 浮点输出选项，内部精度未直接验证 | **解码后即降 i16** |
| **输出量化** | 提交给设备的位深 | 与设备/组件协商（16–64 位可选） | 跟随系统默认 |
| **dither** | 降位深时加噪声 | 仅转换时提供 | 未见 |

**SpMusic 的问题在「内部精度」这一层**：`SampleBuffer<i16>` 意味着下混、音量、DSP 全在 i16 上进行。foobar2000 至少提供了浮点输出的可能。

**证据强度**：实证（字符串 + 选项枚举）。「foobar2000 内部是否全程浮点」未反汇编验证。

### R13 第九轮：格式兼容与失败阶段分类（2026-11-13 07:19–）

对应研究文档 P4（把历史故障变成格式兼容回归）。

分析 `components\foo_input_std.dll`（1,903,104 B）的字符串层，提取错误分类与解码器清单。

#### R13.1 解码器清单（30+ 种，单个组件内）

| 类别 | 解码器 |
| --- | --- |
| 无损 | foobar2000 FLAC / WavPack / Musepack / AIFF / WAV |
| 有损 | foobar2000 MPEG / Raw AAC / WMA / WMA 流 |
| 容器 | foobar2000 MPEG TS / HLS |
| 光盘 | foobar2000 CDDA / Disc 解码器 |
| 合成 | 静音解码器 / 曲线波解码器 / Sweep Decoder / Tone Decoder |
| 桥接 | **FFmpeg Decoders / FFmpeg DTS / FFmpeg TAK** |

**关键观察**：`foo_input_std.dll` **内嵌了 FFmpeg** 作为部分格式的后备（`FFmpeg 解码器`、`FFmpeg DTS Decoder`、`FFmpeg TAK Decoder`）。

这对应研究文档 P4 与仓库既有的「decoder fallback」问题——**foobar2000 的做法是：主解码器 + FFmpeg 后备，同一个组件内**。

#### R13.2 失败阶段分类（实测到的错误串）

研究文档 P4 要求「区分容器探测、完整解码、时长、有效采样、seek 和输出失败」。B 的错误串**恰好按这些阶段分类**：

**① 容器/格式探测阶段**

- `不支持的格式或文件损坏`
- `不支持的文件格式`
- `文件格式错误`
- `非 FLAC 文件`
- `内部错误(媒体类型不是音频)`
- `流同步失败`
- `流解析器内部错误`

**② 结构/元数据阶段**

- `获取文件信息失败`
- `从文件读取信息错误`
- `缺少 FLAC 流信息`
- `元数据与 FLAC 格式不兼容`
- `发现格式错误或截断的块位于 <偏移>`
- `表明的 RIFF 大小超过实际文件大小`
- `图片对于 FLAC 格式过大`

**③ 完整解码阶段**

- `解码错误` / `解码失败`
- `解码器产生无效数据块`
- `损坏的 FLAC 流`
- `文件已损坏(CRC 不匹配)`
- `文件似乎被截断` / `被截断为 <n>`
- `连续错误太多` ← **关键：有错误计数器，超限才放弃**

**④ 定位/seek 阶段**

- `流定位错误`
- `定位偏移超出范围`
- `定位表已添加` / `定位表已修正为 <n>`
- `快速定位点不存在`
- `无法创建定位表`
- `修正 FLAC 定位表` / `正在修正 FLAC 定位表`
- `Fix FLAC seek table`（独立工具）
- `No FLAC seektable present`

**⑤ 采样参数阶段**

- `无法确定采样率`
- `无法确定声道数量`
- `无效声道数量`
- `异常采样格式`

**⑥ 输出/写回阶段**

- `文件无法更改标签` / `文件无法更新`
- `内嵌图像编辑失败` / `不支持的内嵌图像项目`
- `访问失败` / `设备错误`

#### R13.3 三个可直接借鉴的设计

**设计 1：错误计数器 `连续错误太多`**

不是「遇到第一个错误就失败」，而是**累计连续错误，超阈值才放弃**。这能让「局部损坏的流」继续解码出可听部分。

**对 SpMusic 的价值**：当前若遇解码错误直接失败，可改为「容忍 N 个连续错误后放弃」，提升坏文件的可听性。

**设计 2：seek 表的自动修复**

`定位表已添加`、`定位表已修正为 <n>`、`正在修正 FLAC 定位表`——说明 foobar2000 **会主动修复缺失或错误的 FLAC seektable**，而不是报错让用户去找工具。

`No FLAC seektable present` 是**警告**而非**错误**——文件仍可完整解码，只是 seek 慢。

**对 SpMusic 的价值**：这正是研究文档 P4 提到的「FLAC 提前 EOF」类问题的正确处置方式——**降级而非失败**。

**设计 3：「正在跳过」「正在重试」的存在**

说明有**恢复机制**，不是一次失败就终止。

#### R13.4 与 P4 历史故障的对照

研究文档 P4 列出的具体故障：

| P4 提到的故障 | B 中的对应处理 |
| --- | --- |
| FLAC 提前 EOF | `文件似乎被截断`、`被截断为 <n>`、`连续错误太多`（容忍后继续） |
| 异常 WAV chunk | `表明的 RIFF 大小超过实际文件大小`、`发现格式错误或截断的块位于 <偏移>` |
| 损坏 MP4 gapless 标签 | 未找到专门串（可能在 FFmpeg 层） |
| HE-AAC 延迟补偿 | 未找到专门串（可能在 FFmpeg 层） |

**关键发现**：B 把「文件损坏」细分为**可恢复**与**不可恢复**两类，并给出**位置信息**（`位于 <偏移>`）。这是可诊断性的正确做法。

#### R13.5 对 SpMusic 的启示

研究文档 P4 建议「区分容器探测、完整解码、时长、有效采样、seek 和输出失败，将失败阶段写入诊断」。

**B 的错误串几乎逐条对应这些阶段**，可直接作为 SpMusic 错误码的分类参考。

当前 SpMusic 已有 `src-tauri/src/audio/error.rs`。对照后可见的差距：

| 阶段 | B 有专门错误 | 建议 |
| --- | --- | --- |
| 容器探测 | 是（多种） | SpMusic 需区分「格式不支持」与「文件损坏」 |
| 解码 | 是（含 CRC、截断、连续错误） | 需增加「连续错误计数」 |
| 定位 | 是（含 seektable 修复） | 需增加 seektable 缺失的**降级**处理 |
| 采样参数 | 是 | 需区分「无法确定」与「无效」 |

**证据强度**：实证（字符串枚举与分类）。**具体错误码的数值映射未验证**（需反汇编）。

### R14 第十轮：ESLyric 空闲 CPU 缺陷的代码级根因（2026-11-13 07:20–）

R6.4 只把缺陷定位到组件级。本轮做到**线程级 + 代码级**。

#### R14.1 组件的渲染架构

`foo_uie_eslyric.dll`（4,548,096 B，x86）的字符串揭示了架构：

| 字符串 | 含义 |
| --- | --- |
| **`ESLRenderThread`** | **独立渲染线程名** |
| `ThreadedRendering`、`IThreadedThreadingCallback` | 线程化渲染框架 |
| `DirectRenderer`、`DWriteRendererImpl`、`DirectRenderer::CreateDeviceContext` | **Direct2D/DirectWrite 渲染** |
| `BufferedPaintRenderAnimation`、`BeginBufferedAnimation` | Windows 缓冲动画 API |
| `MsgRenderFramePerSecondsChanged` | **帧率消息**（可动态改） |
| `CreateTimerQueueTimer` | 定时器队列 |
| `display.fps`、`renderer.lyric.transition.duration.*` | 帧率与动画时长配置 |

源码路径：`E:\src\foobar2000\foo_uie_eslyric\src\styled_text_renderer.cpp`

**判定：ESLyric 用独立的 `ESLRenderThread` 驱动 Direct2D 渲染，并用计时器队列控制帧率。**

#### R14.2 决定性实测：组件带来 99 个额外线程

在**空闲、未播放**状态下对比（窗口均最小化，观测窗口 12 秒）：

| 指标 | **有 ESLyric** | **无 ESLyric** | 差异 |
| --- | --- | --- | --- |
| **线程总数** | **133** | **34** | **+99 个线程** |
| 12 s 活跃线程 CPU 合计 | **1.38 s** | **0.16 s** | **8.6 倍** |
| 主要消耗线程 | `Tid 20948`（1.00 s）+ `Tid 11460`（0.375 s） | 两个线程各 0.078 s | — |

**全部为 `Wait` 状态但被频繁唤醒**——典型的高频定时器模式，不是死循环（死循环会是 `Running`）。

#### R14.3 双向验证

| 步骤 | 线程数 | 12 s CPU |
| --- | --- | --- |
| 有 ESLyric | 133 | 1.38 s |
| 移走 ESLyric | **34** | **0.16 s** |
| **恢复 ESLyric** | **131** | **1.08 s** |

**线程数在 34 ↔ 131–133 之间切换，CPU 在 0.16 s ↔ 1.08–1.38 s 之间切换，双向可复现。**

#### R14.4 根因判定

**ESLyric 在空闲时仍维持一个高频率的渲染线程 + 计时器队列，即使没有任何内容需要绘制。**

证据链：
1. 存在专用渲染线程 `ESLRenderThread`
2. 使用 `CreateTimerQueueTimer` 驱动
3. 使用 `BufferedPaintRenderAnimation`（持续动画）
4. 配置项 `display.fps` 表明有固定帧率目标
5. 空闲时线程仍被唤醒（1.38 s / 12 s ≈ 11.5% 单核）
6. 移走组件后线程消失、CPU 降 8.6 倍

**99 个额外线程**这个数字本身也值得注意——远超「一个渲染线程」的合理数量，说明它按某种粒度（可能是每个面板或每个渲染对象）创建线程，存在**线程爆炸**问题。

#### R14.5 为什么这构成缺陷

| 维度 | 说明 |
| --- | --- |
| **无内容仍绘制** | 无歌词、未播放时仍按 `display.fps` 刷新 |
| **线程成本** | 99 个线程占内核对象与栈空间（每线程默认 1 MB 保留） |
| **用户不可见** | 界面上完全看不出空闲时在被占用 8–18% 单核 |
| **无法自然停止** | 需手动禁用组件或在设置里降低 fps |

#### R14.6 对 SpMusic 的启示（补充候选 6）

B 的反面教材完整了：

1. **渲染循环必须有「无事即停」的判据**——不是按固定 fps 空转
2. **渲染线程数量应受控**——99 个线程不是合理设计
3. **窗口最小化 / 无内容时应真正暂停**，而非仅减少绘制

**可量化验收**（补充到候选 6）：
- 空闲 60 s：CPU 增量 < 0.5 s
- 线程总数：空闲时不应随组件数量线性增长
- 最小化后：渲染线程应挂起（可用线程状态验证）

#### R14.7 未完成

- 未能反汇编 `ESLRenderThread` 的循环体（Ghidra 分析 4.5 MB DLL 超时，`search_strings` 请求 timeout）
- 未能确认 99 个线程的具体分配粒度
- 未能验证调整 `display.fps` 后的实际降幅（需 UI 操作）

**证据强度**：线程数与 CPU 的双向实测为【实证】；「渲染线程空转」为【推断】（基于字符串 + 线程行为特征，未读循环体）。

### R15 第十一轮：`foobaka.exe` 的真实身份（2026-11-13 07:30–）

这是全项目**唯一完全未知的二进制**（1,218,048 B，无版本资源）。本轮彻底查明。

#### R15.1 异常特征

| 项 | 值 | 异常点 |
| --- | --- | --- |
| PE 架构 | **x64（0x8664）** | **与 x86 内核不符** |
| 编译时间 | **2021-05-25** | 早于 foobaka 1.7.12（2025-08）4 年 |
| Linker | 14.28 | 早于内核的 14.51 |
| 整体熵 | **7.66 bits/byte** | 强压缩 |

#### R15.2 段表暴露真相

| 段 | VSize | RawSize | 占比 |
| --- | --- | --- | --- |
| `.text`（代码） | 0xE5C（3,676 B） | 4,096 | **0.3%** |
| `.rdata` | 0xF2A | 4,096 | 0.3% |
| `.data` | 0x648 | 512 | — |
| `.pdata` | 0x180 | 512 | — |
| **`.rsrc`（资源）** | **0x126B71（1,205,617 B）** | 1,206,272 | **99.0%** |
| `.reloc` | 0x2C | 512 | — |

**代码段只有 3.6 KB，资源段占 99%。**这不是可执行程序，是资源容器。

#### R15.3 解包后的完整内容

用 7-Zip 解出 `.rsrc`，共 17 个资源：

| 资源 | 大小 | 类型 |
| --- | --- | --- |
| 1 | 381 B | **应用清单 XML**（`asInvoker`、`uiAccess=false`） |
| **2** | **303,331 B** | **PNG 512×512，32bpp ARGB** |
| **3** | **95,103 B** | **PNG 256×256，32bpp ARGB** |
| 101 | 216 B | ICO 组资源 |
| 4–15 | 67,646 → 1,150 B | ICO：**128/96/80/72/64/60/48/40/32/24/20/16** |

**这是一套完整的 Windows 应用图标规格集**（16 px 到 512 px，含 PNG 压缩大图标）。

图标内容：金色圆环 + 五线谱音符 + 蓝发动漫角色 + 中央发光的 **"MIX"** 字样。

#### R15.4 判定

**`foobaka.exe` 是一个纯图标资源容器（icon carrier），没有可执行逻辑。**

用途推断：配合 `foobar2000 Shell Associations Updater.exe`，把系统关联图标替换成 foobaka 品牌图标。这与 readme 提到的第二个批处理「【2、清除图标缓存并重启资源管理器】」完全对应——**换完图标需清缓存**。

**为什么是 x64 且编译于 2021**：它很可能来自某个通用的「图标替换工具」模板（x64 编译、资源段塞图标），而非 foobaka 作者自己写代码编译。这也解释了为何它**没有版本资源**。

#### R15.5 结论的不确定性说明

- **未运行验证**：没有执行 `foobaka.exe`，因此「它是图标容器」是基于**结构证据**（99% 资源、3.6 KB 代码、完整图标集）的**高置信推断**，不是运行观测。
- **未反汇编 3.6 KB 代码**：那段代码可能包含「复制自身图标到其他 exe」的极小逻辑，但规模不足以做任何复杂操作。
- **MZ/PE 出现 22/21 次**：是 ICO 文件内嵌的位图数据巧合，不是内嵌其他 PE。

**证据强度**：结构分析【实证】；用途【高置信推断】。

#### R15.6 对 SpMusic 的意义

**无直接技术借鉴**。但有一条方法论价值：

> **「未知二进制」未必是威胁或复杂逻辑。**通过段表占比（99% 资源）+ 熵值 + 资源解包，可以在**不执行、不反汇编**的前提下确定其性质。

这与之前 `version.txt` 的教训相反：那次是**过度信任静态文本**，这次是**用结构证据消除对未知的恐惧**。
### R16 第十二轮：Columns UI 的布局与筛选能力（2026-11-13 07:31–）

**本轮推翻了 R11 关于 L4 的结论。**

#### R16.1 Columns UI 是完整的布局框架

`foo_ui_columns.dll`（3,923,456 B，x86）的 `cui::` 命名空间提供：

| 类别 | 组件 |
| --- | --- |
| **分割器** | `Horizontal splitter`、`Vertical splitter`、`Tab stack`、`Playlist tabs` |
| **面板** | `Filter`、`Artwork view`、`Item details`、`Item properties`、`Playlist switcher`、`mpv`、`Spider Monkey Panel` |
| **工具栏** | `Buttons`、`Menu`、`Seekbar`、`Volume`、`Playback order`、**`Filter search`**、`Output device`、`Output format`、**`ReplayGain mode`**、`DSP preset`、`Audio track` |
| **播放列表视图** | `Playlist view` |
| **可视化** | `Spectrum analyser` |

布局文件格式：`.fcl`（Columns UI Layout）；主题：`.fth`。

#### R16.2 修正：B **确实使用 Filter panel**（推翻 R11 结论）

R11 中我在**主题 JS** 里搜不到联动筛选，据此判定「L4 未实现」。**这个结论是错的。**

运行期 `profile\features.log` 明确记录 B 注册了：

```
+分栏用户界面扩展: Panels/Filter
+分栏用户界面扩展: Toolbars/Filter search
+参数选项页面: 显示/Columns UI/Filters
+参数选项页面: 工具/Track Info Filters
```

**`Filter` 面板是 `foo_ui_columns` 的原生功能，不在主题 JS 里**——所以我搜错了地方。

#### R16.3 Filter panel 的字段配置（来自 `三页面.fcl`）

布局文件中 `Filter panel fields` 的配置：

| 列 | 字段 | 源表达式 |
| --- | --- | --- |
| 1 | **Genre** | `Genre` |
| 2 | **Artist** | **`Album Artist;Artist`**（多值） |
| 3 | **Album** | `Album` |

**这是三级联动的 Facets 式筛选**：Genre → Artist → Album，且 Artist 列映射了 `Album Artist;Artist` 两个字段（支持多值）。

`Filter search favourites` 也存在——可保存常用筛选。

#### R16.4 为什么实际界面没看到独立筛选区

当前生效布局的窗口结构（实测）只有：

| 区域 | 尺寸 |
| --- | --- |
| 左栏 | 360×629 |
| 中栏（列表） | 590×629 |
| 右栏 | 400×629 |
| 底栏 | 1352×76 |

**没有独立的 Filter 面板区域。**

可能原因：
1. `三页面.fcl` 是**备用布局**（文件在根目录，未确认被设为当前）
2. Filter 以 **`Toolbars/Filter search`** 形式嵌在工具栏，非常窄（可能在那 1352×76 的底栏里）
3. 当前使用的是另一套布局，Filter 不在其中

**这一层未确证**，标记为未完成。

#### R16.5 对 L4/L5 结论的更正

| 条目 | R11 的结论 | **R16 更正后** |
| --- | --- | --- |
| L4「联动筛选」 | 未实现 | **已实现**（`foo_ui_columns` 的 Filter panel，Genre→Artist→Album 三级） |
| L4「命中数显示」 | 未实现 | **未确证**（需看 Filter panel 实际 UI） |
| L5「自动播放列表」 | 已实现 | 维持 |
| L5「多字段布尔查询」 | 未实现 | 维持（主题搜索仅 `HAS`，但 Filter panel 可能有更强的字段筛选） |

**这个错误的性质**：我在**一个层面**（主题 JS）搜不到，就断言**全局未实现**。而 B 是**两层架构**：Columns UI 原生能力 + 主题 JS 外壳。**只在 JS 层搜索必然漏掉原生能力。**

**教训**：判定「某功能是否存在」时，必须先枚举**该产品的全部实现层**，再逐层搜索。对整合型产品，遗漏一层就是系统性错误。

#### R16.6 可执行的验证路径（未完成）

1. 在 B 中打开 `视图 → Layout` 菜单，看有哪些布局被加载
2. 查看 `显示 → Columns UI → Layout` 当前选中的是哪个（可确认 `三页面.fcl` 是否生效）
3. 若 Filter panel 存在但未显示，切换布局即可看到

**这三步都需要 UI 操作**，受输入注入限制未完成。

**证据强度**：面板注册与字段配置为【实证】（features.log + fcl 解析）；「当前布局是否显示 Filter」为【未确证】。
### R17 第十三轮：SACD/DSD 的处理链（2026-11-13 07:33–）

分析 `foo_input_sacd` 组件（`foo_input_sacd.dll` 5,295,104 B + 独立 `dsd_transcoder`）。

#### R17.1 组件构成

| 文件 | 大小 | 作用 |
| --- | --- | --- |
| `foo_input_sacd.dll` | 5,295,104 B | 主解码器 + 配置 UI |
| `dsd_transcoder.dll` / `_x64` | 95,232 / 291,840 B | DSD 转码 |
| `dsd_transcoder_ctl.exe` / `_x64` | 729,600 / 1,083,904 B | **32/64 位双版本控制台工具** |

#### R17.2 支持四种 DSD 容器

| 读取器类 | 格式 |
| --- | --- |
| `udsd_reader_dsdiff_t` | **DFF**（DSDIFF） |
| `udsd_reader_dsf_t` | **DSF** |
| `udsd_reader_sacd_t` | **SACD ISO**（含 `udsd_media_disc_t` 光盘模型） |
| `udsd_reader_wavpack_t` | **WavPack 封装的 DSD** |

另有 `UDSDOpenDiscPanel` / `UDSDOpenDiscDriveList`——**可从物理光驱直接打开 SACD 光盘**。

#### R17.3 核心机制：`autoproxy` 输出代理

组件实现了**自动输出代理**（`autoproxy_output` v1–v7 接口版本 + `autoproxy_dsp`），运行时日志串完整揭示了决策过程：

```
autoproxy_dsp::pick_dsd_processor() -> Input stream [channels: %d, sample_rate: %d]
autoproxy_dsp::pick_dsd_processor() -> Output stream [channels: %d, sample_rate: %d]
autoproxy_dsp::pick_dsd_processor() -> Start DSD Processor [channels: %d]
autoproxy_dsp::process_chunk() -> Switch to %s playback
autoproxy_dsp::check_dsd_stream(%c) -> DSD stream contains %d chunks
autoproxy_dsp::make_transition_chunk(samplerate = %d, duration = %s)
autoproxy_dsp::process_chunk() -> DSD buffer underrun (%d of %d)
autoproxy_output::process_samples(channels = %d, sample_rate = %d)
autoproxy_output::volume_adjust(latency = %s, volume = %s)
autoproxy_dsp::autoproxy_dsp() -> Use DSD Processor [name = "%s"]
autoproxy_dsp::~autoproxy_dsp() -> Stop DSD Processor [name = "%s"]
```

**这是本轮最有价值的发现**：B 的 DSD 处理不是「固定转 PCM」，而是**按源流与输出设备能力动态选择处理器**：

1. 读取输入流参数（channels / sample_rate）
2. 探测输出流能力
3. **选择并启动 DSD Processor**（可能是直通 DoP、原生 DSD、或转 PCM）
4. 播放中可 `Switch to %s playback`
5. 切换时生成 `transition_chunk`（避免爆音）
6. 监测 `buffer underrun`

#### R17.4 关键设计点

| 机制 | 说明 |
| --- | --- |
| **动态处理器选择** | 依据输入/输出双方能力，不是写死路径 |
| **过渡块** | `make_transition_chunk(samplerate, duration)` 在切换播放模式时生成过渡，防爆音 |
| **Underrun 检测** | `DSD buffer underrun (%d of %d)` 明确监测并报告 |
| **曲目边界标记** | `need_track_change_mark()` 明确处理 gapless 与曲目边界 |
| **音量与延迟** | `volume_adjust(latency, volume)` 把延迟纳入音量调整 |
| **ReplayGain 支持** | 字符串中有 `REPLAYGAIN_TRACK_GAIN` / `REPLAYGAIN_TRACK_PEAK` |

**`need_track_change_mark()` 与 `make_transition_chunk()` 的组合**，正是研究文档 P1（跨曲无缝 vs 过渡淡变）要区别对待的两件事：

- 同一 DSD 流内**连续曲目** → `need_track_change_mark`（标记但不断流）
- **切换到不同播放模式** → `transition_chunk`（生成过渡避免突变）

#### R17.5 输出代理的多版本接口

`autoproxy_output` 有 **v1 到 v7** 七个接口版本（`autoproxy_output_v2` … `v7`）。

这说明该组件为**跨 foobar2000 版本兼容**做了大量工作——每次 foobar2000 输出接口变化就加一个代理版本。这是插件长期维护的典型代价。

#### R17.6 对 SpMusic 的启示

研究文档 O6 提到 SpMusic 有「长期独占需求 FR-027」。B 的 DSD 处理提供了「按源与设备能力动态选择输出路径」的成熟范例：

| 设计点 | 可借鉴处 |
| --- | --- |
| 动态选择处理器而非固定路径 | 共享 / 独占 / 直通 应按设备能力决定 |
| 切换时生成过渡块 | 避免模式切换爆音 |
| 显式监测 underrun | 可诊断 |
| 曲目边界标记与过渡块分离 | 对应 P1 的两个问题 |

**注意**：DSD 属研究文档声明「默认不覆盖」的范围（Audio Compatibility Agent 的 `notResponsibleFor` 含 DSD）。此处仅作**输出路径设计的参考**，不建议 SpMusic 实现 DSD。

**证据强度**：实证（类名 + 运行时日志串）。**实际 DSD 输出行为未运行验证**。
### R18 第十四轮：P1 跨曲接缝的夹具构建（2026-11-13 07:45–）

研究文档 P1 要求：「将连续信号切成两份 FLAC，捕获接缝 PCM，检测多余静音、丢样或重复」。

#### R18.1 前置判断：这一步**不需要音频硬件**

P1 的核心是**接缝数据分析**，不是实时回录。只要：

1. 把连续信号按**精确样本边界**切成两个文件
2. 验证切分本身无损（拼接后与原始逐字节一致）
3. 再让播放器播放这两段，独立比较接缝处的 PCM

**第 1、2 步已在本轮完成，且不需要任何音频设备。**

#### R18.2 夹具构建（使用 B 自带工具链）

```powershell
# 1) 生成 10 秒 440Hz 正弦，44.1kHz 立体声
ffmpeg -f lavfi -i "sine=frequency=440:duration=10" -ar 44100 -ac 2 full.wav
# 2) 编码为整轨 FLAC
flac -f -o full.flac full.wav
# 3) 按精确样本边界分割（第 5 秒 = 样本 220500）
flac -f --skip=0      --until=220500 -o part1.flac full.flac
flac -f --skip=220500 --until=441000 -o part2.flac full.flac
```

#### R18.3 关键验证：切分本身无损且无重叠

| 项 | 值 |
| --- | --- |
| `part1.wav` 立体声帧 | **220,500** |
| `part2.wav` 立体声帧 | **220,500** |
| 合计 | **441,000** |
| `full.wav` 帧数 | **441,000** |
| 数量匹配 | **是** |

**逐字节拼接比对**：

```
part1 数据区 (882,000 B) + part2 数据区 (882,000 B) = 1,764,000 B
原始 full 数据区                                  = 1,764,000 B
差异字节数：0
```

**结论：`flac.exe` 按样本分割是「无损且无重叠」的。**

#### R18.4 这个夹具为什么有价值

**它是一个「零假设基准」**：

- `part1` 与 `part2` 在样本级首尾相接，**中间没有任何间隙**
- 若播放器在接缝处出现静音、丢样或重复，**必然是播放器行为，不可能是素材问题**

**这正是 P1 要的判据**：把「素材是否有缝」与「播放器是否引入缝」彻底分开。

#### R18.5 后续实验设计（待硬件/输入）

| 步骤 | 需求 | 状态 |
| --- | --- | --- |
| ① 构建无损分割夹具 | 无需硬件 | **已完成** |
| ② 让 B/A 顺序播放两段 | 需输入注入（触发切歌） | 未完成 |
| ③ 捕获输出 PCM | 需 WASAPI loopback 或数字回录 | 未完成 |
| ④ 分析接缝 | 与 R18.3 的拼接基准比对 | 未完成 |

**②的替代方案**：若能构造一个「两段 FLAC + 对应 CUE」的专辑，播放器**自然续播**时无需人工切歌，即可触发接缝。这是不需要输入注入的路径，值得后续尝试。

#### R18.6 对 SpMusic 的直接可用性

研究文档 P1 建议「先验证同采样率、同布局的本地自然续播，由 Rust 提前准备下一源并接入持续输出」。

本轮的夹具与验证方法可直接用于 SpMusic 自身的回归测试：

1. 用同样方式切割测试音频
2. 让 SpMusic 顺序播放
3. 抓取输出 PCM（SpMusic 内部有可视化模块，可扩展为抓样点）
4. 与拼接基准逐字节比对

**可量化验收**：SpMusic 续播后的 PCM 应与「原始整轨解码」逐字节一致。

**证据强度**：夹具构建与无损性验证为**实证**（逐字节比对）；播放侧实验未完成。
### R19 第十五轮：P1 播放侧受阻与静态替代答案（2026-11-13 07:50–）

#### R19.1 硬件路径评估：三种回录方案均不可行

| 方案 | 可行性 | 阻碍 |
| --- | --- | --- |
| **WASAPI loopback（dshow）** | **不可行** | dshow 只枚举到 **3 个麦克风**，**无立体声混音/环回端点** |
| **ffmpeg 的 wasapi 输入** | **不可行** | B 自带的 ffmpeg 只支持 `dshow`/`gdigrab`/`lavfi`/`vfwcap`，**无 wasapi** |
| **虚拟声卡路由回录** | **不可行** | 8 个音频设备中无任何暴露录制环回端点 |
| 数采设备物理回录 | 需硬件 | 本机无 |

**这是真实的能力边界**，已记入 `.rea-analysis` 能力日志。

#### R19.2 静态替代：B 的 gapless 实现已完整

无法实测接缝，但可以从 `foo_input_std.dll` 读出设计层答案。

**核心机制**：

| 项 | 证据 |
| --- | --- |
| **编码器延迟/填充字段** | `enc_delay`、`enc_padding` |
| **Apple Gapless 标记** | `Apple Gapless (iTunes)`、`tagging.id3.retainAppleGapless` |
| **ID3 填充管理** | `tagging.id3.usePadding`、`使用填充(快速更新标签)`、`填充太大`、`填充太小` |
| **专用编辑器** | `编辑 MP3 无间隙信息`、`编辑 MP3 无缝播放信息 (高级)`、`正在扫描文件`、`正在更新文件` |
| **异常检测** | `延迟太大` |

**这意味着 B 实现了完整的 MP3 gapless 链路**：

1. 读取/写入 `LAME` 的 `enc_delay` / `enc_padding`（LAME tag）
2. 识别 Apple 的无缝标记（iTunes 写入的 iTunSMPB）
3. 提供工具扫描并修正缺失或错误的 gapless 信息
4. 检测异常值（`延迟太大`）

#### R19.3 与研究文档 P1 的对照

P1 原文的核心区分：

> foobar2000 SDK 的 `dsp.h` 区分曲目结束、逻辑流结束时排出缓冲和 seek 时丢弃缓冲。每次换曲强制清空前级 DSP 可能破坏无缝。HE-AAC 的延迟补偿则属于单文件有效采样裁剪。

**本轮验证到的事实**：

| P1 的论断 | 本轮实证 |
| --- | --- |
| 有编码器延迟/填充的概念 | **确认**：`enc_delay`/`enc_padding` 字段存在 |
| 单文件有效采样裁剪 | **确认**：有专门的 gapless 信息编辑工具 |
| 跨曲拼接与单曲裁剪是两件事 | **确认**：R18 的夹具设计正基于此区分 |

**未能验证**：`dsp.h` 的「曲目结束 vs 流结束」缓冲语义（需读 DSP 的调用约定，未反汇编）。

#### R19.4 P1 的最终结论

| 子问题 | 状态 |
| --- | --- |
| 夹具构建（无损分割） | **已完成**（R18，逐字节验证零差异） |
| B 是否有 gapless 机制 | **已查明**（R19.2，完整链路） |
| B 实际续播是否有缝 | **未测**（无回录能力） |
| SpMusic 续播是否有缝 | **未测**（需内部抓样） |

**给 SpMusic 的可执行建议**（不依赖本次回录）：

1. **先做夹具与基准**：用 R18 的方法产出「拼接零差异」的基准 PCM
2. **加内部抓样点**：SpMusic 已有 `visualization.rs` 能拿 PCM，可扩展为「输出前抓样」
3. **比对而非听感**：续播后 PCM 应与原始整轨解码**逐字节一致**
4. **区分两类问题**：单文件有效采样裁剪（`enc_delay`/`enc_padding`）vs 跨曲拼接（DSP 缓冲生命周期）

**证据强度**：硬件不可用为**实测**；gapless 机制为**实证**（字符串）；实际接缝为**未覆盖**。
### R20 第十六轮：O2 的代码级确认（2026-11-13 07:52–）

O2 的问题是「Symphonia 解码后进入 `SampleBuffer<i16>`，通用本地播放源固定为 i16」。

#### R20.1 SpMusic 侧的代码事实（已确认）

`src-tauri/src/audio/symphonia_source.rs`：

| 行号 | 内容 |
| --- | --- |
| 13 | `audio::{AudioBufferRef, SampleBuffer, SignalSpec}` |
| **50** | **`buffer: SampleBuffer<i16>,`**（结构体字段） |
| 702/748/774 | 三个解码函数的返回类型均为 `Result<(SampleBuffer<i16>, SignalSpec), ...>` |
| **800-802** | **`fn sample_buffer(decoded: AudioBufferRef, spec: &SignalSpec) -> SampleBuffer<i16> { let mut buffer = SampleBuffer::<i16>::new(duration, *spec); ... }`** |

**这是硬编码的 i16 量化点**：所有解码路径（702/748/774 三个函数）**统一在解码阶段就降到 16 位**。

#### R20.2 与 B 的对照

| 层 | SpMusic | B（foobar2000 2.24） |
| --- | --- | --- |
| **解码输出精度** | **固定 i16** | 支持 16/18/20/24/32 位整数 + 32/64 位浮点（ASIO 组件选项） |
| 内部处理 | 下混/音量/DSP 全在 i16 | 未直接验证，但有浮点输出路径 |
| dither | 未见 | 仅转换文件时提供（播放链无） |

**关键差距**：SpMusic 在**最上游**就量化到 16 位，24-bit 或浮点源的低位信息**在此处即永久丢失**，后续任何处理都基于已量化的数据。

#### R20.3 为什么这不是「靠回录才能发现」的问题

**O2 的损失是确定性的、可静态推算的**：

- 24-bit FLAC 的样本值域是 `-8388608..8388607`
- 量化为 i16 时右移 8 位 → 低 8 位信息丢失
- 这不是「可能有差异」，而是**数学上必然丢失**

**因此 O2 不需要 PCM 回录即可确认问题存在**，只需要：
1. 确认代码路径（已做，R20.1）
2. 用合成样本验证量化行为（可做，不需要回录）

#### R20.4 可执行的验证（不需要硬件）

用 B 自带工具构建一个「低位有明确数据」的测试文件：

```powershell
# 生成一个只在低 8 位有差异的信号
ffmpeg -f lavfi -i "sine=frequency=440:duration=1" -ar 44100 -c:a pcm_s24le low_bits.wav
# 用 SpMusic 解码路径处理，比较 i16 输出与原始 24-bit 的低位
```

这可以在 SpMusic 的单元测试中完成，**不需要音频设备**。

#### R20.5 对候选 14 的调整

候选 14（内部 PCM 精度）的证据强度从「中（推理）」**升级为「强（代码事实 + 数学必然性）」**：

- 量化点是确定的（`SampleBuffer::<i16>::new`）
- 损失是数学必然的（24→16 右移 8 位）
- 验证不需要硬件（合成样本 + 单元测试）

**建议优先级从 P2 提升为 P1**。

**证据强度**：**实证**（SpMusic 源码行号 + B 的位深选项枚举）。
### R21 第十七轮：O2 量化损失的定量实证（2026-11-13 12:48–）

R20 确认了代码层面 `SampleBuffer::<i16>::new` 是硬编码量化点。本轮**定量测出损失有多大**，全程不需要音频硬件。

#### R21.1 实验方法

用 B 自带工具构造一个「只在低 8 位有数据」的 24-bit 信号，然后模拟 i16 量化：

```powershell
# 极低幅度正弦：振幅约 1/2^16，24-bit 下只占低位
ffmpeg -f lavfi -i "sine=frequency=440:duration=2,volume=0.00002" \
       -ar 44100 -c:a pcm_s24le low24.wav
```

再逐样本读取 24-bit 值，模拟 `v/256*256` 的 i16 量化往返。

#### R21.2 单样本层面的损失（前 20 个样本）

| | 值 |
| --- | --- |
| **24-bit 原始** | `0, 2, 5, 7, 10, 12, 14, 16, 17, 18, 19, 20, 20, 20, 20, 19, 19, 17, 16, 14` |
| **量化后 i16** | `0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0` |
| **反量化回 24-bit** | `0, 0, 0, ...（全零）` |
| **损失** | `0, 2, 5, 7, 10, 12, 14, 16, 17, 18, 19, 20, 20, 20, 20, 19, 19, 17, 16, 14` |

**整个信号被完全抹平为零。**这就是「-96 dB 级别的细节在 i16 边界上被彻底丢弃」的直观样子。

#### R21.3 全文件统计（44,100 帧）

| 指标 | 值 |
| --- | --- |
| 总样本 | 44,100 |
| **有损失的样本** | **43,439（98.5%）** |
| 最大绝对损失 | **21 LSB（24-bit 尺度）** |
| 原始信号 RMS | 171.65 |
| 损失 RMS | **14.79** |
| **量化信噪比** | **21.3 dB** |

#### R21.4 这个数字意味着什么

**21.3 dB 的信噪比极低**——作为对照：

| 场景 | 典型 SNR |
| --- | --- |
| 16-bit CD 理论极限 | ~96 dB |
| **本实验的 i16 量化（对 24-bit 弱信号）** | **21.3 dB** |
| foobar2000 RetroArch 重采样最低档 | 40 dB |
| foobar2000 RetroArch 最高档 | 140 dB |

**必须谨慎解读**：21.3 dB 这个数字来自**特意构造的极端弱信号**（振幅 1/2^16），不代表正常音乐会如此严重。

**但它精确说明了一件事**：当源信号的能量集中在 i16 量化步长以下时，**该部分信息会 100% 丢失**。对于 24-bit 母带中真实存在的极低电平细节（混响尾音、微弱环境声、淡入淡出起点），这正是会发生的事。

#### R21.5 与正常音乐的差距

对正常电平的 24-bit 音乐：

- 信号幅度占满量程时，量化误差相对小（SNR ≈ 96 dB，与 16-bit 理论值一致）
- **损失的主要是「本可保留的 8 位余量」**，而非整体信号
- 但若后续要做**音量调节、下混、DSP**，这些操作会放大已有的量化误差

**这才是关键**：SpMusic 是在**下混与音量处理之前**就量化到 i16 的（R20 已证），所以：

1. 24-bit 源的 8 位余量在解码时丢失
2. 后续音量调节（尤其是衰减）会进一步损失有效位
3. 下混（多声道→立体声）在 i16 上做，误差累积

#### R21.6 对候选 14 的验收标准补充

基于本轮数据，候选 14 的可量化验收可以更具体：

| 验收项 | 判据 |
| --- | --- |
| 24-bit 低位保留 | 用本实验的弱信号，f32 路径应完整保留（SNR > 90 dB） |
| 音量衰减不损失 | 对 24-bit 源施加 -20 dB 增益，f32 路径的有效位应优于 i16 路径 |
| 下混精度 | 5.1 → 立体声，f32 路径的误差应显著低于 i16 路径 |

**证据强度**：**实测**（逐样本定量分析，可复现）。
### R22 第十八轮：P1 接缝夹具升级为「可定位」版本（2026-11-13 12:50–）

R18 的夹具用 440 Hz 正弦，接缝处的跳变无法与自然波动区分。本轮改用**线性扫频（chirp）**，使任意样本都可唯一定位。

#### R22.1 为什么用 chirp

线性扫频 `sin(2π(100t + 1000t²))` 的频率随时间单调上升，**每个样本值在时序上都是唯一的**。

这意味着：
- 若播放器**丢失**样本 → 接缝处频率会突然跳变（可测）
- 若播放器**重复**样本 → 会听到频率停滞（可测）
- 若播放器插入**静音** → 明显可测

#### R22.2 夹具验证

| 项 | 值 |
| --- | --- |
| 原始 `chirp.flac` | 397,151 B / 441,000 帧 |
| `A.flac`（0–220500 样本） | 183,689 B / **220,500 帧** |
| `B.flac`（220500–441000 样本） | 222,093 B / **220,500 帧** |
| 合计 vs 原始 | **441,000 = 441,000 ✓** |
| **逐字节拼接差异** | **0** |

#### R22.3 接缝处的连续性

| 位置 | 左声道 i16 值 |
| --- | --- |
| A 末 5 帧 | `-25906, 16486, 30240, -8538, -32484` |
| B 首 5 帧 | `0, 32484, 8537, -30240, -16484` |

**接缝跳变** `|B[0] − A[last]| = 32484`

**A 内部相邻跳变** `19439 / 40786 / 8716 / 43078`

**判定：接缝跳变（32484）完全落在自然相邻跳变的范围内（8716–43078）。**

**这证明夹具本身没有人工间断**——它是一条真正连续的信号，只是被切成了两个文件。

#### R22.4 这个夹具能做什么

若播放器在自然续播时正确处理：

- 输出应为 `A 的全部 220,500 帧` **紧接着** `B 的全部 220,500 帧`
- 总长度 = 441,000 帧
- 逐字节比对应与 `chirp_dec.wav` 的数据区**完全一致**

若播放器引入问题：

| 症状 | 表现 |
| --- | --- |
| 插入静音 | 接缝处出现若干零样本，总长度变长 |
| 丢失样本 | 总长度变短，或频率在接缝处跳变 |
| 重复样本 | 总长度变长，或频率在接缝处停滞 |

#### R22.5 免输入注入的播放方案（待验证）

R19 已确认无回录能力。但有一条不需要输入的路径：

**构造「两段 FLAC + 内嵌 CUE」的单文件专辑**，让播放器把它识别为两个连续曲目，**自然续播**时无需人工切歌。

具体做法（复用 R10 的 CUE 技术）：

1. 把 chirp 切成两段（已完成 A/B）
2. 合并回一个整轨 FLAC（用于内嵌 CUE）
3. 内嵌 CUE 声明两个 track，边界恰在 220,500 样本
4. 播放器读取时会产生两个逻辑曲目，自然续播

**限制**：即使做到这一步，仍需要**捕获输出 PCM** 才能验证。而 R19 已确认无回录能力。

**因此 P1 的完整闭环仍然受阻于「无法捕获输出」。**

#### R22.6 当前可交付的部分

| 项 | 状态 |
| --- | --- |
| 无损分割夹具（可定位） | **已完成**（零差异 + 连续性验证） |
| 接缝判据（跳变在自然范围内） | **已完成** |
| 播放器侧输入触发方案 | **已设计**（内嵌 CUE 自然续播） |
| 输出捕获 | **受阻**（无环回设备） |
| 端到端验证 | **未完成** |

**证据强度**：夹具与判据为**实测**；端到端未完成。
### R23 第十九轮：P1 免输入注入的续播夹具完整验证（2026-11-13 12:51–）

#### R23.1 关键一步：B 把夹具识别为两个自然连续曲目

把 R22 构造的 `chirp.flac`（内嵌两 track 的 CUE）放入曲库根 `<测试曲库>\`，触发增量核对后：

```
1+file://<测试曲库>\_seam_chirp.flac
2+file://<测试曲库>\_seam_chirp.flac
```

| subsong | size | referenced_offset | cue_embedded |
| --- | --- | --- | --- |
| 1 | 397,151 | （空，隐含 0） | `yes` |
| **2** | 397,151 | **`00:05:00`** | `yes` |

**`00:05:00` = 220,500 样本**，与我切割的边界（220,500）**精确对应**。

#### R23.2 这个夹具解决了什么

**P1 的播放侧触发问题已解决，且不需要输入注入。**

| 原问题 | 解决方式 |
| --- | --- |
| 需要 UI 操作触发切歌 | **不再需要**——播放器把它当两个连续曲目，自然续播 |
| `PrintWindow`/输入注入不可靠 | **完全绕开** |

播放器播放 `1+...` 时会自然过渡到 `2+...`，**接缝就在 220,500 样本处**，无需任何人工干预。

#### R23.3 完整的夹具资产清单

| 文件 | 大小 | 用途 |
| --- | --- | --- |
| `chirp.flac` | 397,151 B | 整轨，内嵌 2 track CUE |
| `A.flac` / `B.flac` | 183,689 / 222,093 B | 独立分割段（对照用） |
| `chirp_dec.wav` | 1,764,044 B | 解码基准（441,000 帧） |
| `seam.cue` | 185 B | CUE 源文件 |
| `<测试曲库>\_seam_chirp.flac` | 397,151 B | **已放入曲库，可被 B 识别** |

**验证过的性质**：

1. 分割无损（拼接逐字节零差异）
2. 接缝跳变（32484）在自然相邻跳变范围内（8716–43078）
3. B 识别为 2 个 subsong，第二曲目起始 `00:05:00`
4. chirp 使样本可唯一定位

#### R23.4 剩余的唯一阻碍

**仍无法捕获输出 PCM。** R19 已确认：

- dshow 只有麦克风，无环回
- B 自带 ffmpeg 未编译 wasapi
- 虚拟声卡无录制端点

**因此 P1 的端到端闭环状态**：

| 步骤 | 状态 |
| --- | --- |
| ① 构建无损可定位夹具 | **完成** |
| ② 让播放器自然续播（免输入） | **夹具已就绪并可被识别** |
| ③ 捕获输出 PCM | **受阻（无环回）** |
| ④ 与拼接基准比对 | 依赖 ③ |

**前三步中前两步已完成且可复现。** 第③步需要：换机（有立体声混音）、接数采设备、或改 SpMusic 内部抓样。

#### R23.5 给后续接手者的可直接执行清单

```powershell
# 1) 夹具已在 <测试曲库>\_seam_chirp.flac
# 2) 用 foobar2000 播放该文件的第一个曲目，让它自然续播到第二个
# 3) 同时用以下任一方式捕获输出：
#    a) Windows「立体声混音」设备（需驱动支持）
#    b) 支持 wasapi 的完整 ffmpeg：
#       ffmpeg -f wasapi -i default -c:a pcm_s16le out.wav
#    c) 数采设备从 DAC 模拟输出回录
# 4) 与基准比对：
#    基准 = chirp_dec.wav 的 data 区（441,000 帧）
#    若续播正确，捕获的 PCM 应在去掉开头静音后与基准逐字节一致
```

**注意**：捕获路径会引入自身延迟与可能的格式转换。比对时需先对齐起点，并确认采样率与位深一致。

**证据强度**：夹具可识别性为**实测**（metadb 记录）；端到端未完成。
## 3 运行对样本的写污染与恢复（重要过程记录）


### 3.1 写法事实

运行 B 后与发布 zip 全量比对，**15 个文件被改写**：

```
profile/playlists-v2.0/index.txt
profile/configuration/foo_ui_hacks.dll.cfg
profile/configuration/foo_out_upnp.dll.cfg
profile/configuration/foo_whatsnew.dll.cfg
profile/configuration/foo_mpv.dll.cfg
profile/configuration/foo_uie_eslyric.dll.cfg
profile/configuration/foo_ui_columns.dll.cfg
profile/features.dat / features.json / features.log
profile/metadb.sqlite / config.sqlite / thumbcache.db / theme.fth
foobaka-BG/BG.jpg
```

**关键点**：`foo_ui_columns.dll.cfg`（布局配置）与 SMP 相关状态会被运行时改写。**任何「运行一次再看配置文件」的做法都会污染样本**。

### 3.2 恢复结果

已从发布 zip 精确恢复：

| 校验 | 结果 |
| --- | --- |
| CHANGED | **0** |
| MISSING | **0** |
| 运行残留 `profile\running` | 已移除 |
| 文件总数 | 1,201（与发布一致） |

运行后状态另存于 `.\.rea-analysis\foobaka-orig-after-run-backup\` 供比对。

### 3.3 规程修正（后续必须遵守）

1. **永远不要直接运行原始样本**。先整体复制到新目录再运行。本轮为做 R3.1 的区分实验破了这条，事后已完整恢复。
2. 复制前先 `Test-Path profile\running`；存在说明上次非正常退出。
3. 每次运行后若要回到基线，用 zip 做**全量 SHA-256 比对**，不要只比对 `profile\`。
4. `foobaka-BG\BG.jpg` 也会被改写，说明壁纸可能按窗口尺寸重新生成——这一条影响「头图清晰度」实验（研究文档 L3/O1），测之前必须确认壁纸是原始文件还是运行期派生物。

## 4 本轮未完成

| 项 | 原因 | 下一步 |
| --- | --- | --- |
| A/B 同口径启动耗时 | A 冷 / B 热，口径不一致 | 两侧空 profile 各 3 次交错重测 |
| B 脚本错误的最终归因 | 剩 3 种替代解释未排除 | 换机复跑（§6 命令） |
| 长列表首屏 / 封面首次到达 / 回访 | B 界面未能渲染 | 先解决 R3 |
| 播放与音频链路（P1–P4、O1–O7） | 未开始 | 需受控音频夹具与 PCM 捕获 |
| A′ 控制样本 | 无官方 2.24.6 x86 便携包 | 需用户提供或下载 |

## 5 复核建议（交接给 Test Agent 或外部机器）

1. **R3 必须独立复验**。当前已排除「隔离副本缺陷」，但剩 3 种解释未排除，不能据此断言「样本损坏」。
2. **R1 不可引用**。若报告需要启动耗时对比，必须重做同口径测量。
3. **A/B 归因无效**。两个样本版本＋架构双重混杂，任何「B 比 A 快／慢／清晰」的说法都是伪结论。
4. 建议在**另一台 Windows 机器**上用 §6 的命令复跑，确认是否为单机现象。

## 6 复跑命令（可直接交付外部机器）

```powershell
# 1) 样本登记
Get-FileHash -Algorithm SHA256 -LiteralPath '<sample>'
(Get-Item -LiteralPath '<sample>').VersionInfo | Select-Object ProductVersion,FileVersion

# 2) 内核版本判定（勿信 version.txt，取运行期模块）
$p = Start-Process -FilePath '<dir>\foobar2000.exe' -WorkingDirectory '<dir>' -PassThru
Start-Sleep 20
($p.Modules | Where-Object { $_.ModuleName -eq 'foobar2000.exe' }).FileVersionInfo.FileVersion

# 3) 组件注册实证
Get-Content -LiteralPath '<dir>\profile\features.log' -Encoding utf8 | Select-Object -Last 40

# 4) 便携性与隔离核验
Test-Path HKCU:\Software\foobar2000
Test-Path "$env:APPDATA\foobar2000"
```

**中文编码提示**：B 的多数日志与主题 JS 为 GBK(CP936)，读取时请显式指定：

```powershell
[System.Text.Encoding]::GetEncoding(936).GetString([System.IO.File]::ReadAllBytes($path))
```

用 UTF-8 强读会得到乱码并误判内容。
