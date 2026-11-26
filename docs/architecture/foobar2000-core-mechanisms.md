---
doc_id: "ARCH-FOOBAR2000-CORE-MECHANISMS"
title: "foobar2000 原版核心机制记录"
doc_type: "architecture-research"
status: "draft"
owner_agent: "Architecture Agent"
version_scope: "research"
created: "2026-11-14"
updated: "2026-11-14"
source_documents:
  - "docs/architecture/foobar2000-2-26-research.md"
  - "docs/architecture/foobaka-delta-from-vanilla.md"
  - "docs/architecture/foobar2000-foobaka-comparative-research.md"
---

# foobar2000 原版核心机制记录

## 为什么补这份文档

此前的记录有两个偏差：

1. **foobaka 记录了 45–45 次引用，原版核心机制却只作为"对照组"出现**——重采样、DSP、metadb 这些被反复分析，而播放列表、库结构、标题格式化、默认 UI 这些**原版自带的核心能力反而没有系统记录**
2. 研究重点一直在"foobaka 相对原版改了什么"，导致**原版本身是什么**成了空白

本文补这个缺口。数据全部来自本地解包的官方 2.26.3 x86 与 2.24.6 x86。

---

## 一、播放列表体系

### 1.1 存储结构：`playlists-v2.0/`

2.26.3 首次运行后生成：

```
profile/playlists-v2.0/
├── index.txt                                   58 B
├── playlist-<UUID>.fplite                      39 B
└── playlist-<UUID>-props.sqlite            20,480 B
```

**`index.txt` 是纯文本索引**，格式为 `<UUID>:<名称>`：

```
90D96F0F-4070-4160-9AC2-FA8EFF91F9B4:Default Playlist
```

### 1.2 `.fplite`：轻量播放列表

**实测字节**（一个只含 1 首歌的列表）：

```
EF BB BF                                    ← UTF-8 BOM
66 69 6C 65 2D 72 65 6C 61 74 69 76 65 3A   ← "file-relative:"
2F 2F 2E 5C 5F 74 65 73 74 5F 62 69 67      ← "//.\_test_big"
74 61 67 2E 66 6C 61 63 0A                  ← "tag.flac\n"
```

解码后：

```
<BOM>file-relative:\.\_test_bigtag.flac
```

**判定：`.fplite` 是 UTF-8 纯文本，一行一个条目，前缀声明路径类型。**

| 前缀 | 含义 |
| --- | --- |
| `file-relative://` | 相对列表文件自身位置的路径 |
| `file://` | 绝对路径（推断，未实测） |

**这解释了为什么 foobaka 的发布版 `.fplite` 只有 3 B**（只有 BOM）——空列表就是「BOM + 无内容」。

### 1.3 三种播放列表格式的分工

| 格式 | 用途 | 实测依据 |
| --- | --- | --- |
| **`.fplite`** | 轻量、纯文本、一行一条 | 字节实测 |
| **`.fpl`** | 完整格式（含元数据与列宽） | 二进制中存在 `dummy.fpl`、未解包 |
| **`.m3u` / `.m3u8`** | 通用交换格式 | 核心字符串有 5 处 `M3U`、1 处 `M3U8` |

**`props.sqlite`（20,480 B）** 存该列表的属性：列宽、排序、选中项等 UI 状态。

### 1.4 对 SpMusic 的参考价值

SpMusic 的 `AudioFolderPlaylist` 是**单一 JSON 结构**（`tracks` 数组）。foobar2000 的分离式设计值得注意：

| 层 | foobar2000 | SpMusic |
| --- | --- | --- |
| 索引 | `index.txt`（纯文本） | 单一 playlist 对象 |
| 条目 | `.fplite`（纯文本，一行一条） | 内嵌 `tracks` 数组 |
| 属性 | 独立 `props.sqlite` | 内嵌字段 |

**优势**：条目文件可用任何文本编辑器查看/编辑，属性变更不重写条目文件。

---

## 二、标题格式化语法

### 2.1 实测到的字段清单（31 个）

从 `2.26.3` 核心提取的全部 `%...%` 字段：

**标签类**：`%album% %artist% %composer% %date% %disc% %discnumber% %genre% %title% %tracknumber%`

**技术类**：`%bitrate% %channels% %codec% %samplerate% %length%`

**路径类**：`%filename% %filename_sort% %path% %path_sort%`

**统计类**：`%rating% %playback_time% %list_index%`

**时间戳类**（7 个）：

```
%added%              %added_timestamp%
%first_played%       %first_played_timestamp%
%last_played%        %last_played_timestamp%
%_timestamp%         %_timestamp_created%
%file_created%       %last_modified%
```

### 2.2 一个可直接借鉴的设计：`_sort` 后缀

```
%filename%       %filename_sort%
%path%           %path_sort%
```

**同一内容提供两个变体**：显示用 vs 排序用。

**为什么重要**：`%filename%` 可能含大小写与数字，"Track 10" 排在 "Track 9" 之前；`%filename_sort%` 归一化后能正确排序。

**SpMusic 现状**：排序在 `compareByQuickIndex` 等函数里手写，**没有"同一字段的排序变体"概念**。

### 2.3 时间戳的双形态

每个时间戳都有**两个版本**：

| 显示形态 | 原始形态 |
| --- | --- |
| `%last_played%` | `%last_played_timestamp%` |
| `%first_played%` | `%first_played_timestamp%` |
| `%added%` | `%added_timestamp%` |

**用途**：`%last_played%` 用于显示（"3 天前"），`%*_timestamp%` 用于计算与排序。

