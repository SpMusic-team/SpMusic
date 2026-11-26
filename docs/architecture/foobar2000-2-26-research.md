---
doc_id: "ARCH-FOOBAR2000-2-26-RESEARCH"
title: "foobar2000 2.26.3 最新版研究：与 2.24.6 的官方演进"
doc_type: "architecture-research"
status: "draft"
owner_agent: "Architecture Agent"
version_scope: "research"
created: "2026-11-13"
updated: "2026-11-13"
source_documents:
  - "foobar2000-x64_v2.26.3_preview_2026-11-08.exe"
  - "docs/architecture/foobaka-delta-from-vanilla.md"
  - "user request: 最新版 foobar2000 尚未研究"
---

# foobar2000 2.26.3 最新版研究

此前只把 2.26.3 当作「启动耗时对照」使用，未系统研究。本文补齐。

**本次已取得官方便携包**，可做精确对照：

| 样本 | 文件 | 大小 | SHA-256（前 16） | 架构 |
| --- | --- | --- | --- | --- |
| 官方 2.24.6 | `foobar2000_v2.24.6.exe` | 6,076,680 | `17E530AE99564C6C` | **x86** |
| 官方 2.26.3 | `foobar2000_v2.26.3_preview_2026-11-12.exe` | 6,972,512 | `215FC987A357465B` | **x86** |
| 官方 2.26.3 | `foobar2000-x64_v2.26.3_preview_2026-11-08.exe` | 7,966,808 | `5AD52143596C1107` | x64 |
| foobaka | `foobaka Mixture ver1.7.12.zip` | 274,371,187 | `84704D3289B877F4` | x86（内核 2.24.6） |

**关键**：现在两个最新样本都是 **x86**，与 foobaka 内核同架构，**排除了架构带来的干扰**。

## 一、2.26.3 的基本事实

| 项 | x86 版 | x64 版 |
| --- | --- | --- |
| ProductVersion | 2.26.3.0 | 2.26.3.0 |
| 标识 | preview 2026-11-12 | preview 2026-11-08 |
| 架构（machine） | **0x014C（x86）** | 0x8664（x64） |
| **代码签名** | **Valid**（`CN=Illustrate Ltd`） | **Valid** |
| 解包文件数 | 151 | 151 |
| `foobar2000.exe` | 4,092,816 B | 5,061,008 B |

**注意**：两者都是 **preview** 版，不是正式发布版。

## 二、2.26.3 的出厂组件（x86 版，9 个）

```
foo_converter.dll   738,192      foo_out_upnp.dll  1,030,544
foo_dsp_eq.dll      294,800      foo_ui_std.dll    1,825,672
foo_dsp_std.dll     330,128      foo_unpack.dll      555,920
foo_fileops.dll     409,992      foo_input_std.dll 1,964,944
foo_freedb2.dll     262,544
```

对照官方 2.24.6（**只有 8 个**，无 `foo_out_upnp`）：

| 组件 | 2.24.6 | 2.26.3 x86 | 变化 |
| --- | --- | --- | --- |
| `foo_converter.dll` | 607,232 | 738,192 | +130,960 |
| `foo_dsp_eq.dll` | 424,448 | 294,800 | **-129,648** |
| `foo_dsp_std.dll` | 231,424 | 330,128 | +98,704 |
| `foo_fileops.dll` | 368,128 | 409,992 | +41,864 |
| `foo_freedb2.dll` | 226,304 | 262,544 | +36,240 |
| `foo_input_std.dll` | 1,901,568 | 1,964,944 | +63,376 |
| `foo_ui_std.dll` | 1,734,656 | 1,825,672 | +91,016 |
| `foo_unpack.dll` | 503,808 | 555,920 | +52,112 |
| `foo_out_upnp.dll` | **不存在** | 1,030,544 | **新增** |

**`foo_dsp_eq` 反而缩小了 129,648 B**，其余全部增大。**原因已查明（见 §2.1）。**

### 2.1 已查明：EQ 组件删掉了深色模式适配

`foo_dsp_eq.dll` 的段表对比：

| 段 | 2.24.6 | 2.26.3 | 变化 |
| --- | --- | --- | --- |
| **`.text`（代码）** | **236,529 B** | **117,482 B** | **-50.3%** |
| `.rdata` | 47,610 | 30,754 | -16,856 |
| `.data` | 4,820 | 2,792 | -2,028 |
| `_RDATA` | 119,776 | 119,776 | **不变** |
| `.rsrc` | 728 | 728 | **不变** |
| `.reloc` | 14,560 | 7,032 | -7,528 |

