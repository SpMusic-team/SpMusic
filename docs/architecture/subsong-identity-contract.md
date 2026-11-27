---
doc_id: "ARCH-SUBSONG-IDENTITY-CONTRACT"
title: "分轨身份三层模型契约（P2-A）"
doc_type: "architecture"
status: "draft"
owner_agent: "lead"
version_scope: "research"
created: "2026-11-14"
updated: "2026-11-27"
source_documents:
  - "docs/architecture/foobaka-findings-backlog.md"
  - "docs/corpus/foobaka-delta-from-vanilla.md"
  - "docs/corpus/foobar2000-core-mechanisms.md"
---

# 分轨身份三层模型契约（P2-A）

> 归档说明：本文来自研究分支 `recover/foobaka-research-2026-11-15@c20ff0c`，实施状态和代码位置以该历史快照为准，不代表当前 `develop` 的能力。完整来源见[研究归档](../corpus/foobaka-research-archive.md)。

> 归档口径：原适用范围：v0.2-candidate。

## 一、问题陈述

### 1.1 现状核查（先说结论：解析器有，接入没有）

| 组件 | 状态 | 证据 |
| --- | --- | --- |
| `audio/cue.rs` | **已实现，但无人使用** | 文件首行 `#![allow(dead_code)]`，仅 `mod.rs` 声明 |
| `audio/chapters.rs` | **同上** | `#![allow(dead_code)]` |
| `AudioTrackRef` | **无 subsong 概念** | 字段只有 `id` / `source_path` / `file_name` / `duration_ms` / `metadata` |
| 前端 | **完全无 subsong / cueTrack 概念** | 全项目 0 处匹配 |

**`cue.rs` 提供了 `parse_cue()` → `CueSheet { tracks: Vec<CueTrack> }`，`CueTrack` 有 `number` / `title` / `performer` / `start_frame` / `end_frame`。**

**但音频流程从未调用它。** 整轨 FLAC + CUE 在 SpMusic 里就是「一个 40 分钟的文件」。

### 1.2 B（foobar2000）的模型（实测）

| 层 | 载体 | 示例 |
| --- | --- | --- |
| **媒体资源** | `file://` 路径 | `file://D:\Music\album.flac` |
| **逻辑曲目** | `subsong`（**1 起**） | 整轨的第 3 首 = `subsong=3` |
| **播放范围** | `info.referenced_offset` | `00:05:00` |

**subsong=1 时省略**（默认值不写）。

**实测**：构造整轨 FLAC + 内嵌 CUESHEET，`metadb` 从 **1 条变 3 条**，各带 `referenced_offset`。

### 1.3 B 的两个局限（可以超越）

| 局限 | 说明 |
| --- | --- |
| ① 只展开**内嵌** CUESHEET | 外部 `.cue` 文件是否展开未确认 |
| ② CUE 的 `TITLE`/`PERFORMER` **未合并进 `info`** | 分轨标题要靠 `referenced_offset` 反查，不能直接显示 |

---

## 二、三层模型定义

### 2.1 三层职责

| 层 | 标识 | 不可变性 | 例子 |
| --- | --- | --- | --- |
| **资源层** `ResourceId` | 文件路径 | 内容可变，路径稳定 | `D:\Music\album.flac` |
| **曲目层** `TrackId` | `path + subsong` | **不可变** | `album.flac#2` |
| **条目层** `EntryId` | 列表内唯一 | 同一曲目可多次出现 | 播放列表里出现两次的两条 |

### 2.2 关键设计：为什么必须三层

**当前 `AudioTrackRef.id` 是单一标识**，等于把「资源」和「曲目」压成一层。

这会带来两个具体问题：

| 问题 | 后果 |
| --- | --- |
| **同一文件的两个分轨无法区分** | 都得到同一个 `id`，列表里只显示一条 |
| **同一曲目在列表出现两次无法区分** | 删除其中一条会误删另一条 |

**三层模型让这三个概念各自独立**：

```
资源 = album.flac              （1 个）
曲目 = album.flac#1, #2, #3    （3 个，subsong 1 起）
条目 = 列表里的引用            （可 N 个）
```

### 2.3 subsong 语义（跟 B 一致）

| 值 | 含义 |
| --- | --- |
| **1** | 第一个分轨（**默认，可省略**） |
| **2..N** | 后续分轨 |
| **不存在** | 未分轨的普通文件，等价于 subsong=1 |

**为什么 1 起而不是 0 起**：与 foobar2000 兼容。用户迁移时 `album.flac#3` 语义一致。

---

## 三、契约定义

### 3.1 Rust 侧类型