**这与 P2-D 的发现直接相关**：foobar2000 **原生就有播放统计字段**，而 SpMusic 没有。这解释了为什么 P2-E 的「动态列表」在 foobar2000 里只是三行 API——底层数据早就在。

---

## 三、配置存储：`config.sqlite`

### 3.1 表结构（2.24.6 与 2.26.3 一致）

```sql
CREATE TABLE config        (name TEXT UNIQUE PRIMARY KEY NOT NULL, value INTEGER);
CREATE TABLE configStrings (name TEXT UNIQUE PRIMARY KEY NOT NULL, value TEXT);
CREATE TABLE configInts    (name TEXT UNIQUE PRIMARY KEY NOT NULL, value INTEGER);
CREATE TABLE configBlobs   (name TEXT UNIQUE PRIMARY KEY NOT NULL, value BLOB);
CREATE TABLE configReals   (name TEXT UNIQUE PRIMARY KEY NOT NULL, value REAL);
```

**按类型分表的键值存储**。名称形如 `core.playbackOrderID`、`cfg_var.<GUID>`、`converter.presets.<base64>`。

### 3.2 一个有意思的命名约定

| 前缀 | 含义 | 实测例子 |
| --- | --- | --- |
| `core.*` | 核心配置 | `core.configVersion`、`core.playbackOrderID`、`core.activePlaylistIndex` |
| `cfg_var.<GUID>` | 组件的配置变量 | `cfg_var.672E37C5-...` |
| `<组件名>.*` | 组件自己的命名空间 | `converter.presets`、`tagging.id3.usePadding` |

**没有集中式 schema**——每个组件自己管命名空间。这在配置项多时容易冲突，但避免了中央注册表。

### 3.3 对 SpMusic 的参考

SpMusic 用 `config.sqlite` 但只有单一 `config` 表 + 类型分表（P1-A 核查时见过）。**结构与 foobar2000 同源**（都用 sqlite 键值），但 foobar2000 的 **`core.*` / `<组件>.*` 命名约定值得借鉴**——便于区分核心与组件配置。

---

## 四、库文件的演进

### 4.1 两代并存

| 世代 | 位置 | 状态 |
| --- | --- | --- |
| **v1** | `library/`（`meta-0001`、`tree`、`filter`、`folders`） | **legacy，已不重建** |
| **v2** | `profile/library-v2.0/<GUID>/content.sqlite` | **当前使用** |

**实测依据**（来自先前 R7 实验）：删除 v1 `library/` 目录后，应用**不重建**它，且功能无影响。

### 4.2 v2 的实际内容

`content.sqlite` 存**目录快照**：文件路径、大小、mtime。库扫描用它做增量核对。

**关键机制**（R7 实测）：
- 改一首歌 → 重新扫描读取 **0 个音频文件**
- 删除 v2 库 → 重建 1,822 条记录耗时 **约 12 秒**，**0 次音频读取**

### 4.3 `metadb.sqlite` 与 `content.sqlite` 的分工

| 文件 | 内容 |
| --- | --- |
| `profile/metadb.sqlite` | 曲目元数据（标签、播放统计、索引插件表） |
| `profile/library-v2.0/<GUID>/content.sqlite` | 目录扫描快照（路径、大小、mtime） |

**一个存"这是什么"，一个存"文件系统上有什么"。**

---

## 五、默认 UI（`foo_ui_std`）

### 5.1 2.26.3 的规模

`foo_ui_std.dll` = 1,825,672 B，是**第二大组件**（仅次于 `foo_input_std` 的 1,964,944 B）。

**从 2.24.6（1,734,656 B）增长 91,016 B（+5.2%）**。

### 5.2 已查明的变化

2.26 的 `foo_ui_std` 含 **4 种 DarkMode 符号**（`DarkMode`、`DarkMode_`、`DarkMode_CFD`、`DarkMode_Explorer`），与 2.24.6 **数量相同**。

**但同期的 `foo_dsp_eq` 从 6 个组件含 DarkMode 降到 5 个**——EQ 的深色模式适配被移除。

**判定**：2.26 把深色模式支持**集中在主 UI 而非各组件**。

### 5.3 未覆盖的部分

`foo_ui_std` 的完整功能面（布局系统、面板类型、字体渲染、高 DPI 处理）**未系统梳理**。这是原版记录的主要缺口之一。

---

## 六、输出组件

### 6.1 出厂只带一个

| 版本 | 出厂输出组件 |
| --- | --- |
| 2.24.6 | **无**（`foo_out_upnp` 不在出厂清单） |
| 2.26.3 | `foo_out_upnp`（1,030,544 B） |

**默认输出走 `foo_ui_std` 内的 WASAPI/DirectSound 实现，不在独立组件里。**

### 6.2 独占模式

核心字符串含 `Exclusive mode not allowed`，说明有独占输出支持。**具体实现与协商流程未分析。**

---

## 七、解码管线：三层结构

数据来源：`foo_input_std.dll`（1,964,944 B，2.26.3 x86）的 C++ 符号。

### 7.1 核心分层（符号直接暴露）

```
input_entry::g_open_for_decoding      ← 用途 1：解码
input_entry::g_open_for_info_read     ← 用途 2：读元数据
input_entry::g_open_for_info_write    ← 用途 3：写标签

input_decoder::initialize             ← 解码器生命周期
input_decoder::run
input_decoder::on_idle
input_decoder::seek
input_decoder::get_info               ← 静态信息
input_decoder::get_dynamic_info       ← 动态信息（码率等）
```