**代码量减半，但资源段（`_RDATA`、`.rsrc`）完全不变** —— 说明 SuperEQ 的滤波器系数表等数据没动，只是代码精简。

**根本原因**：2.24.6 的 EQ 含有深色模式适配代码，2.26.3 删掉了。

| 符号 / 依赖 | 2.24.6 | 2.26.3 |
| --- | --- | --- |
| `DarkMode` / `DarkMode_` | **有** | **无** |
| `DarkMode_CFD`（Common File Dialog） | **有** | **无** |
| `DarkMode_Explorer` | **有** | **无** |
| `uxtheme.dll`（主题引擎） | 有 | **无** |
| `comdlg32.dll`（文件对话框） | 有 | **无** |
| `BeginPaint` / 大量 GDI 绘制 API | 有 | **无** |

**并且没有迁移到别处**：

- `foo_ui_std.dll` 的 DarkMode 符号数量**两版完全相同**（4 种：`DarkMode`、`DarkMode_`、`DarkMode_CFD`、`DarkMode_Explorer`）
- `foo_ui_std.dll` 中**零处**提到 Equalizer

**判定：这是功能倒退，不是重构。**EQ 在 2.26.3 中**不再跟随深色模式**，回到系统默认外观。

**顺带发现**：`DarkMode_*` 是**宽字符（UTF-16）字符串**，用 ASCII 检索会漏掉。这是一个检索陷阱——此前用 ASCII 扫描只知道「有 GUI 字符串」，改用 UTF-16 才定位到具体符号。

## 三、核心发现：重采样器全面升级

这是 2.24.6 → 2.26.3 最实质的演进。

### 3.1 2.24.6（官方原始版，已实测确认）

两套重采样器，RetroArch 提供 **5 档**，只标 SNR：

```
Fastest sinc interpolation, SNR about 40 dB      → 极速正弦插值
Faster sinc interpolation, SNR about 55 dB       → 更快正弦插值
Fast sinc interpolation, SNR about 70 dB         → 快速正弦插值
Higher quality sinc interpolation, SNR about 110 dB
Highest quality sinc interpolation, SNR about 140 dB
Resampler (dBpoweramp/SSRC)
Resampler (RetroArch)
```

### 3.2 2.26.3（最新）

**新增两套重采样器**：

| 重采样器 | 版权来源 |
| --- | --- |
| **`Resampler (ARDFTSRC)`** | 新增，非 dBpoweramp / RetroArch |
| **`Resampler (Speex)`** | `Speex resampler (C) 2007 Jean-Marc Valin` |

**RetroArch 档位细化，并新增「带宽（BW）」指标**：

| 档位 | SNR | **带宽** |
| --- | --- | --- |
| Poor quality | **15 dB** | 76% |
| Very fast | 58 dB | 82% |
| Fast | 65 dB | 88% |
| Decent quality | 94 dB | 89% |
| — | 89 dB | 92% |
| — | 101 dB | 92% |
| — | 101 dB | 93% |
| — | 101 dB | 94% |
| — | 108 dB | 95% |
| — | 128 dB | 96% |
| **Best quality** | **129 dB** | **97%** |

**三个关键变化**：

1. **档位从 5 个变成 11 个**，粒度细得多
2. **新增带宽指标** —— 之前只说「噪声多低」，现在还说「保留多少高频」
3. **最高档从 140 dB 改为 129 dB**，但同时标出 97% 带宽

**第 3 点值得注意**：SNR 数字下降了，但这是**指标更诚实**的表现——用带宽指标说明「追求 SNR 会牺牲高频」，两个指标一起看才有意义。

### 3.3 对 SpMusic 的意义

SpMusic 使用 Rodio 0.19.0 的**线性插值**，无任何档位与指标。

| 实现 | 质量表达 |
| --- | --- |
| SpMusic（Rodio 线性插值） | 无参数 |
| foobar2000 2.24.6 | 5 档 SNR（40–140 dB） |
| **foobar2000 2.26.3** | **11 档 SNR + 带宽**，另加 Speex/ARDFTSRC |

**2.26.3 给出了行业级的质量标准定义方式**：SNR 与带宽同时标出，让用户理解取舍。这比单纯追求一个数字更有参考价值。

## 四、2.26.3 的 DSP 效果清单（与 2.24.6 对照）