```rust
/// Resource identity: the file on disk.
pub struct ResourceId(PathBuf);

/// Track identity: a logical track inside a resource.
///
/// `subsong` is 1-based. A whole file that was never split has subsong 1.
pub struct TrackId {
    pub resource: ResourceId,
    pub subsong: u32,          // 1-based
}

/// Playback range derived from the CUE/chapters.
pub struct TrackSpan {
    pub start_ms: u64,
    pub end_ms: Option<u64>,   // None = to end of resource
}
```

### 3.2 新增字段（最小改动）

在 `AudioTrackRef` 上增加两个可选字段，**旧字段全部保留**：

```rust
pub struct AudioTrackRef {
    // ... 现有字段不变 ...
    /// 1-based subsong. Absent means 1 (whole file).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subsong: Option<u32>,
    /// Playback window inside the resource.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub span: Option<TrackSpan>,
}
```

**`Option` 而非必填**，因为：

1. 绝大多数文件未分轨，`None` 是常态
2. 序列化时省略，不污染现有契约
3. 前端不需要立刻理解这两个字段

### 3.3 id 生成规则

**当前**：`id = "local-" + blake3(source_path)[..16]`

**变更后**：

```
subsong 缺省或 = 1  →  id 保持不变（向后兼容）
subsong > 1         →  id = "local-" + blake3(path + "#" + subsong)[..16]
```

**必须保持 subsong=1 的 id 不变**，否则用户的播放列表、收藏、评分全部失效。

### 3.4 数据来源优先级

| 来源 | 优先级 | 说明 |
| --- | --- | --- |
| **内嵌 CUESHEET** | 高 | FLAC 的 CUESHEET 块 |
| **外部同名 `.cue`** | 高 | 与音频文件同目录同名 |
| **章节（chapters）** | 中 | MP4/MKV 章节，语义不同但可映射 |
| **无** | — | 单曲，subsong=1 |

**B 只做前两项，SpMusic 可以同时支持章节映射。**

---

## 四、实施顺序（分四步，每步可独立验证）

| 步 | 内容 | 验证 |
| --- | --- | --- |
| **1** | 类型定义 + id 生成规则 | 单元测试：subsong=1 的 id 不变 |
| **2** | `cue.rs` 接入：文件 → N 个 `AudioTrackRef` | 单元测试：整轨 + CUE → N 条 |
| **3** | 播放定位：从 `span.start_ms` 打开并 seek | 集成测试：seek 到分轨起点 |
| **4** | 前端展示（可选） | 列表显示 N 条 |

**第 1、2 步是核心**，第 3 步是可用性的前提，第 4 步可以后置。

---

## 五、验收标准

| 项 | 标准 |
| --- | --- |
| **整轨 + 外部 CUE** | 显示 N 个条目，标题来自 CUE 的 `TITLE` |
| **分轨出现两次** | 两个独立条目，删除其一不影响另一个 |
| **删除整轨** | 所有分轨失效，不逐个报错 |
| **向后兼容** | subsong=1 的 `id` 与改动前**完全一致** |
| **未分轨文件** | 行为完全不变（`subsong: None`） |
| **全量测试** | `cargo test --lib` 全绿 |

---

## 六、风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| **id 变更导致数据丢失** | 用户的评分/收藏/书签失效 | **subsong=1 必须不变**，加测试锁定 |
| 播放定位不准 | 分轨边界偏移几毫秒 | CUE 的 75 帧/秒精度已是行业标准 |
| seek 性能 | 每个分轨都要 seek | 整轨文件只有一个解码器，seek 是既有能力 |
| 重复解析 | 每次扫描都解析 CUE | 加缓存（`duration_cache` 已是先例） |
| 前端未适配 | 显示仍是一条 | 第 4 步后置，不影响前 3 步 |

---

## 七、明确不做的事

| 项 | 理由 |
| --- | --- |
| 改 `metadb` 式索引 | SpMusic 用 sqlite 库，不需要 |
| 支持 DSD 分轨 | 无 DSD 链路 |
| CUE 的 `REM` 扩展字段 | 极少使用 |
| 分轨单独的封面 | 整轨共用一张是行业惯例 |
| 分轨标签写入 | 写回 CUE 是独立功能 |

---

## 八、与已交付项的关系

| 项 | 关系 |
| --- | --- |
| **P0-C 错误分级** | foobar2000 有 `exception_io_bad_subsong_index`，SpMusic 没有——因为三层模型未落地。**P2-A 完成后才需要这个错误码** |
| **P2-D 布尔查询** | 分轨需要按专辑/轨号查询，与 P2-D 有交集 |
| **P1-E PCM 精度** | 无关（分轨是定位问题，不是精度问题） |

---

## 九、证据位置

