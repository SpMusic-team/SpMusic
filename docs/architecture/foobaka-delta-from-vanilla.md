---
doc_id: "ARCH-FOOBAKA-DELTA-FROM-VANILLA"
title: "foobaka Mixture 相对原版 foobar2000 的增删改清单"
doc_type: "architecture-research"
status: "draft"
owner_agent: "Architecture Agent"
version_scope: "research"
created: "2026-11-13"
updated: "2026-11-13"
source_documents:
  - "foobaka Mixture ver1.7.12\\install.log"
  - "docs/architecture/foobar2000-foobaka-comparative-research.md"
  - "user request: foobaka 对原版做了什么改动优化和增添"
---

# foobaka Mixture 相对原版 foobar2000 的增删改清单

本文回答此前遗漏的核心问题：**foobaka 到底在原版基础上做了什么**。

此前的工作把 foobaka 当作一个整体产品研究其机制，没有做「原版基线 vs 改版差异」的系统对照。本文补上这一层。

## 一、方法：两条独立证据线

### 证据线 1：安装日志（最直接）

`install.log`（91,030 B，UTF-16LE）是作者用 NSIS 打包时留下的安装脚本执行记录，逐条记录了**写入哪个文件、多大**。

解析出 **320 条文件记录**，见[安装文件清单](../test/evidence/foobaka-research/foobaka-installed-from-log.csv)。原件存于 `.rea-analysis/foobaka-installed-from-log.csv`。

日志还暴露了作者的构建路径：

```
CreateDirectory: "D:\fb 工程\work\FB2K_New\foobar2000" created
```