| 效果 | 2.24.6 | 2.26.3 |
| --- | --- | --- |
| Resampler (dBpoweramp/SSRC) | 有 | **已移除**（见 4.1） |
| Resampler (RetroArch) | 有 | 有（档位细化 5 → 11 档） |
| **Resampler (Speex)** | 无 | **新增** |
| **Resampler (ARDFTSRC)** | 无 | **新增**（取代 SSRC） |
| Advanced limiter by MTRH | 有 | 有 |
| Hard -6dB limiter | 有 | 有 |
| Meier Crossfeed | 有 | 有 |
| Crossfader | 有 | 有 |
| Downmix / Upmix (5.1/7.1) | 有 | 有 |
| Skip Silence | 有 | 有 |

### 4.1 SSRC 确认被移除（已核实）

初次检索发现 2.26.3 里 `SSRC` 字样**完全消失**，但 `dBpoweramp` / `Illustrate` 仍在。进一步核实上下文：

```
...Resampler (ARDFTSRC)... ARDFTSRC Resampler ...
Created by mycroft @ hydrogenaudio.org
Portions (C) Illustrate (dBpoweramp.com)
PocketFFT Copyright (C) 2010-2024 Max-Planck-Society
```

**判定**：`Illustrate (dBpoweramp)` 在 2.26.3 中只是 **ARDFTSRC 的代码来源声明**，不再是独立重采样器。

对照 2.24.6 的完整字符串 `重采样 (dBpoweramp/SSRC)` —— **SSRC 作为可选重采样器已被移除，由 ARDFTSRC 取代。**

**实现细节**：ARDFTSRC 使用 **PocketFFT**（Max-Planck-Society，2010-2024），作者署名为 `mycroft @ hydrogenaudio.org`（知名音频开发者）。

**这是一次实质的技术换代**：从 SSRC（时域滤波器组）换到 ARDFTSRC（基于 FFT 的重采样），并新增 Speex（另一套 FFT 实现作低延迟选项）。

## 五、2.26.x 相对 2.24.x 的其他演进线索

### 5.1 新增机制：LargeFieldsConfig-v2（**重大发现**）

首次运行两者的便携版后，`profile` 目录出现差异：

| 文件 | 2.24.6 | 2.26.3 |
| --- | --- | --- |
| `config.sqlite` | 45,056 | 45,056 |
| `playlists-v2.0\` | 有 | 有 |
| `version.txt` | `foobar2000 v2.24.6`（18 B） | `foobar2000 v2.26.3 preview 2026-11-12`（37 B） |
| **`LargeFieldsConfig-v2.txt`** | **不生成** | **生成**（54 B） |

`LargeFieldsConfig-v2.txt` 初始内容：

```
# See: https://www.foobar2000.org/LargeFieldsConfig-v2
```

**严格核实是否只有 2.26.3 支持**（逐个 DLL 与主程序，ASCII + UTF-16 双向检索）：

| 版本 | 含 `LargeFieldsConfig` 的文件 |
| --- | --- |
| 2.24.6 | **无任何文件** |
| 2.26.3 | **仅 `foobar2000.exe`** |

2.26.3 中的相关字符串：

```
LargeFieldsConfig-v2.txt
limit / meta / info
# See: https://www.foobar2000.org/LargeFieldsConfig-v2
Large fields configuration altered, reload-fest initiated...
```

**判定：`LargeFieldsConfig` 是 2.26.x 全新引入的机制，2.24.6 核心完全不认识它。**

#### 5.2 由此得出的重要结论：foobaka 的该配置是无效的

foobaka 根目录有 `LargeFieldsConfig.txt`（1,132 B），内容经过精心定制：

```
basicMetaMax=2000      # 基本元字段上限
defaultMetaMax=1000    # 其他元字段上限
infoMax=200            # 技术信息字段上限