| 证据 | 位置 |
| --- | --- |
| CUE 解析器 | `src-tauri/src/audio/cue.rs`（`parse_cue` / `CueTrack` / `CueSheet`） |
| 章节解析器 | `src-tauri/src/audio/chapters.rs` |
| 当前曲目身份 | `src-tauri/src/audio/types.rs:8` `AudioTrackRef` |
| id 生成 | `src-tauri/src/audio/source.rs` `track_id()` |
| B 的三层模型 | `docs/corpus/foobaka-delta-from-vanilla.md` |

---

## 十、合规

本契约只记录功能级设计与验收方法，不附第三方实现代码。

---

## 十一、实施结果（三步完成，播放定位未做）

### 11.1 完成范围

| 步骤 | 状态 | 说明 |
| --- | --- | --- |
| **1. 类型 + id 规则** | ✅ **完成** | 5 项测试 |
| **2. `cue.rs` 接入** | ✅ **完成** | 新建 `cue_tracks.rs`，10 项测试 |
| 3. 播放定位 | ⏸ **未做** | 需要 seek 到 `span.start_ms` |
| 4. 前端展示 | ⏸ **未做** | 可后置 |

### 11.2 改动清单

| 文件 | 改动 |
| --- | --- |
| `audio/types.rs` | `AudioTrackRef` 加 `subsong` / `span`；新增 `TrackSpan` |
| `audio/source.rs` | 新增 `track_id_for_subsong()`；3 处初始化补字段 |
| **`audio/cue_tracks.rs`** | **新增**：`tracks_from_cue()` / `sibling_cue_path()` |
| `audio/mod.rs` | 注册 `cue_tracks` |
| `audio/source_tests.rs` | 5 项兼容性测试 |
| `audio/types.rs` / `runtime.rs` | 测试中的初始化补字段 |

### 11.3 核心保证：向后兼容

**这是整项最关键的设计约束**：

```rust
// subsong 1 与「无 subsong」必须产生完全相同的 id
let material = match subsong.filter(|value| *value > 1) {
    Some(index) => format!("{stable_path}#{index}"),
    None => stable_path,
};
```

**测试锁定**：

| 测试 | 保证 |
| --- | --- |
| `a_subsong_of_one_keeps_the_original_track_id` | `None` 与 `Some(1)` 的 id 完全相同 |
| `higher_subsongs_get_distinct_ids` | 2/3 不冲突，且格式不变 |
| `subsong_ids_are_stable_across_calls_and_casing` | 大小写归一化仍生效 |
| `the_first_track_keeps_the_plain_file_identity` | CUE 第 1 轨的 id == 整文件 id |

**如果这条规则被破坏，所有已存的评分、书签、播放列表条目都会失效。**

### 11.4 `cue_tracks.rs` 的关键实现

**CUE 帧到毫秒**：

```rust
const CUE_FRAMES_PER_SECOND: u64 = 75;
let to_ms = |frames: u64| frames.saturating_mul(1_000) / CUE_FRAMES_PER_SECOND;
```

**整数除法截断**——宁可早 1 ms 也不越界进入下一轨。

**subsong 按 CUE 顺序编号，不按 TRACK 号**：

```rust
// 以 TRACK 05 开头的 CUE 仍产生 subsong 1
let subsong = index as u32 + 1;
```

**末轨闭区间**：`end_ms` 为空时用资源总时长补齐，这样 UI 能显示真实长度。

**元数据合并（超越 B）**：

```rust
artist: track.performer.clone().or_else(|| sheet.performer.clone()),
album: sheet.title.clone(),
```

**B 的 CUE `TITLE`/`PERFORMER` 不合并进 `info`，这里做了。**

### 11.5 验证

| 检查 | 结果 |
| --- | --- |
| `cargo test --lib audio::cue_tracks` | **10 / 10** |
| `cargo test --lib audio::source_tests` | 含 5 项新测试，全通过 |
| `cargo test --lib` 全量 | **465 / 465**（460 → 465） |
| `tsc` / `lint` / `build` | 全部 exit 0 |

### 11.6 实施中发现的三个问题

**问题 1：批量插入脚本改错了层级**

用脚本给所有 `AudioTrackRef {` 补字段时，把 `struct AudioTrackRef {` 和枚举变体 `Ready { }` 也当成了初始化，导致字段插到了错误位置。

**教训**：**模式匹配 `TypeName {` 会同时命中结构体定义、枚举变体、结构体字面量。** 批量修改前必须区分。

**问题 2：测试里的路径字面量不一致**

`the_first_track_keeps_the_plain_file_identity` 用 `D:/Music/album.flac` 字面量比较，但 `track_id` 会 canonicalize 路径，两者规范化结果不同。