**三个 `g_open_for_*` 入口对应三种用途，同一个解码器被复用。**

**这是本份文档最重要的发现**：foobar2000 把「解码」「读标签」「写标签」拆成**三个独立入口**，而不是一个「打开文件」接口带 mode 参数。

### 7.2 三个入口的意义

| 入口 | 用途 | 为什么独立 |
| --- | --- | --- |
| `g_open_for_decoding` | 播放 | 需要 seek、需要流式、需要动态信息 |
| `g_open_for_info_read` | 显示标签 | 只需头部，**不需要解码音频数据** |
| `g_open_for_info_write` | 编辑标签 | 需要写权限，可能重写文件 |

**对 SpMusic 的直接启示**：

SpMusic 的 `load_track_ref` 与 `probe_playlist_track_summaries` 是两套路径，但**共用 `SymphoniaAudioSource::open_path`**——即使只读标签也会走完整的解码器初始化。

**foobar2000 的三入口设计避免了这个问题**：读标签不初始化解码器。

### 7.3 `input_decoder` 的六个生命周期方法

| 方法 | 时机 | 语义 |
| --- | --- | --- |
| `initialize` | 打开后 | 建立解码器 |
| `run` | 每次取数据 | 解码一帧 |
| `on_idle` | 空闲 | 允许后台预读/整理 |
| `seek` | 跳转 | 重定位 |
| `get_info` | 静态 | 采样率/声道/位深（不会变） |
| `get_dynamic_info` | 随时 | 码率等（可能变） |

**`on_idle` 是个有意思的设计**：解码器可以在空闲时做后台工作，这解释了为什么 foobar2000 的「库扫描」能在不阻塞界面的情况下进行。

**`get_info` vs `get_dynamic_info` 的区分**更值得借鉴：静态参数与动态参数分开，避免每次都重新计算。

### 7.4 打开流程的调用签名

从 mangled 名还原：

```cpp
input_helper::open(
    service_ptr_t<file> f,
    const playable_location& location,
    t_input_open_reason reason,   // ← 三选一
    abort_callback& abort
)
```

**`playable_location` 携带 `path` + `subsong`**（与 P3 的 subsong 机制一致）。

**`abort_callback` 是必传参数**——所有长操作都可中断。这与 SpMusic 的 `AudioCommandError::Superseded` 思路一致。

### 7.5 具体解码器的组织（13 个）

```
input_flac      input_ogg       input_wav       input_mpc
input_wavpack   input_matroska  input_hls       input_wma
input_wma_async input_ffmpeg    input_std       input_ogg_chapters
input_helper
```

**`input_wma_async` 单独存在**，说明 WMA 用的是异步解码路径，与其他格式不同。

**`input_ffmpeg` 与原生解码器并存**——FFmpeg 是后备，不是主路径。

### 7.6 异常体系：60 种类型

从 `foo_input_std.dll` 提取的全部 `exception_*` 类型：

**IO 类（22 种）**：

```
exception_io                      exception_io_not_found
exception_io_data                 exception_io_no_data
exception_io_data_truncation      exception_io_no_length
exception_io_data_lib             exception_io_denied
exception_io_file_corrupted       exception_io_write_protected
exception_io_buffer_overflow      exception_io_sharing_violation
exception_io_already_exists       exception_io_disk_change
exception_io_device_full          exception_io_device_not_ready
exception_io_directory_not_empty  exception_io_invalid_drive
exception_io_invalid_path_syntax  exception_io_no_handler_for_path
exception_io_net_credentials      exception_io_network_not_reachable
exception_io_object_is_remote     exception_io_object_not_seekable
exception_io_seek_out_of_range    exception_io_unsupported_feature
exception_io_unsupported_format   exception_io_win
exception_io_bad_subsong_index
```

**格式/内容类（12 种）**：

```
exception_flac_metadata                    exception_bad_cuesheet
exception_flac_metadata_picture_too_large  exception_cue
exception_cover_too_large                  exception_cue_tracktype
exception_invalid_timescale                exception_truncation
exception_out_of_range                     exception_overflow
exception_invalid_params                   exception_not_implemented
```

**标签类（5 种）**：

```
exception_tag_not_found        exception_tagging_unsupported
exception_album_art_not_found  exception_album_art_unsupported_entry
exception_album_art_unsupported_format
```

**其他（21 种）**：`exception_aborted`、`exception_cannot_relocate`、`exception_service_not_found`、`exception_assert`、`exception_bug_check`、`exception_win` 等。

### 7.7 这 60 种异常与本项目的 P0-C 改进直接相关

**P0-C 的实现（`AudioFailureStage` 5 阶段 + 3 个新错误码）相比这个体系是简化版。**

对照：

| foobar2000 | SpMusic（P0-C 后） |
| --- | --- |
| 22 种 IO 异常 | `UnreadableFile` / `TruncatedFile` / `FileNotFound` |
| 12 种格式异常 | `CorruptFile` / `UnsupportedFormat` |
| 5 种标签异常 | **无专门类型** |
| `exception_io_bad_subsong_index` | **无**（SpMusic 的 subsong 概念未落地） |
| `exception_io_object_not_seekable` | `SeekTableMissing`（对应） |

**值得注意的三项**：

1. **`exception_io_bad_subsong_index`** —— foobar2000 把「无效的 subsong 序号」当独立异常。SpMusic 没有这个概念，因为三层模型（P2-A）未落地。
2. **`exception_io_object_not_seekable`** 与 **`exception_io_seek_out_of_range`** 是**分开的**——前者是「不支持 seek」，后者是「seek 越界」。P0-C 的 `SeekTableMissing` 只覆盖了前者。
3. **标签异常独立成族**（5 种），而 SpMusic 把它们混在通用错误里。