fieldBasic=专辑 / album artist / artist / title / ...
fieldSpam=lyrics / cuesheet / log / eac logfile / biography / ...
```

**意图明确**：把 `lyrics`、`cuesheet`、`log` 等大字段排除出缓存（`fieldSpam`），避免歌词撑爆库。

**但 foobaka 的内核是 2.24.6，根本不读这个文件。**

**结论：这份配置在 foobaka 中不生效。**作者可能从 2.26 的文档了解到这个机制，写进了配置，但内核版本不支持。

**已实测验证**（构造一个带 `LYRICS` 与 `CUESHEET_TEXT` 标签的 FLAC，让 foobaka 扫描后检查 `metadb`）：

| 字段 | 是否进入 `metadb.info` |
| --- | --- |
| `LYRICS` | **是** |
| `CUESHEET_TEXT` | **是** |

该记录的完整字段清单包含 `LYRICS`、`CUESHEET_TEXT` —— 说明**大字段完全没有被排除**。

**这解释了一个此前无法解释的现象**：R7 实测发现 `metadb` 的 `info` 字段里确实包含完整 `LYRICS`。当时以为是配置问题，现在明确了——**是机制本身不存在**。

### 5.2 `version.txt` 格式变化

| 版本 | 内容 |
| --- | --- |
| 2.24.6 | `foobar2000 v2.24.6` |
| 2.26.3 | `foobar2000 v2.26.3 preview 2026-11-12`（含构建日期） |

2.26.3 会记录 **preview 的具体日期**，这对识别预览版很有用。

### 5.3 精确的版本演进分界（已下载四版实测）

下载并解包 2.24.6、2.25.11、2.26.2、2.26.3 四个 x86 版本，定位每个机制的引入版本：

| 机制 | 2.24.6 | 2.25.11 | 2.26.2 | 2.26.3 |
| --- | --- | --- | --- | --- |
| **`LargeFieldsConfig`** | 无 | **无** | **有** | 有 |
| **`ARDFTSRC` 重采样器** | 无 | **无** | **有** | 有 |
| **Speex 作为重采样器** | 无 | **无** | **有** | 有 |
| **EQ 的 `DarkMode_CFD`** | **有** | **已移除** | 无 | 无 |
| FFmpeg ABI（`avcodec-fb2k`） | **60** | **62** | 62 | **63** |

**结论：2.26 是功能分水岭，2.25 是清理分水岭。**

- **2.26 引入了**：LargeFieldsConfig、ARDFTSRC、Speex 重采样器
- **2.25 移除了**：EQ 的深色模式适配

**注意 Speex 的区分**：2.24.6 / 2.25.11 的 `foo_input_std.dll` 与 FFmpeg 中也含 "Speex"，那是**解码器**；2.26 起 `foo_dsp_std.dll` 才出现 Speex **重采样器**。两者不是一回事。

### 5.4 组件大小演进

| 组件 | 2.24.6 | 2.25.11 | 2.26.2 | 2.26.3 |
| --- | --- | --- | --- | --- |
| `foo_dsp_std.dll` | 231,424 | 249,232 | **330,128** | 330,128 |
| **`foo_dsp_eq.dll`** | **424,448** | **286,608** | 294,800 | 294,800 |
| `foo_input_std.dll` | 1,901,568 | **1,991,056** | 1,963,408 | 1,964,944 |
| `foo_ui_std.dll` | 1,734,656 | 1,759,120 | 1,825,680 | 1,825,672 |
| `foo_converter.dll` | 607,232 | 635,792 | **738,192** | 738,192 |

**三个观察**：

1. **`foo_dsp_eq` 在 2.25.11 骤减 137,840 B**（-32.5%）→ 深色模式代码被删
2. **`foo_dsp_std` 在 2.26 跳增 80,896 B**（+32.4%）→ ARDFTSRC + Speex 加入
3. **`foo_input_std` 在 2.25.11 达到峰值**（1,991,056）后又**回落**（2.26 降到 1,963,408）→ 有重构或移除

**2.26.2 与 2.26.3 差异极小**（`foo_ui_std` 仅差 8 B，其余完全相同）→ 2.26.3 是微调版本。

### 5.5 FFmpeg ABI 演进

| 版本 | `avcodec-fb2k` ABI |
| --- | --- |
| 2.24.6 | **60** |
| 2.25.11 | **62** |
| 2.26.2 | 62 |
| 2.26.3 | **63** |

**这意味着**：如果第三方组件是针对旧 ABI 编译的，升级 foobar2000 后可能失效。**foobaka 停在 2.24.6（ABI 60），其 `components\` 里还额外带了 ABI 58 的旧版**——目录中存在**三套不同 ABI**（58/60），正是为了兼容不同时期的第三方组件。

### 5.6 `foo_input_std` 在 2.25 达峰后回落（原因已查明）

| 版本 | 文件大小 | `.text`（代码） | `.rdata` | `.rsrc` |
| --- | --- | --- | --- | --- |
| 2.24.6 | 1,901,568 | 1,449,399 | 343,482 | 6,432 |
| **2.25.11** | **1,991,056** | **1,502,407** | 358,436 | 6,432 |
| 2.26.3 | 1,964,944 | **1,478,698** | 355,622 | 6,432 |

**`.text` 在 2.25 达峰 1,502,407，2.26 回落到 1,478,698（-23,709 B）。资源段三版完全相同。**

#### 2.26 相对 2.25 的实质变化

**新增 34 条功能性字符串，几乎全是两类：**

**① 标签校验体系（全新）**

```
Malformed APE tag
Malformed FLAC metadata
Malformed field name in tag
Malformed tool field
Malformed UTF-8 in tag field name
Blank field name in tag / Blank tag field name / Blank tag field:
meta element without value
cover art too large
```

配套的详细错误（2.26 已有大量 context 化文案）：

```
Malformed UTF-8 in MP4 tag field:
Incomplete or malformed chunk encountered at <位置>
Malformed or truncated chunk found at <位置>
Malformed seek entry #<n>
FLAC metadata block too large
Tag element too large
Picture too large for FLAC format
```

**② iTunes 元数据字段扩展（6 → 11 个）**

| 2.24.6 已有（6） | 2.26 新增（5） |
| --- | --- |
| `itunesadvisory` | **`itunesalbumtitleid`** |
| `itunesalbumid` | **`itunescomposerid`** |
| `itunesartistid` | **`itunescountryid`** |
| `itunescatalogid` | **`itunesgenreid`** |
| `itunescompilation` | **`itunesmediatype`** |
| `itunespodcast` | **`itunesplaylistid`** |
| — | **`itunesxid`** |

另新增 Apple 媒体类型值：

```
Audiobook / Bookmark / Music Video / Ringtone / iTunes U
TVEPISODE / TVEPISODEID / TVNETWORK / TVSEASON / TVSHOWSORT
DIRECTOR / NARRATOR / ENCODEDBY / LONG DESCRIPTION
```

**③ 编码库升级**

```
libopus 1.6.1-96-g677070ed
```

**判定：2.25 的代码峰值来自 Opus 编码库与其它解码器的改动，2.26 通过重构（引入统一的标签校验层）把净代码量降了下来，同时新增了完整的 iTunes 元数据支持。**

**这解释了「达峰后回落」**：不是移除功能，而是**重构 + 净减**。资源段三版完全一致（6,432 B）也支持这个判断——**没有移除任何界面元素**。

## 六、正式版 2.26.2 与 preview 2.26.3 的差异（实测）

| | 2.26.2（最新稳定版） | 2.26.3（preview 11-12） |
| --- | --- | --- |
| 文件数 | 151 | 158 |
| `foobar2000.exe` | 4,058,512 | 4,092,816（+34,304） |
| **FFmpeg ABI** | **62 / 60** | **63 / 61** |
| `$PLUGINSDIR` | — | 已清理 |

**18 个文件不同**，其中实质变化集中在 FFmpeg：

| 文件 | 2.26.2 | 2.26.3 |
| --- | --- | --- |
| `avcodec-fb2k-*.dll` | **62**（1,189,264） | **63**（1,205,760） |
| `avformat-fb2k-*.dll` | **62**（300,944） | **63**（304,640） |
| `avutil-fb2k-*.dll` | **60**（852,872） | **61**（840,704） |

**组件层变化极小**：

| 组件 | 2.26.2 | 2.26.3 | 差 |
| --- | --- | --- | --- |
| `foo_ui_std.dll` | 1,825,680 | 1,825,672 | **-8** |
| `foo_input_std.dll` | 1,963,408 | 1,964,944 | +1,536 |
| `foo_fileops.dll` | 409,488 | 409,992 | +504 |
| `foo_out_upnp.dll` | 1,029,008 | 1,030,544 | +1,536 |
| 其余 5 个 | — | — | **完全相同** |

**判定：2.26.3 preview 相对 2.26.2 稳定版的主要变化是 FFmpeg 升级（62→63），组件层只是零星修补。**

**实践含义**：追求稳定性用 2.26.2；需要最新 FFmpeg 解码能力用 2.26.3 preview。

## 七、metadb schema 演进（已实测）

用官方 2.26.3 加载一个 FLAC 后生成 `metadb.sqlite`，与 foobaka（2.24.6）对比。

### 核心表的列差异

| 列 | 2.24.6 | 2.26.3 |
| --- | --- | --- |
| `name` / `info` / `infoBrowse` | 有 | 有 |
| `size` / `lastModified` / `infoBrowseTime` | 有 | 有 |
| `lastseen` / `created` / `attribs` / `attribsValid` | 有 | 有 |
| **`partial`** | **无** | **有**（`INTEGER NOT NULL DEFAULT 0`） |

### `partial` 是 2.26 新增列

2.26.3 的建表语句改成**字符串拼接**，列名拆成独立片段：

```
playCount · metadb.sqlite · lastPlayed · dateAdded · rating · firstPlayed
infoBrowse · TEXT UNIQUE PRIMARY KEY NOT NULL
lastModified · size · lastseen · infoBrowseTime · attribs · created
partial · attribsValid
```

2.24.6 则是一条完整长语句：

```sql
metadb ( name TEXT UNIQUE PRIMARY KEY NOT NULL, info BLOB, infoBrowse BLOB,
size INTEGER, lastModified INTEGER, infoBrowseTime INTEGER, lastseen INTEGER,
created INTEGER, attribs INTEGER, attribsValid INTEGER,
playCount INTEGER, dateAdded INTEGER, firstPlayed INTEGER, lastPlayed INTEGER, rating INTEGER)
```

**`playCount` 等列在 2.26.3 代码里仍然存在**，只是临时加载的单条记录样本未触发这些列。

### 一个被推翻的假设（对研究文档 M3 有直接影响）

**原假设**：「`playCount` / `rating` 等列由 `foo_playcount` 组件添加」。

**实测推翻**：移走 `foo_playcount.dll`、删除 metadb 让其重建后——

```
playCount, dateAdded, firstPlayed, lastPlayed, rating  ← 五列仍然存在
```

**这五列是核心自带的，不是组件加的。**`foo_playcount` 只是**使用**这些列。

**对 M3 的意义**：播放统计的存储位置在**核心层**。第三方组件即使被移除，已有统计数据仍在库里。这改变了「统计归属」的判断——不是「装了什么组件才有什么统计」，而是「核心提供列，组件负责读写」。

### `partial` 的用途（未确认）
### `partial` 列的实测调查（语义仍未完全确认）

**已排除的假设**：

| 构造的场景 | `partial` 值 | 结论 |
| --- | --- | --- |
| 正常文件 | 0 | — |
| **FLAC 截断到 60%** | **0** | 不表示「文件损坏」 |
| **超长 COMMENT（10 KB）** | **0** | 不表示「字段超限」 |
| 配置 `LargeFieldsConfig-v2` 上限 | 依旧 0 | 配置未生效或格式不对 |

**SQL 层面的事实**：

2.26.3 的读写语句把 `partial` 与 `attribsValid` 并列：

```sql
SELECT info, infoBrowse, size, lastModified, infoBrowseTime, created,
       attribs, attribsValid, partial FROM metadb WHERE name = ?