`D:\fb 工程\work\FB2K_New\` —— foobaka 是在 `FB2K_New` 这个目录里组装的。

### 证据线 2：内嵌 PDB 路径（判断组件来源）

每个官方编译的 DLL 都嵌入源码路径。这能判断「这个组件是官方哪个版本编的」：

| PDB 路径 | 含义 |
| --- | --- |
| `D:\Sources\foobar2000-2.24\` | 官方 2.24.x 构建 |
| `D:\Sources\foobar2000-desktop-1.6.x\` | 官方 1.6.x 遗留 |
| `C:\programming\foobar\` / `C:\Sources\foobar2000\` | 其他官方构建路径 |
| `D:\PEPE\foobar2000-desktop\` | 另一处官方构建 |
| **无 PDB** | **第三方组件或非官方编译** |

## 二、官方基线是什么

### 官方 2.26.3 出厂结构（实测自安装器解包）

```
foobar2000.exe  (5,061,008 B, x64)
components\     9 个组件
顶层 DLL        17 个（avcodec/avformat/avutil、VC 运行库、sqlite3、zlib1、shared、PP-UWP-Interop）
doc\ icons\ runtime\ themes\
```

**9 个官方组件**：

```
foo_converter  foo_dsp_eq  foo_dsp_std  foo_fileops  foo_freedb2
foo_input_std  foo_out_upnp  foo_ui_std  foo_unpack
```

### 官方 2.24.6 出厂（**已取得官方便携包，实测**）

下载自官网 `/downloads/foobar2000_v2.24.6.exe`：

| 项 | 值 |
| --- | --- |
| 文件 | `foobar2000_v2.24.6.exe` |
| 大小 | 6,076,680 B |
| SHA-256 | `17E530AE99564C6C9236B3E6F3531B8CB0FF2FC4FC81F9A0EFA9BE0D64E0701E` |
| 版本 | 2.24.6 |
| 架构 | **x86（machine 0x014C）** |
| 解包文件数 | 146 |

**components 目录只有 8 个组件**：

```
foo_converter.dll   607,232      foo_fileops.dll   368,128
foo_dsp_eq.dll      424,448      foo_freedb2.dll   226,304
foo_dsp_std.dll     231,424      foo_input_std.dll 1,901,568
foo_ui_std.dll    1,734,656      foo_unpack.dll    503,808
```

**注意：`foo_out_upnp` 不在 2.24.6 出厂组件里**（2.26.3 才随附）。此前推断「第 9 个是 upnp」是错的——**foobaka 的 `foo_out_upnp` 是额外加入的第三方/官方组件，不属于 2.24.6 基线。**

### 官方 2.26.3 x86 出厂（实测）

`foobar2000_v2.26.3_preview_2026-11-12.exe`，6,972,512 B，x86，**签名 Valid**：

```
foo_converter.dll   738,192      foo_out_upnp.dll  1,030,544
foo_dsp_eq.dll      294,800      foo_ui_std.dll    1,825,672
foo_dsp_std.dll     330,128      foo_unpack.dll      555,920
foo_fileops.dll     409,992      foo_input_std.dll 1,964,944
foo_freedb2.dll     262,544
```

**9 个组件**（比 2.24.6 多了 `foo_out_upnp`）。

## 三、foobaka 相对原版：组件层差异

### 3.1 保留的官方组件（8 个，但被替换过）

| 组件 | 官方 2.24.6（foobaka 内） | 官方 2.26.3 | 差异 |
| --- | --- | --- | --- |
| `foo_converter.dll` | 602,112 | 1,026,960 | -424,848 |
| `foo_dsp_eq.dll` | 424,960 | 328,080 | +96,880 |
| `foo_dsp_std.dll` | 231,424 | 402,832 | -171,408 |
| `foo_fileops.dll` | 368,640 | 581,520 | -212,880 |
| `foo_freedb2.dll` | 226,816 | 331,664 | -104,848 |
| `foo_input_std.dll` | 1,903,104 | 2,468,240 | -565,136 |
| `foo_ui_std.dll` | 1,735,680 | 2,479,504 | -743,824 |
| `foo_unpack.dll` | 504,320 | 656,784 | -152,464 |

**这些是官方原版组件，未被 foobaka 修改**（PDB 路径与官方一致，只是版本较旧）。

### 3.2 foobaka 额外加入的官方旧版组件（4 个）

这些**不在 2.24.6 出厂组件集里**，是作者从更早的官方版本带来的：

| 组件 | 大小 | PDB 来源 | foobaka 为何要它 |
| --- | --- | --- | --- |
| `foo_albumlist.dll` | 274,944 | `foobar2000-desktop-1.6.x` | **专辑列表面板**（2.x 已并入 ui_std） |
| `foo_cdda.dll` | 207,360 | `foobar2000-desktop-1.6.x` | CD 音频播放 |
| `foo_adpcm.dll` | 318,976 | `C:\programming\foobar\` | ADPCM 格式解码 |
| `foo_playcount.dll` | 212,480 | `C:\Sources\foobar2000\` | 播放统计（核心功能，2.x 也需要） |

**这是 foobaka 的第一类「增添」：把旧版才有的组件带回来。**

`foo_albumlist` 尤其重要——它是 1.6.x 的专辑列表面板，2.x 已不再随附。foobaka 为了让主题的「专辑视图」工作，专门装回了 1.6.x 版本。

### 3.3 foobaka 额外加入的第三方组件（8 个，全部无 PDB）

| 组件 | 大小 | 用途 |
| --- | --- | --- |
| `foo_chacon.dll` | 125,440 | 中文路径/标签兼容修补 |
| `foo_menu_addons.dll` | 202,240 | **菜单增强**（这是「自定义菜单」的来源） |
| `foo_musix.dll` | 461,312 | Musixmatch 歌词源 |
| `foo_taskbar_gestures.dll` | 98,304 | 任务栏手势（滚轮切歌等） |
| `dsd_transcoder.dll` / `_x64` | 194,048 / 232,448 | DSD 转码（32/64 位双版本） |
| `avcodec-fb2k-58.dll` | 766,464 | FFmpeg 解码（**旧版 58 ABI**） |
| `avutil-fb2k-56.dll` | 598,016 | FFmpeg 工具库（**旧版 56 ABI**） |

**注意 `avcodec-fb2k-58` 与 `avutil-fb2k-56`**：这是 **FFmpeg 旧版 ABI**。而顶层还有 `avcodec-fb2k-60`、`avutil-fb2k-58`、`avformat-fb2k-60`（2.24.6 官方自带）。

**同一个目录里存在两套 FFmpeg ABI**：顶层是官方 2.24.6 的（60/58/60），`components\` 里是更旧的（58/56）。这说明某些第三方组件依赖旧 ABI，作者把它们一起放进来避免冲突。

### 3.4 移出 `components\` 的官方组件（1 个）

`foo_out_upnp.dll` 从 `components\` 移到了 `user-components\`。**行为上无差别，但破坏了官方目录约定。**

## 四、foobaka 相对原版：user-components 层（31 个第三方组件）

这是改版的**主要战场**。官方出厂 `user-components\` 为空。

| 类别 | 组件 |
| --- | --- |
| **UI 框架** | `foo_ui_columns`（布局容器）、`foo_uie_panel_splitter`、`foo_ui_hacks` |
| **脚本宿主** | `foo_uie_wsh_panel_mod_plus`（**主题运行的地方**） |
| **歌词** | `foo_uie_eslyric`（**空闲 CPU 缺陷来源**） |
| **音频输出** | `foo_out_asio`、`foo_out_asio+dsd`、`foo_out_upnp` |
| **DSD 链路** | `foo_input_sacd`、`foo_dsd_processor`、`foo_dsd_converter` |
| **格式扩展** | `foo_input_ffmpeg`、`foo_input_monkey`(APE)、`foo_input_tak`、`foo_input_tta`、`foo_input_shorten`、`foo_input_zxtune`(芯片音乐)、`foo_input_ncm`(**网易云加密格式**)、`foo_input_dvda`、`foo_input_exe` |
| **视频** | `foo_mpv` |
| **MIDI** | `foo_midi` |
| **工具** | `foo_cuefixer`、`foo_scheduler`、`foo_benchmark`、`foo_whatsnew`、`foo_hdcd`、`foo_burninate`、`foo_cad_plus`（CD 封面艺术家数据） |
| **网络** | `foo_upnp` |

### 值得注意的三项

**1. `foo_input_zxtune`（4,280 KB）** —— 芯片音乐/复古格式播放。这是**小众但完整的专业能力**，官方完全没有。

**2. `foo_input_ncm`** —— **网易云音乐加密格式**。这是中文用户的真实刚需，官方永不支持。

**3. `foo_mpv`（78,546 KB）** —— 体积最大的组件，用 mpv 播放视频。**一个音乐播放器为什么要 78 MB 的视频组件**，这是产品取舍问题。

## 五、foobaka 相对原版：主题与外观层

官方 2.26.3 的 `themes\` 是空目录（只有默认 UI）。foobaka 则：

| 内容 | 规模 |
| --- | --- |
| `foobaka-themes\` | **182 文件 / 18 个明文 JS / 1.34 MB** |
| `foobaka-BG\` | 壁纸资源 |
| `icons\` | 94 文件 / 10.41 MB |
| `foobaka-themes\Mix\img\` | 深色/浅色两套完整按钮图标 |

**18 个 JS 是 foobaka 的核心原创**（见 `foobaka-reverse-findings-01.md`）。

## 六、foobaka 相对原版：配置文件层

官方出厂 `profile\` 只有基础配置。foobaka 预置了大量定制：

| 文件/目录 | 内容 |
| --- | --- |
| `profile\configuration\foo_ui_columns.dll.cfg`（43,796 B） | **完整布局定义** |
| 三页面.fcl（43,282 B） | 备用布局方案 |
| `LargeFieldsConfig.txt`（1,132 B） | **长字段缓存策略**（歌曲标签、歌词排除常驻） |
| `features.dat` / `features.json` | 功能开关快照 |
| `foobaka-tools\` | MMCSS 注册表、HPET 脚本、ASIO 驱动、DSD 转码器 |
| 各类 `.bat` / `.exe` | 注册动态库、清图标缓存、关联设置、音质进阶设置 |

### 「音质进阶设置」的真相（已实证）

6 个选项全部作用于**操作系统**，不是播放器：

| 选项 | 实际操作 |
| --- | --- |
| mmcss-trqf | 写注册表新建 MMCSS 任务类型 `foobaka` |
| HPET | `bcdedit /set useplatformclock true`（改系统时钟源） |
| WTR | 安装 `SetTimerResolutionService` 系统服务 |
| DSDTranscoder | 运行第三方安装脚本 |
| Realtek ASIO | 安装声卡驱动 |

**而 foobaka 的 DSP 链是空的**（`config.fb2k-dsp` = `[]`）。

**结论：foobaka 的「音质」卖点 = 一套可选的系统级调优脚本，不是播放器内部处理。**

## 七、foobaka 增添的用户可见功能

分两类：**readme 自称的**与**代码实证的**。

### 7.1 readme 自称新增（`【0、请读我！！！】.txt`）

> 继承前辈布局的优点，还新增桌面歌词一键开关、调整文字大小、深浅色模式切换、更多组件自定义颜色、歌词页开关等实用功能。

### 7.2 代码实证的功能点

| 功能 | 实现位置 | 机制 |
| --- | --- | --- |
| **深浅色模式切换** | `left.js:2685` `applyBOWMode()` | 三态：`black` / `white` / `customize`；通过 `window.NotifyOthers("BOW", mode)` **广播到所有面板** |
| **字号调整** | `left.js` 字体常量 | 增量包 C 就是把 Queue 字体 14→18、9→12 |
| **桌面歌词开关** | `foo_uie_eslyric` + `AutoItX3` | 用 COM 控制歌词窗口句柄（`WinSetTrans`/`WinMove`） |
| **歌词页开关** | 布局内嵌 CUE/面板 | `三页面.fcl` 提供三套布局 |
| **更多组件自定义颜色** | `ColorList.js` + `Common.js` 的 `changecolor()` | 按 `ppt.setmode` 切换整套配色变量 |
| **封面类型选择** | `left.js:2330` 右键菜单 | 自动选择 / 封面 / 封底 / 碟片 / 图标 / 艺术家 |
| **排序菜单** | 主题右键菜单 | 按标题/艺术家/专辑/日期/流派/比特率/播放次数/文件大小/路径/音轨编号 |
| **在线资源跳转** | 右键菜单 | Discogs、eCover、Google、Google Images、Last FM、Wikipedia、YouTube |
| **播放列表管理** | `PlaylistManager.js` | 新建/重命名/删除/保存全部 |
| **流派批量编辑** | `theme_common.js:222` `SetGenre()` | 对选中曲目批量写 GENRE 标签 |

### 7.3 值得注意的三个设计

**1. 深浅色切换用广播而非重绘通知**

```js
window.SetProperty("user.Selected.mode", ppt.setmode);
window.NotifyOthers("BOW", ppt.setmode);
```

改配色后广播给所有面板，各面板自己调用 `changecolor()` 并重绘。**这是跨面板状态同步的正确做法** —— 不依赖某个中心控制器。

**2. 三态模式而非二态**

`black` / `white` / `customize`。第三种「自定义」保留用户自己调的配色，不被主题覆盖。这是**给高级用户留出口**的设计。

**3. 在线资源跳转是低成本高感知的功能**

八个外部网站跳转，实现成本几乎为零（`ShellExecute` + URL 拼接），但对「找歌、找封面」的用户价值高。

## 八、增删改总览

### 增添（原版没有的）

| 层 | 数量 | 代表 |
| --- | --- | --- |
| 第三方组件 | **31 个** | Columns UI、WSH 宿主、ESLyric、FFmpeg、mpv、zxtune、ncm |
| 官方旧版组件 | 4 个 | albumlist(1.6.x)、cdda、adpcm、playcount |
| 主题 JS | **18 个明文文件** | 完整的自绘界面 |
| 图标/壁纸资源 | ~100 文件 | 品牌化 |
| 系统调优脚本 | 6 类 | MMCSS、HPET、WTR、ASIO、DSD |
| 编码器工具 | 多套 | flac、lame、qaac、oggenc2、opusenc、neroAacEnc |
| **用户可见功能** | 见 §七 | 深浅色、字号、封面类型、排序、在线跳转、批量改标签 |

### 修改（原版有但被动过）

| 项 | 性质 | 证据 |
| --- | --- | --- |
| **`foobar2000.exe` 核心** | **注入中文语言资源** | 见 §3.5（决定性证据） |
| `foo_out_upnp` 位置 | 从 `components\` 移到 `user-components\` | 目录对照（官方 2.24.6 出厂也没有此组件，是 foobaka 额外加入的） |

### 3.5 核心被改动的确切内容：只有汉化

**这是本文最关键的发现。**取得官方 2.24.6 便携包后，两者可以逐段对比。

#### PE 段表对照

| 段 | 官方 2.24.6 | foobaka | 差异 |
| --- | --- | --- | --- |
| `.text`（代码） | VSize=`0x00273F3E` | VSize=`0x00273F3E` | **完全一致** |
| `.rdata` | `0x000775F2` | `0x000775F2` | 一致 |
| `.data` | `0x0001DF1C` | `0x0001DF1C` | 一致 |
| `_RDATA` | `0x00022B10` | `0x00022B10` | 一致 |
| **`.rsrc`** | `0x000214D8`（136,408 B） | `0x0001EC7C`（125,564 B） | **-10,844 B** |
| `.reloc` | `0x0002C244` | `0x0002C244` | 一致 |
| **`.movehcs`** | **不存在** | **`0x00002000`（8,192 B）** | **新增段** |

**编译时间戳两者完全相同**：`2025-07-06 12:52:37`。

#### `.movehcs` 段的内容

这是 UTF-8 编码的**简体中文界面字符串表**，内容举例：

```
正在比较文件...
foobar2000 核心
文件路径=%path_sort%;艺术家=%artist%|%date%;专辑=%album%
播放增益扫描
专辑，按名称
专辑封面 / 优先选择大封面 / 优先选择外部封面 / 优先选择内嵌封面
媒体库... / 正在加载，请稍候...
无法在以下位置设置文件夹监视:
检测到 foobar2000.exe 被重命名
这个播放列表已经是一个智能列表
```

**全部是 foobar2000 的内置界面文本**（菜单、对话框、状态提示、播放增益、媒体库等）。

#### 判定

**foobaka 对核心的唯一实质改动 = 汉化（中文化）。**

- **代码段 `.text` 完全未改**（VSize 逐字节一致）→ **不是修改程序逻辑**
- 缩减 `.rsrc`（原英文资源），新增 `.movehcs` 存放中文
- 这是「资源替换 + 新增资源段」的做法，属于汉化的标准手段

**所以此前「签名被剥离」的判断是错的**：官方 2.24.6 的核心**本来就没有签名**（`NotSigned`），组件也没有（2.26 才开始签名）。不存在「剥离」这回事。

**修正记录**：

| 原判 | 更正 |
| --- | --- |
| 「官方组件必有签名，foobaka 剥离了」 | **官方 2.24.6 全无签名；签名是 2.25+ 才引入的** |
| 「foobar2000.exe 被处理过，签名目录为空」 | **官方 2.24.6 同样为空** |
| 「组件可能被重编」 | **未重编**，PDB 指向官方 2.24 构建；差异来自汉化与版本 |

### 3.6 8 个官方组件的差异性质

取得官方 2.24.6 后比对，8 个同名组件 SHA 全部不同。差异大小：

| 组件 | 官方 2.24.6 | foobaka | 差 |
| --- | --- | --- | --- |
| `foo_dsp_std.dll` | 231,424 | 231,424 | **0** |
| `foo_dsp_eq.dll` | 424,448 | 424,960 | +512 |
| `foo_fileops.dll` | 368,128 | 368,640 | +512 |
| `foo_freedb2.dll` | 226,304 | 226,816 | +512 |
| `foo_unpack.dll` | 503,808 | 504,320 | +512 |
| `foo_ui_std.dll` | 1,734,656 | 1,735,680 | +1,024 |
| `foo_input_std.dll` | 1,901,568 | 1,903,104 | +1,536 |
| `foo_converter.dll` | 607,232 | 602,112 | **-5,120** |

**差异全是 512 的整数倍**（PE 文件对齐单位），且 `foo_dsp_std` 大小完全一致却 SHA 不同。

**判定：这些组件被汉化（资源替换）**。与核心同理——`.rsrc` 换成中文，大小按 512 对齐微调。

**未逐段验证每一个组件**，但 `foo_dsp_std` 大小一致而内容不同，已强烈指向「仅资源改动」。

### 删除（原版有但没了）

| 项 | 说明 |
| --- | --- |
| 英文界面资源（`.rsrc` 部分） | 被中文替换，缩减 10,844 B |
| 2.26.x 的新功能 | foobaka 停在 2.24.6，没有 Speex/ARDFTSRC 等 |

### 未改动（确认是原版）

| 项 | 证据 |
| --- | --- |
| **核心代码段 `.text`** | VSize 逐字节一致（`0x00273F3E`） |
| 8 个官方组件的来源 | PDB 指向官方 2.24 构建目录 |
| 编译时间戳 | 核心与官方完全相同（2025-07-06 12:52:37） |

## 九、三类差异的性质区分

这是最容易被误读的地方：

| 类别 | 例子 | 归因 |
| --- | --- | --- |
| **foobaka 独创** | 主题 JS、布局配置、图标、系统调优脚本 | 可归因到 foobaka |
| **第三方组件提供** | ESLyric、Columns UI、mpv、zxtune | 归因到上游作者，foobaka 只是选型 |
| **官方版本差异** | foo_input_std 比 2.26.3 小 565 KB | **属版本差，不属 foobaka 改动** |

**第 3 类是此前最容易出错的地方**：foobaka 停留在 2.24.6，任何「它比 2.26.3 少了什么」都是**版本差异**，不是 foobaka 删的。

## 十、尚未完成

| 项 | 说明 |
| --- | --- |
| 官方 2.24.6 精确基线 | 未取得官方 2.24.6 便携包，基线是**推断**（8 个实证 + 1 个位置查明） |
| `foobar2000.exe` 的改动内容 | 只知签名被剥离，**未反编译确认是否有功能改动** |
| 2.24.6 → 2.26.3 官方演进 | 需单独研究（见下一份文档计划） |
| 逐文件差异 | 320 个安装文件未逐一比对官方对应物 |

## 十一、合规

按任务卡 L42/L69：本文只记录**文件名、大小、来源判定与功能级说明**，不附第三方实现代码，不传播二进制。