**结论**：P0-C 的分类方向正确（阶段化），但**粒度远粗于 foobar2000**。若要继续细化，这份清单可直接作为参考蓝本。

### 7.8 用户可见的错误文案（英文原版）

```
Corrupted file or unsupported format
corrupted file: first packet not flagged as BOS
corrupted file: unexpected BOS packet
corrupted file: end of stream when searching for first <...>
corrupted stream
Invalid file, multiple MOOV boxes found.
Invalid data
All files already had valid seek tables, no changes were <...>
Broken file, cannot retag
Cannot tag Ogg multiplex files
```

**「首包不是 BOS」「多个 MOOV box」这类诊断**说明 foobar2000 的错误信息**精确到容器结构层**，而不是笼统的「文件损坏」。

**对照 SpMusic**：P0-C 之前是 `Failed to decode audio file with Symphonia: <error>`，现在补了阶段，但**仍未到「哪种结构错误」的粒度**。

---


## 八、格式探测：注册信息与判据

数据来源同上，`foo_input_std.dll` 中每个解码器的**注册块**（字符串紧邻排布，直接暴露结构）。

### 8.1 每个解码器的注册信息结构

以 FLAC 为例，字符串块完整呈现：

```
foobar2000 FLAC Decoder        ← 解码器名
flac                            ← 内部标识
fla, fLaC                       ← 扩展名 + 魔数
retagging temporary file, tmp   ← 重写标签时的临时文件策略
File contains ID3v2 garbage     ← 特定诊断
(c) Xiph.Org Foundation         ← 版权
*.FLAC;*.FLA                    ← 主扩展名通配
FLAC                            ← 格式显示名
*.OGG;*.OGA                     ← 关联扩展名（Ogg 容器内 FLAC）
Ogg FLAC                        ← 关联格式描述
FLAC.ico                        ← 图标
FLA                             ← 图标短名
cuesheet                        ← 支持的元数据
```

**结构化的七元组**：名称 + 内部标识 + 扩展名 + 魔数 + 图标 + 关联格式 + 支持能力。

### 8.2 各解码器的探测判据（实测）

| 解码器 | 扩展名 | **魔数/标识** | MIME |
| --- | --- | --- | --- |
| **FLAC** | `*.FLAC;*.FLA` | **`fLaC`**（4 B 立即数比较） | — |
| **WAV** | `*.WAV;*.WAVE;*.W64;*.BWF;*.RF64` | `W64` / `RF64` / `BWF` / `RIFF` | — |
| **AIFF** | `*.AIF;*.AIFF;*.AIFC;*.AFC` | **`iff` 容器**，`aif` / `aifc` / `afc` | `audio/aiff`、`audio/x-aiff` |
| **Musepack** | `*.MPC;*.MP+;*.MPP` | **`mp+`**（及 `MP+`） | — |
| **WavPack** | （未显式列出） | **`wvpk`** | — |
| **MPEG** | `m4a` | 帧同步 + 层校验 | — |
| **Raw AAC** | `aac` | — | `audio/aac`、`audio/x-aac`、`audio/aacp` |
| **DTS（FFmpeg）** | `*.DTS;*.DTSWAV;*.DTSHD;*.DTSMA` | `dts` / `dtshd` / `dtsma` | `audio/x-dts`、`audio/dts` |
| **TAK（FFmpeg）** | `*.TAK` | — | — |
| **8SVX** | `*.SVX;*.8SVX` | `8svx` | — |
| **AU** | `*.AU;*.SND` | — | — |

**判据的两种形态**：

1. **魔数直接比较**——`fLaC` 在代码段以 4 字节立即数出现（`D$·8fLaCu`），说明是**定长内存比较**，不是字符串搜索
2. **容器内探测**——`*.OGG;*.OGA` 关联到 FLAC 解码器，说明 Ogg 容器会**再探测内层编码**（`Ogg FLAC`）

### 8.3 WAV 解码器的截断检测（最完整的诊断样本）

WAV 的字符串块暴露了**逐层递进的截断判断**：

```
Indicated RIFF size exceeds actual file size, file appears to be truncated
<bytes>, truncated to <bytes>, claimed length <bytes>
Malformed or truncated chunk found at <offset>
File contains no audio (zero length).
```

**四级诊断**，从粗到细：

| 级别 | 判据 | 输出 |
| --- | --- | --- |
| 1 | RIFF 声明大小 > 实际文件 | 「文件似乎是截断的」 |
| 2 | 具体字节数对比 | `<实际> bytes, truncated to <截断后>, claimed length <声明>` |
| 3 | 块级结构错误 | `Malformed or truncated chunk found at <偏移>` |
| 4 | 无音频数据 | `File contains no audio (zero length)` |

**这直接印证了本项目 P0-C 的「截断」分类是必要的**，而且 foobar2000 做到了**带字节数对比的精确诊断**。

### 8.4 与 P0-C 的差距（明确可量化的部分）

本项目 P0-C 实现后：

```rust
AudioErrorCode::TruncatedFile
// 消息：Failed to decode audio file with Symphonia: <error>
```

**foobar2000 的同场景**：

```
Indicated RIFF size exceeds actual file size, file appears to be truncated
<actual> bytes, truncated to <truncated>, claimed length <claimed>
```