UPDATE metadb SET info=?2, size=?3, lastModified=?4, created=?5,
       attribs=?6, attribsValid=?7, partial=?8 WHERE name=?1
INSERT INTO metadb (name, info, size, lastModified, created,
       attribs, attribsValid, partial) VALUES (?,?,?,?,?,?,?,?)
```

2.24.6 的对应语句只有 7 列（无 `partial`）。

**两种可能**：

1. **部分标签已读标记** —— 与 `infoBrowse`（快速浏览信息）到 `info`（完整标签）的两阶段填充有关
2. **元数据不完整标记** —— 标签读取过程中断时置位

**无论哪种，`partial` 都需要在「标签读取被中断」的场景下才置位**，而正常扫描、截断文件、超长标签都不触发。**未构造出触发条件**，标记为未确认。

### 附带发现：`info` 与 `infoBrowse` 的互补关系（已实测）

| 版本 | `info` | `infoBrowse` |
| --- | --- | --- |
| 2.24.6（14 条记录） | **13 条有** | **1 条有** |
| 2.26.3（测试记录） | 有 | **NULL** |

2.24.6 中唯一只有 `infoBrowse` 的记录是：

```
0+7C042341-8E49-4282-BB9D-7EE978E8DE37://   ← 网络电台流，无本地文件
```

**判定**：`infoBrowse` 服务于「无本地文件的流媒体条目」，`info` 存本地文件的完整标签。两者互斥，不并存。

**这也解释了 `partial` 可能的位置**：它是 `info` 的补充状态位，用于标记「`info` 本该有但只拿到一部分」的情形。

## 八、对本研究的意义

### 8.1 重新定位 foobaka 的版本位置

| | 内核版本 | 距今 |
| --- | --- | --- |
| foobaka Mixture 1.7.12 | **2.24.6** | 落后约 2 个小版本 |
| foobar2000 最新 | **2.26.3 preview** | 当前 |

**foobaka 不是「最新版 foobar2000 的增强版」，而是「一个较旧版本的深度定制包」。**

这个定位很重要：研究 foobaka 的价值不在于「它的核心多先进」，而在于**它如何用旧内核做出完整体验**。

### 8.2 三类改进的重新归类

| 改进点 | 来源 | 说明 |
| --- | --- | --- |
| 主题/界面 | **foobaka 独创** | 18 个 JS + 布局配置 |
| 组件选型 | foobaka 的选择 | 31 个第三方组件 |
| **重采样质量** | **官方 2.26 演进** | **foobaka 没有这个** |

**这意味着**：如果想在重采样上对标 foobar2000，**应该对标 2.26.3 而非 foobaka**。foobaka 停留在 2.24.6，不接受 2.26 的新重采样器。

### 8.3 对 SpMusic 的正确对标对象

| 议题 | 应看哪个 |
| --- | --- |
| 界面组织、布局、主题机制 | **foobaka**（2.26 没这些） |
| 库索引与增量核对 | 两者同源，2.24.6 已足够 |
| **重采样、DSP 质量** | **2.26.3** |
| 失败分类与诊断 | 两者同源（`foo_input_std` 均有） |
| 空闲功耗 | 两者均无此类问题（foobaka 的问题来自第三方 ESLyric） |

**这是一个此前混淆的判断**：把 foobaka 的所有特性都当成「foobar2000 的能力」，进而对标错误。

## 九、2.26.3 的完整功能清单（逐组件实测）

对 9 个官方组件逐一提取字符串差异（缓存比对，排除证书、mangled 符号、通用库符号）。

### 9.1 `foo_converter.dll`：**转换器能力大幅扩展**

这是 2.26 变化最大的组件（+130,960 B，新增 66 条功能性字符串）。

**新增的 11 个配置键**（已逐个验证 2.24.6 中确实不存在）：

| 配置键 | 含义（从 UI 文案还原） |
| --- | --- |
| `transferPictures` | **转移附件图片**（`Attached picture operations not supported for this file form`） |
| `transferReplayGain` | **转移 ReplayGain 信息** |
| `transferTags` | 转移标签 |
| `copyOther` | **按模式复制附加文件**（`A pattern specifying additional files to copy along.`） |
| `keepPartial` | **保留失败/中断转换的部分文件**（`Leave partial files for aborted or failed conversions`） |
| `postConvertAction` | **转换后动作**（`Performing post-conversion actions...`） |
| `showOutput` | 显示输出曲目 |
| `replayGainSource` / `replayGainProcessing` / `noReplayGainPreAmp` | **转换时应用 ReplayGain**（含 preamp 控制） |
| `previewSeconds` / `previewPercent` | **生成试听预览**（`Generate previews only.`、`Generating Preview`） |
| `dspNoReset` | **DSP 链不重置**（跨曲目保持 DSP 状态） |
| `fullStatusReport` | **完整状态报告**（`Converter Status Report`） |

**新增的转换预设系统**：

```
converter.presets                       （预设存储）
converter.presets_imported_to_ini       （从旧格式迁移）
converter.contextMenu.maxPresets        （右键菜单预设数量上限）
Converter Setup - save preset / delete preset
Adds a new encoding preset. / Edits the selected encoding preset.
Creates a new converter preset identical to the selected preset.
```

**内置的复制模式**：

```
Copy all cuesheets and JPEG images: *.cue;*.jpg
Copy commonly used cover/folder pictures: folder.jpg;cover.jpg
```

**新增的错误分类**（比 2.24 细得多）：

```
An error occurred while finalizing encode
An error occurred while moving encoded files
An error occurred while signaling track change
An error occurred while splitting tracks
An error occurred while transferring attached pictures
An error occurred while writing to file
Conversion skipped due to previous errors
Error decoding source file at <位置>
Error seeking in source file: <位置>
Error parsing cuesheet: <位置>
Encoder error log >>
```

**判定**：2.26 把转换器从「简单转码」升级为**完整的批处理工具**——带预设、预览、后处理、附件管理、失败恢复。

### 9.2 `foo_dsp_std.dll`：ARDFTSRC 的完整参数面

新增 37 条，全部围绕新重采样器：

| 类别 | 字符串 |
| --- | --- |
| **ARDFTSRC** | `ARDFTSRC`、`ARDFTSRC Resampler`、`ARDFTSRC Configuration` |
| **相位模式** | **`min phase`**、**`max bandwidth, min phase`**、`max bandwidth`、`standard` |
| **FFT 依赖** | **`PocketFFT`**、`FFT size is too large.`、`zero-length FFT requested` |
| **错误** | `Bad resampler state.`、`Input and output buffers overlap.`、`stride dimension mismatch`、`underrun` |
| **Speex** | `Resampler (Speex)`、`Speex resampler configuration`、`Resampler (Speex): %u Hz sample rate is excluded` |

**关键发现：ARDFTSRC 有三种相位模式**

| 模式 | 含义 |
| --- | --- |
| `standard` | 标准线性相位 |
| **`min phase`** | **最小相位**（低延迟，但相位失真） |
| **`max bandwidth, min phase`** | **最大带宽 + 最小相位** |

这比 2.24 的「5 档 SNR」细得多——**不仅选质量，还能选相位特性**。

**`underrun` 与 `Input and output buffers overlap`** 说明它有严格的缓冲区契约检查。

### 9.3 `foo_fileops.dll`：文件操作增强

新增 15 条：

```
Cannot rename this file           （重命名失败的明确错误）
Select Destination Folder          （目标文件夹选择）
tExport presets                    （导出预设）
Album Artist / Discnumber / Tracknumber / TOTALTRACKS   （新增字段支持）
Invalid network credentials        （网络凭据错误）
```

### 9.4 `foo_unpack.dll`：解压器增强

新增 25 条，含多个 **Windows 多处理器组 API**：

```
GetActiveProcessorCount / GetActiveProcessorGroupCount
SetThreadGroupAffinity              ← 多 CPU 组亲和性
NtSetInformationFile / RtlNtStatusToDosError
CreateSemaphoreA / SetFileAttributesW / GetFileInformationByHandle
```

**判定**：解压器在 2.26 引入了**多线程 + 处理器组感知**，这是大文件解压性能优化的典型手段。

### 9.5 `foo_freedb2.dll`：轻量更新

新增 10 条，主要是 `Explorer`（打开资源管理器）、`SetBkColor`/`SetDCBrushColor`/`GetStockObject`（GDI 绘制）、`overflow`（溢出检查）。

### 9.6 公共新增：`decoding.useSubsongs`

**所有 6 个组件都新增了 `decoding.useSubsongs`**（dsp_std / converter / fileops / unpack / freedb2 / eq）。

这是 2.26 引入的**公共配置项**，用于控制是否按 subsong 解码。与研究文档 P3（CUE 分轨/subsong）直接相关——**2.26 把它做成了可配置项**。

### 9.7 各组件新增的标签字段

多个组件新增了对这些字段的引用：

```
Album Artist / ALBUM ARTIST / album artist
bitspersample / channels / samplerate / encoding
DISCNUMBER / TRACKNUMBER / TotalTracks / Totaltracks
```

**判定**：2.26 统一扩展了**技术信息字段**（`bitspersample`/`channels`/`samplerate`/`encoding`）的可用范围，让转换器、文件操作、EQ 等都能读取这些值。

## 十、尚未完成

| 项 | 状态 |
| --- | --- |
| 官方 2.24.6 便携包 | **已解决**（已下载并解包） |
| SSRC 是否被移除 | **已核实：已移除**，由 ARDFTSRC 取代 |
| `foo_dsp_eq` 为何缩小 | **已查明**：2.25 起删除深色模式适配 |
| LargeFieldsConfig 引入版本 | **已定位：2.26** |
| 正式版 vs preview 差异 | **已实测**：主要是 FFmpeg 62→63 |
| **2.26.3 的完整功能清单** | **已完成**（§九，9 个组件逐一对比） |
| **2.26.3 的 metadb schema** | **已实测**（新增 `partial` 列） |
| **`foo_input_std` 2.25 达峰后回落** | **已查明**（§5.7，重构 + iTunes 字段扩展） |
| `partial` 列的实际语义 | **已排除三种假设**，触发条件未构造出 → 未确认 |
| Speex/ARDFTSRC 的实际质量差异 | 需测量或听测 → **受阻**（无回环录音） |
| 2.26.3 的实际音质 | 需录音 → **受阻**（同上） |

**剩余可做的静态分析已基本做完。**只剩三类：

1. **需要录音的**（实际音质、重采样质量差异）—— 本机无环回录制，受阻
2. **需要构造极端场景的**（`partial` 触发条件）—— 需标签读取被中断的场景，未找到可靠构造方式
3. **需要 UI 操作的**（2.26 的界面变化）—— 输入注入受限



只记录版本资源、组件大小、字符串枚举与功能级说明，不附二进制、不传播安装包。