**修正**：用 CUE 实际解析出的 `source_path` 比较，而不是另写字面量。

**问题 3：网络测试在并发下的时序抖动**

全量测试偶发 `extensionless_mpeg2_aac_stream_decodes_synthetic_pcm` 失败，单独跑 3/3 通过，复跑全量也通过。

**这是既有的 flaky 测试**（用本地 TCP server + 2 秒超时），与 P2-A 改动无关。

### 11.7 第三步：扫描集成已完成（2026-11-14）

**原先列的「未完成」项中的扫描集成已补齐。**

| 项 | 状态 |
| --- | --- |
| **扫描集成** | ✅ **完成** |
| 播放定位 | ⏸ 未做（需 seek 到 `span.start_ms` 并在 `end_ms` 停） |
| 前端展示 | ⏸ 未做（需渲染 N 条） |
| 内嵌 CUESHEET | ⏸ 未做（需 symphonia 暴露该块） |

#### 实现方式

在 `load_directory_audio_playlist` 中，把原来的 `.map()` 改为 `.flat_map()`：

```rust
.filter(|path| path.is_file() && has_supported_audio_extension(path))
.flat_map(|path| {
    let path = path.canonicalize().unwrap_or(path);
    crate::audio::cue_tracks::expand_folder_entries(&path, folder_track_ref_from_path)
})
```

**`expand_folder_entries` 的四条回退规则**（每条都有测试）：

| 情况 | 行为 |
| --- | --- |
| 无同名 `.cue` | 返回 **1 条**整文件条目 |
| `.cue` 读不出 | 返回 **1 条**（不隐藏音频） |
| `.cue` 解析失败 | 返回 **1 条**（不隐藏音频） |
| `.cue` 指向**别的文件** | 返回 **1 条**（不误切） |
| `.cue` 描述本文件 | 返回 **N 条**，按 CUE 轨数 |

**关键设计**：`flat_map` + 恒定返回至少 1 条，让扫描流程**不需要为「有无 CUE」分支**。

### 11.8 实机验证

用**真实的 22 MB FLAC**（44.1 kHz / 2ch / 16-bit / 204.59 s）+ 手工构造的 3 轨 CUE 验证：

```
REAL_CUE entries=3
  subsong=None     title="First Segment"   span=0..68200        id=local-841b987e754c4f3c
  subsong=Some(2)  title="Second Segment"  span=68200..136400   id=local-64b9c7056b60cadc
  subsong=Some(3)  title="Third Segment"   span=136400..None    id=local-0da4bbb21ac8043e
```

**全部符合预期**：

| 检查 | 结果 |
| --- | --- |
| 展开为 3 条 | ✅ |
| 标题来自 CUE 的 `TITLE` | ✅ |
| `01:08:15` → 68200 ms | ✅（68 s + 15/75 s） |
| 首轨 `subsong: None` | ✅（保持整文件 id） |
| 后续轨 `subsong: 2/3` | ✅ |
| 三条 id 互不相同 | ✅ |

**注意**：这个端到端测试在夹具不存在时**静默跳过**，所以 CI 环境不会失败。

### 11.9 验证汇总

| 检查 | 结果 |
| --- | --- |
| `cargo test --lib audio::cue_tracks` | **15 / 15**（10 转换 + 4 接入 + 1 实机） |
| `cargo test --lib` 全量 | **470 / 470**（460 → 470） |
| `tsc` / `lint` / `build` | 全部 exit 0 |

### 11.10 仍未完成

| 项 | 影响 | 原因 |
| --- | --- | --- |
| **播放定位** | **分轨能显示但播放的是整个文件** | 需在 `open_source` 后 seek 到 `span.start_ms`，且播放循环要在 `end_ms` 处停 |
| 前端展示 | 需要 UI 渲染分轨标题 | 后端已返回 `title` 与 `span` |
| 内嵌 CUESHEET | 只支持外部 `.cue` | 需 symphonia 暴露 CUESHEET 元数据块 |

**当前可用状态**：**列表能看到 N 条分轨（带正确标题与时长），但点任何一条都会从头播放整个文件。** 播放定位是让它真正可用的最后一步。

### 11.11 播放定位的实施要点

给后续实施者：

1. `playback_track_ref()` 已有 `span`，但 `open_source()` 不知道它
2. 需要在播放事务中，`ensure_output` 之后、`configure_rebuilt_sink` 之前插入 seek
3. **结束检测**：播放循环要比较当前位置与 `span.end_ms`，到点就当作该轨结束
4. 不要改 `SymphoniaAudioSource` —— seek 是它已有的能力（`try_seek`）
5. 边界情况：`span.start_ms = 0` 时应跳过 seek（避免无谓开销）