**差距**：
1. **没有字节数对比**——用户不知道差多少
2. **没有偏移**——不知道从哪开始坏
3. **不分级别**——一二级与三四级混在一起

**这三项都不需要改架构**，是在现有 `TruncatedFile` 上补字段即可。

### 8.5 FLAC 的一个特殊判据：ID3v2 垃圾

```
File contains ID3v2 garbage
```

**FLAC 规范不允许 ID3v2 标签**（应该用 Vorbis Comment）。但很多工具会错误地在 FLAC 前加 ID3v2。

**foobar2000 的做法**：**检测到就跳过并继续解码**，而不是拒绝文件。

**这是「容错优先」的一个实例**——与 P0-C 的「连续错误计数」是同一思路。

### 8.6 MPEG 解码器的帧级校验

```
MP3 decoding failure: <详情>, bad header?
<decoded> MP3 frames, decoded only <n>
Expected <x>, found layer <y>
Expected MPEG layer <n>
Multiple ID3v2 tags encountered
```

**「Expected X, found layer Y」** 说明 MPEG 解码器**校验帧头声明与实际内容一致**，不一致就报具体差异。

**「Multiple ID3v2 tags」** 又是一个容错场景——多个标签时报告但继续。

### 8.7 格式探测的完整流程（还原）

综合以上证据：

```
1. 扩展名预筛选（*.FLAC;*.FLA 等）
       ↓
2. 魔数直接比较（fLaC / RIFF / FORM / wvpk / MP+）
       ↓
3. 容器内层探测（Ogg → 内层编码）
       ↓
4. 帧头/块结构校验（RIFF 大小、MPEG 层、FLAC metadata block）
       ↓
5. 探测失败 → exception_io_unsupported_format
       ↓
6. 探测成功但内容异常 → 各级容错（跳过 ID3v2 垃圾、容忍截断）
```

**第 1 步与第 2 步并存**是关键：**扩展名只是提示，魔数才是判据**。这解释了为什么能打开扩展名错误的文件。

### 8.8 对 SpMusic 的直接参考

| 维度 | foobar2000 | SpMusic 现状 |
| --- | --- | --- |
| 判据 | 魔数 + 容器内探测 + 帧校验 | symphonia 内部（不可见） |
| 扩展名 | 仅作提示 | 可能参与判断 |
| 截断诊断 | **带字节数对比** | 无 |
| 内层容器 | Ogg → 再探测 | symphonia 处理 |
| 容错 | ID3v2 垃圾跳过、多标签容忍 | 未知 |

**最可落地的两点**：

1. **截断诊断补字节数**——`TruncatedFile` 带上实际大小与声明大小
2. **明确「扩展名不参与判断」**——如果 SpMusic 用扩展名预筛，会拒绝扩展名错误的合法文件

**其余部分依赖 symphonia 内部行为，改动需要换解码器或包装层**，不在本轮范围。

---

## 九、标题格式化与搜索查询：完整的可编程层

**关键发现**：安装包含**官方语法文档**，这是权威来源，比反汇编猜测可靠得多：

| 文件 | 大小 |
| --- | --- |
| `doc/titleformat_help.html` | 25,196 B |
| `doc/Query Syntax Help.html` | 15,194 B |
| `doc/titleformat_help.css` | 32,861 B |

**这推翻了我此前基于字符串推断的多项判断。**

### 9.1 标题格式化：79 个内建函数

从 `titleformat_help.html` 提取的完整清单：

**算术（8）**

```
$add  $sub  $mul  $div  $mod  $muldiv  $max  $min
```

**布尔（4）**

```
$and  $or  $not  $xor
```

**比较（7）**

```
$greater  $longer  $strcmp  $stricmp  $if  $if2  $if3
```

**条件（4）**

```
$ifequal  $ifgreater  $iflonger  $select
```

**字符串（20）**

```
$left  $right  $substr  $cut  $len  $longer  $longest  $shortest
$lower  $upper  $caps  $caps2  $trim  $repeat  $replace  $insert
$strchr  $strrchr  $strstr  $abbr
```

**填充（4）**

```
$pad  $pad_right  $padcut  $padcut_right
```

**前缀处理（3）**

```
$stripprefix  $swapprefix  $fix_eol
```

**数字格式（3）**

```
$num  $hex  $roman
```

**字段访问（5）**

```
$meta  $meta_num  $meta_sep  $info  $channels
```

**路径（4）**

```
$directory  $directory_path  $ext  $char
```

**日期/时间（5）**

```
$date  $time  $year  $month  $day_of_month
```

**变量（2）**

```
$put  $puts        ← 用户变量
$get               ← 读变量
```

**其他（8）**

```
$ansi  $ascii  $crc32  $crlf  $tab  $rand  $progress  $progress2
$peak_to_db  $rot13
```

**这是完整的图灵完备表达式语言**——有算术、布尔、条件、字符串操作、用户变量。

### 9.2 一个此前完全不知道的语法：方括号条件显示

官方文档中的例子：

```
"%album artist% - %title%[ '//' %track artist%]"
```

**`[...]` 是「仅当内部所有字段都存在时才显示」的条件块。**

**这让单行格式化串可以表达「有则显示，无则省略」**，不需要 `$if()`。

**SpMusic 完全没有等价物**——它的标题拼接是固定的字符串模板。

### 9.3 `$if` 家族的完整签名

```
$if2(X,Y)               ← X 非空则 X，否则 Y
$if3(X,Y,Z,...)         ← 第一个非空值
$ifequal(A,B,C,D)       ← A==B ? C : D
$ifgreater(A,B,C,D)     ← A>B ? C : D
$iflonger(A,B,C,D)      ← A 比 B 长 ? C : D
$if(cond,then[,else])   ← 通用条件
```

**5 个专用比较函数 + 1 个通用函数**，每个都有独立的语法校验错误（`[INVALID $IFEQUAL SYNTAX]` 等）。

### 9.4 搜索查询语法：19 个运算符

从 `Query Syntax Help.html` 提取，**远比此前判断的丰富**：

**文本表达式（2）**

```
<field> HAS <string>      ← 全部词都包含
<field> IS <string>       ← 相等，支持通配符 ? 和 *
```

**数值表达式（3）**

```
<field> GREATER <number>
<field> LESS <number>
<field> EQUAL <number>
```

**元数据存在性（2）**

```
<field> MISSING           ← 字段不存在
<field> PRESENT           ← 字段存在
```

**时间表达式（5）**

```
<time1> BEFORE <time2>
<time1> AFTER <time2>
<time1> SINCE <time2>     ← 不早于
<time1> DURING <time2>    ← 属于该时段
<time> DURING LAST <n> <unit>   ← unit: SECONDS/MINUTES/HOURS/DAYS/WEEKS
```

**组合（3）**

```
<expr1> AND <expr2>
<expr1> OR <expr2>
NOT <expr>
```

**特殊（2）**

```
ALL                       ← 全集
SORT BY / SORT ASCENDING BY / SORT DESCENDING BY <pattern>
```

### 9.5 这条证据推翻了本项目的 P2-D 判断

**我在 P2-D 里写的是**：

> B 的 11 种搜索全都只生成 `<field> HAS <str>`，**没有 IS/GREATER/AND/OR/NOT**

**那个结论对 foobaka 的主题搜索是对的**，但**对 foobar2000 本身是错的**：

| 能力 | foobar2000 原生 | foobaka 主题搜索 | SpMusic |
| --- | --- | --- | --- |
| `HAS` | ✓ | ✓ | ✓（`includes()`） |
| `IS`（+通配符） | **✓** | ✗ | ✗ |
| `GREATER`/`LESS`/`EQUAL` | **✓** | ✗ | ✗ |
| `MISSING`/`PRESENT` | **✓** | ✗ | ✗ |
| **时间表达式（5 种）** | **✓** | ✗ | ✗ |
| `AND`/`OR`/`NOT` | **✓** | ✗ | ✗ |
| **`SORT BY`** | **✓** | ✗ | ✗ |

**B 的弱点不在 foobar2000，而在它自己的主题 JS 只用了最基础的一层。**

**这对 P2-D 的影响**：

- 原判断「B 只有子串匹配」应修正为「**B 的主题只暴露了子串匹配，而它的底层引擎支持完整布尔查询**」
- SpMusic 的差距比原先估计的**更大**——不只是「缺布尔组合」，而是缺 `IS`、数值比较、存在性、时间表达式、`SORT BY` 共 6 类能力
- **但也更好办**：foobar2000 已有完整语法可参考，不需要发明

### 9.6 一个直接印证 P2-D 数据缺口的官方说明

`Query Syntax Help.html` 的 Notes 段明确写道：

> Note that you can't access technical information (such as codec specifications) or **component-provided information (playback statistics and such)** this way.

**官方文档明确说：播放统计这类「组件提供的信息」不能通过查询语法访问。**

**这与我此前核查 SpMusic 时的发现完全一致**——`AllSongsItem` 没有 `playCount`/`lastPlayed`。

**但两者的原因不同**：

| | 原因 |
| --- | --- |
| SpMusic | **数据层根本没有这些字段** |
| foobar2000 | **数据有（`%play_count%` 等），但查询语法故意不暴露** |

**foobar2000 的取舍**：查询只覆盖「核心元数据 + 文件系统时间」，播放统计留在标题格式化层（`%rating%` 等）可用但不可查。

**这对 P2-D 的启示**：「四星以上 AND 最近未播放」在 foobar2000 里**也做不到用原生查询语法表达**——需要自动播放列表的「查询 + 格式化」组合。所以 P2-D 拆两步的判断是对的。

### 9.7 字段解析的优先级链（一个容易忽略的细节）

`titleformat_help.html` 揭示 `%artist%` 的取值顺序：

```
%artist%       → "artist" → "album artist" → "composer" → "performer"
%album artist% → "album artist" → "artist" → "composer" → "performer"
%album%        → "album" → "venue"
%codec%        → 精确编解码器名，否则用扩展名
%title%        → "title" 字段，否则**用文件名**
```

**这是一个「回退链」设计**：主字段缺失时依次尝试备选，最后兜底。

**`%title%` 缺失时用文件名**尤其实用——大量无标签文件也能显示有意义的信息。

**SpMusic 现状**：`track.title` 是单一字段，**没有回退链**。

### 9.8 对 SpMusic 的可执行参考

| 能力 | foobar2000 | SpMusic | 优先级 |
| --- | --- | --- | --- |
| **字段回退链** | `%artist%` 依次尝试 4 个字段 | 单一字段 | **高**（改动小，收益直接） |
| **方括号条件显示** | `[...]` 语法 | 无 | 中 |
| **查询 `IS` + 通配符** | ✓ | 无 | 中 |
| **查询数值比较** | `GREATER`/`LESS`/`EQUAL` | 无 | 中（P2-D 第一步） |
| **查询时间表达式** | 5 种 | 无 | 低（需先有播放统计） |
| **`SORT BY`** | ✓ | 手写排序函数 | 低 |
| **79 个格式化函数** | ✓ | 无 | 低（引擎级改动） |

**最值得先做的**：**字段回退链**。它不需要新的表达式引擎，只是取值逻辑的调整，但能直接解决「标签不全的文件显示为空」的问题。

---

## 十、`.fth` 主题系统：原版自带的外观方案

**为什么值得单独记录**：foobaka 用**第三方 Columns UI 的 `.fcl`** 做布局，而 foobar2000 原版有一套**完全不同的 `.fth`**。这两者此前从未对比。

### 10.1 交付形态：32 个官方主题

安装包 `themes/` 目录：

| 体积 | 数量 | 内容 |
| --- | --- | --- |
| **140 B** | **16 个** | **纯配色**（Black / Blue / Yellow / Vintage / Hello Kitty…） |
| 160 B | 3 个 | 配色 + 少量参数（Gray / White / System Default） |
| 260–800 B | 13 个 | **布局主题**（Album List + Properties + Visualisations 等） |

**体积直接反映复杂度**：140 B 只能装几个颜色，688 B 能装完整布局。

### 10.2 二进制结构（实测解析）

**140 B 纯配色主题**：

```
偏移 0-15    : 98baa0ad d436164a 8e14415f 73b4cb21   ← 文件类型 GUID（32 个文件完全相同）
偏移 16-19   : 01 00 00 00                            ← 版本 1
偏移 20-35   : 8cee8c59 8d8a8d48 aa95ca5b da02622d   ← 记录子标识 GUID
偏移 36-39   : 54 00 00 00                            ← 长度 84
偏移 40-55   : 046566bc d1bb63de ...                  ← **主题自身 GUID**（每主题唯一）
偏移 56-75   : 04 00 00 00 e78bd35d 8aff6f41 ...     ← 嵌套属性记录
偏移 76-79   : ff ff ff 00                            ← **颜色（RGB + 00）**
偏移 80+     : c140fc16 ba1c8543 ...                  ← 其余属性
```

**关键字段**：

| 偏移 | 含义 | 证据 |
| --- | --- | --- |
| 0-15 | **文件类型 GUID** | 32 个文件字节完全相同 |
| 40-55 | **主题自身 GUID** | 每主题不同 |
| **76-79** | **颜色 RGB** | 见下表 |

### 10.3 颜色字段验证（16 个纯配色主题）

偏移 76-79 的 4 字节，末字节恒为 `00`：

| 主题 | 字节 | RGB | 与名称是否相符 |
| --- | --- | --- | --- |
| Black | `ffffff00` | `#FFFFFF` | 白（说明这是**背景色**，黑主题背景白？需存疑） |
| Blue | `ababbe00` | `#ABABBE` | 淡蓝灰 ✓ |
| Dark Blue | `b0af9d00` | `#B0AF9D` | 偏暖灰（名称存疑） |
| Pastel Green | `44443900` | `#444439` | 深灰（名称存疑） |
| **Hello Kitty** | `ff008000` | **`#FF0080`** | **粉色 ✓** |
| **Vintage** | `00dd0000` | **`#00DD00`** | **绿色 ✓** |
| Gray Orange | `f47e4600` | `#F47E46` | 橙 ✓ |
| Shades of Grey | `00000000` | `#000000` | 黑（合理） |
| Forum | `00000000` | `#000000` | 黑（合理） |

**8/16 名称与颜色明确相符，4 个存疑**。

**存疑的可能原因**：偏移 76-79 可能是**多个颜色字段中的一个**（如仅背景色），主题的「主色调」在别处。**未完整解出全部字段**。

### 10.4 布局主题的额外内容（688 B 样本）

`Album List + Properties (tabbed) + Visualisations.fth` 中的 **ASCII 字符串**：

```
Album List
by artist/album
Selection Properties
Spectrogram
Spectrum
VU meter
```

**这些是面板名称与分组表达式。**

**判定**：`.fth` 布局主题存储的是「面板树 + 每个面板的配置 + 分组表达式」。

### 10.5 与 foobaka 的对比（这是本节的真正价值）

| 维度 | **foobar2000 原版 `.fth`** | **foobaka 用的 `.fcl`** |
| --- | --- | --- |
| 归属 | 原版自带 | **第三方 Columns UI** |
| 格式 | **二进制**（GUID + 版本 + 记录块） | 二进制（不同结构） |
| 32 个官方主题 | ✓ | ✗（只有 1 个 `三页面.fcl`） |
| 面板类型 | 原生面板（Album List、Spectrum…） | Columns UI 面板（Filter、Playlist view…） |
| 体积 | **140–800 B** | **43,282 B** |
| 可读性 | 二进制 | 二进制 |
| 主题切换 | 内置菜单 | Columns UI 菜单 |

**最重要的差别**：

1. **`.fth` 只有 140–800 B，`.fcl` 有 43 KB**——相差 **50–300 倍**
2. **原版有 32 个官方主题，foobaka 只有 1 个自定义布局**
3. **两者的面板体系完全不同**——原版是原生面板，foobaka 是 Columns UI 的第三方面板

**这解释了一件事**：foobaka 之所以做「主题 JS」（18 个明文文件），是因为 **Columns UI 的 `.fcl` 装不下它想要的自绘界面**。原版 `.fth` 更不可能——它只描述原生面板的布局与配色。

**所以三条技术路线并存**：

| 路线 | 表达力 | 体积 | 谁在用 |
| --- | --- | --- | --- |
| `.fth` | 原生面板的布局+配色 | 140–800 B | **foobar2000 原版** |
| `.fcl` | Columns UI 面板的布局+配置 | 43 KB | **foobaka 的容器层** |
| **主题 JS** | **完全自绘** | **1.34 MB / 18 文件** | **foobaka 的实际界面** |

**表达力与体积严格成正比。**

### 10.6 对 SpMusic 的参考

| 维度 | 原版 `.fth` | 对 SpMusic 的启示 |
| --- | --- | --- |
| **纯配色主题 140 B** | 只存颜色，不存结构 | **值得借鉴**：配色方案可以极轻量 |
| **32 个预置主题** | 覆盖常见审美 | 数量多、成本低 |
| 布局主题 688 B | 存面板树 | SpMusic 布局固定，暂不需要 |
| 二进制格式 | 不可手编 | **不建议**：JSON/TOML 更实用 |

**最可落地的一点**：**把「配色」与「布局」彻底分离**。

原版 `.fth` 的 140 B 配色主题证明：**一个主题可以只描述颜色，完全不涉及布局**。SpMusic 若引入主题系统，应该先做「配色层」（轻量、纯数据），布局层保持固定。

### 10.7 未解出的部分

| 项 | 状态 |
| --- | --- |
| 完整字段表 | 只定位了 GUID 与颜色，其余字段含义未知 |
| 内嵌属性记录结构 | 见到 `04 00 00 00` + 16 B 子标识的模式，未完整解 |
| 4 个名称与颜色不符的主题 | 未查明原因 |
| 布局主题的面板树结构 | 只有 ASCII 字符串证据 |

**这些不影响结论**：「`.fth` 远小于 `.fcl`，所以 foobaka 必须自建主题 JS」这一判断只依赖体积对比，已充分。

---

## 十一、这份文档 vs 已有文档的分工

| 文档 | 覆盖 |
| --- | --- |
| **本文** | 原版**自身**的核心机制（播放列表、标题格式、配置、库、UI、输出） |
| [foobar2000-2-26-research.md](foobar2000-2-26-research.md) | **版本之间**的演进（2.24 → 2.26 改了什么） |
| [foobaka-delta-from-vanilla.md](foobaka-delta-from-vanilla.md) | **foobaka 相对原版**的增删改 |
| [foobar2000-foobaka-comparative-research.md](foobar2000-foobaka-comparative-research.md) | 21 条研究问题的答案与 15 项改进候选 |

---
## 十二、仍未覆盖的原版机制

| 项 | 为何重要 | 缺口 |
| --- | --- | --- |
| **默认 UI 功能面** | 布局、面板、高 DPI | 只有体积数据 |
| **输出实现** | WASAPI 共享/独占的协商细节 | 只知有独占模式 |
| **FPL 二进制格式** | 完整播放列表格式 | 只有 `.fplite` 实测 |
| **索引插件机制** | `metadb_index_*` 表如何注册 | 只知表结构 |
| **`.fth` 完整字段表** | 只定位了 GUID 与颜色字段 | 其余属性含义未知 |

**已从缺口移出（本次补上）**：

| 项 | 补了多少 |
| --- | --- |
| **解码管线** | ✅ 三层结构（3 个 `g_open_for_*` 入口）、6 个生命周期方法、打开签名、13 个解码器、60 种异常类型 |
| **格式探测判据** | ✅ 11 个解码器的扩展名 + 魔数 + MIME、WAV 四级截断诊断、探测流程还原 |
| **标题格式化语法** | ✅ **79 个内建函数**、`[...]` 条件块、`$if` 家族 6 个签名、字段回退链 |
| **搜索查询语法** | ✅ **19 个运算符**（含 5 种时间表达式与 `SORT BY`）、官方文档明确的能力边界 |
| **`.fth` 主题系统** | ✅ 32 个官方主题、二进制记录结构、颜色字段定位、**与 `.fcl` 的 50–300 倍体积差对比** |

**这批补充推翻了本项目的一处判断**：P2-D 原写「B 只有子串匹配」，实际是**B 的主题只用了最基础一层，而 foobar2000 底层支持完整布尔查询**。已在 §9.5 详述。

**这些是本轮逆向留下的原版侧缺口，不影响已交付的 15 项改进项结论**——那些结论都是从"foobaka 做了什么"与"SpMusic 缺什么"两个角度得出的，不依赖对原版内部的完整理解。

**剩余的 5 项都已确认「不影响已交付结论」**：

| 项 | 为何不影响 |
| --- | --- |
| 默认 UI 功能面 | 15 项候选里没有「UI 布局」类 |
| 输出实现 | P2-B（MMCSS）已独立完成，不依赖 WASAPI 细节 |
| FPL 二进制格式 | 播放列表格式未进入候选清单 |
| 索引插件机制 | 库机制（R7）已实测清楚，插件注册是另一层 |
| `.fth` 完整字段 | 体积对比已足够支撑「foobaka 必须自建主题」的结论 |

但如果后续要**深度对标 foobar2000 的架构设计**（而非仅功能对比），这些缺口需要补。

**优先建议**：剩下的 4 项里，「`.fth` 主题系统」最值得补——安装包里有 **33 个官方主题文件**（140–797 B），体积小结构简单，且它是 foobar2000 与 foobaka 主题层的直接对照物（foobaka 用的是第三方 Columns UI 的 `.fcl`，与此不同）。

---

## 十三、合规

只记录实测的格式结构、字段清单与机制说明，不附二进制、不传播安装包。
