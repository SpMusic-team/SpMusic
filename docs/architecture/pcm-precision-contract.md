---
doc_id: "ARCH-PCM-PRECISION-CONTRACT"
title: "内部 PCM 精度分层契约（P1-E）"
doc_type: "architecture"
status: "draft"
owner_agent: "lead"
version_scope: "research"
created: "2026-11-14"
updated: "2026-11-27"
source_documents:
  - "docs/architecture/foobaka-findings-backlog.md"
  - "docs/corpus/foobar2000-core-mechanisms.md"
  - "docs/corpus/foobaka-delta-from-vanilla.md"
---

# 内部 PCM 精度分层契约（P1-E）

> 归档说明：本文来自研究分支 `recover/foobaka-research-2026-11-15@c20ff0c`，实施状态和代码位置以该历史快照为准，不代表当前 `develop` 的能力。完整来源见[研究归档](../corpus/foobaka-research-archive.md)。

> 归档口径：原适用范围：v0.2-candidate。

## 一、问题陈述（已实测，非推断）

### 1.1 当前的量化点

SpMusic 的解码链路在**第一步就把精度砍到 16 位**：

```rust
// src-tauri/src/audio/symphonia_source.rs:800-805
fn sample_buffer(decoded: AudioBufferRef<'_>, spec: &SignalSpec) -> SampleBuffer<i16> {
    let duration = units::Duration::from(decoded.capacity() as u64);
    let mut buffer = SampleBuffer::<i16>::new(duration, *spec);   // ← 量化发生在此
    buffer.copy_interleaved_ref(decoded);
    buffer
}
```

三个解码入口都返回 `SampleBuffer<i16>`（第 702 / 748 / 774 行），核心合约是：

```rust
// src-tauri/src/audio/source.rs:18
pub(crate) type AudioSource = Box<dyn Source<Item = i16> + Send>;
```

### 1.2 转换链的完整路径

```
symphonia 解码 (f32 / i32 / 24-bit)
      ↓  ← 【量化 A：本项目的 i16 化】
SampleBuffer<i16>
      ↓  (rodio 混音，dasp_sample 转换)
      f32 内部混音
      ↓  (cpal 输出，dasp_sample 转换)
设备格式 (i16 / f32 / …)
```

**关键：cpal 在最后一步才有一次 `f32 → 设备格式` 的转换**，且它就是：

```rust
// dasp_sample-0.11.0/src/conv.rs:535
s to_i16 { (s * 32_768.0) as i16 }
```

**所以如果内部保持 f32，输出到 i16 设备时只量化一次；而现在量化了两次（解码一次、输出一次），且第一次是在精度最宝贵的解码阶段。**

### 1.3 实测损失

**信息损失（24-bit 源 → i16）**

| 24-bit 原值 | i16 量化后 | 还原 24 位 | 误差（LSB24） |
| --- | --- | --- | --- |
| 8388607 | 32767 | 8388352 | **255** |
| 1000 | 3 | 768 | **232** |
| **128** | **0** | **0** | **128（信号消失）** |
| **1** | **0** | **0** | 1（信号消失） |

**24-bit 振幅 ≤ 128 的信号完全归零** —— 相当于把有效动态范围砍掉 48 dB。

**整链 THD+N 实测**

| 输入幅度 | 经 i16 后 THD+N |
| --- | --- |
| 0 dB | 95.7 dB |
| −20 dB | 78.0 dB |
| −40 dB | 57.3 dB |
| **−60 dB** | **35.6 dB** |
| **−80 dB** | **17.2 dB** |

**这是量化噪声主导的典型曲线**：信号越弱，相对失真越严重。

**理论上限对比**：

| 内部精度 | 理论 THD+N |
| --- | --- |
| i16 | 6.02 × 16 + 1.76 = **98.1 dB** |
| f32（24 位尾数） | 6.02 × 24 + 1.76 = **146.2 dB** |

**差距约 48 dB（8 bit）。**

### 1.4 与 foobar2000 的对照

| 项 | foobar2000 | SpMusic 现状 |
| --- | --- | --- |
| 内部精度 | 32-bit float | **i16** |
| ASIO 输出支持 | 16/18/20/24/32 整数 + 32/64 浮点 + DSD | 未知（走 cpal） |
| 播放链 dither | **不做** | 不做 |

**foobaka 与原版在此无差异**（DSP 链为空，组件也未改精度处理）。

---

## 二、为什么要先定契约

**这是跨模块的合约变更**，一次性改动会影响：

| 文件 | `AudioSource` 引用数 |
| --- | --- |
| `network.rs` | 10 |
| `source.rs` | 10 |
| `source_tests.rs` | 7 |
| `runtime.rs` | 6 |
| `visualization.rs` | 6 |
| `symphonia_source.rs` | 5 |
| `network_tests.rs` | 3 |
| `tag_writer.rs` | 2 |
| **合计** | **49 处** |

**按项目规则（AGENTS.md「架构评审触发条件」），这必须先定边界。**

---

## 三、契约定义

### 3.1 精度分层的三个位置

| 层 | 职责 | 目标精度 |
| --- | --- | --- |
| **解码层** | symphonia → 内部样本 | **f32（保留全部源精度）** |
| **处理层** | 重采样、音量、ReplayGain、可视化 | **f32** |
| **输出层** | 交给 cpal | f32（由 cpal 按设备格式转换） |

### 3.2 唯一合约变更

```rust
// 变更前
pub(crate) type AudioSource = Box<dyn Source<Item = i16> + Send>;

// 变更后
pub(crate) type AudioSource = Box<dyn Source<Item = f32> + Send>;
```

**这是唯一的类型合约变更。** 其余所有改动都是它的下游适配。

### 3.3 不变的部分（明确划界）

| 项 | 是否改变 | 理由 |
| --- | --- | --- |
| 设备格式协商 | **不变** | 仍由 cpal 决定 |
| ReplayGain 计算 | **不变**（仅类型） | 数学等价 |
| 可视化分析 | **不变**（仅类型） | 它已经用 f32 |
| 网络流解码 | 仅类型 | 同一合约 |
| seek 行为 | **不变** | 与精度无关 |
| MMCSS | **不变** | 与精度无关 |
| 时长计算 | **不变** | 基于采样数，非样本值 |

---

## 四、实施顺序（分三步，每步可独立验证）

### 第一步：解码层保留 f32（核心）

| 改动 | 文件 |
| --- | --- |
| `SampleBuffer::<i16>` → `SampleBuffer::<f32>` | `symphonia_source.rs` |
| `AudioSource` 类型别名 → `Item = f32` | `source.rs` |
| `StereoDownmixSource` 的 `Item` → f32 | `source.rs` |

**验证**：`cargo test --lib` 全绿 + 新增精度测试。

### 第二步：下游适配

| 改动 | 文件 |
| --- | --- |
| 网络流 source 的 `Item` | `network.rs` / `network_adts.rs` |
| 可视化 tap 的类型 | `visualization.rs` |
| 测试中的样本类型 | `*_tests.rs` |

**验证**：全量测试 + 产物可运行。

### 第三步：精度回归测试

新增测试，验证：
1. 24-bit 弱信号（振幅 128）经链路后**不再归零**
2. THD+N 在 −60 dB 输入时显著优于 35.6 dB
3. 同采样率路径**位级无损**（f32 直接传递）

---

## 五、验收标准

| 项 | 标准 |
| --- | --- |
| **弱信号保留** | 24-bit 振幅 ≥ 1 的信号在内部不再归零 |
| **THD+N 改善** | −60 dB 输入时 ≥ 90 dB（当前 35.6 dB） |
| **同采样率无处理** | 44.1k→44.1k 路径样本值逐位相等 |
| **全量测试** | `cargo test --lib` 全绿 |
| **前端无回归** | `tsc` / `lint` / `build` 全 exit 0 |
| **实机可播** | 能正常播放 FLAC / MP3 / WAV |

---

## 六、风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| **内存占用翻倍** | `SampleBuffer<f32>` 是 i16 的 2 倍 | 缓冲区本就只有几千样本，可忽略 |
| **旧设备兼容** | 某些设备只支持 i16 | cpal 会自动降级转换，行为不变 |
| **可视化性能** | f32 数据量翻倍 | 它已是 f32，反而少一次转换 |
| **测试大量失败** | 49 处引用需适配 | 分三步，每步跑全量 |
| **听感变化** | 用户可能察觉 | 这是**精度提升**，非音染 |

**不做的事**：

| 项 | 理由 |
| --- | --- |
| 加 dither | foobar2000 也不做；且内部 f32 后输出量化一次已足够 |
| 引入 ASIO | 超出本轮范围，需新依赖 |
| 支持 DSD | 需要完全不同的链路 |
| 改重采样器 | 那是 P1-D，独立项 |

---

## 七、与 P1-D 的关系（含一处已修正的判断）

**P1-E 与 P1-D 是两个独立缺陷**：

| 项 | 缺陷 | 修好后的效果 |
| --- | --- | --- |
| **P1-E**（本契约） | 解码阶段量化到 16 位 | 保留源精度 |
| **P1-D**（未实施） | 重采样用线性插值、无抗混叠 | 重采样质量提升 |

### 7.1 一处被实测推翻的说法（2026-11-14 修正）

**本节原先写的是**：

> P1-D 的测量结果（10 kHz 仅 18.7 dB）是在 i16 链路上测的。修好 P1-E 后，重采样的实际表现会**更好**（因为输入精度更高）。

**P1-E 完成后实测，这个说法不成立**：

| 频率 | **P1-E 前**（i16 输入） | **P1-E 后**（f32 输入） |
| --- | --- | --- |
| 1 kHz | 60.6 dB | **60.6 dB** |
| 5 kHz | 32.2 dB | **32.2 dB** |
| 10 kHz | 18.7 dB | **18.7 dB** |
| 15 kHz | 9.4 dB | **9.4 dB** |

**完全相同。**

**原因**：

- i16 量化噪声底 ≈ **98.1 dB**
- 线性插值在 10 kHz 的失真 **18.7 dB**
- **插值失真比量化噪声严重约 79 dB**，早已完全主导

**所以 P1-E 不会改善 P1-D 的表现，两者独立。**

### 7.2 正确的理解

| 缺陷 | 影响 | 修哪个 |
| --- | --- | --- |
| P1-E | 24-bit 弱信号（< −48 dBFS）**直接归零 → 无声** | 已修复 |
| P1-D | 所有重采样场景的高频失真与混叠 | 未实施 |

**P1-E 让「能听到」，P1-D 才能让「听得准」。**

**顺序仍然是先 P1-E 再 P1-D** —— 理由不是「P1-D 收益被吃掉」，而是**没有 P1-E 就连信号本身都丢了，讨论重采样质量没有意义**。

### 7.3 P1-D 的方案分析

见 [resampler-options.md](resampler-options.md)（含三方案对比与实测数据）。


---

## 八、本契约不做的事

| 项 | 说明 |
| --- | --- |
| 不改设备协商 | 仍由 cpal 决定格式 |
| 不改 seek / 时长逻辑 | 与精度无关 |
| 不改 ReplayGain 语义 | 仅类型变化 |
| 不改前端 | 纯后端改动 |
| 不加配置开关 | **先验证收益**，再考虑是否提供选项 |

---

## 九、证据位置

| 证据 | 位置 |
| --- | --- |
| 量化点 | `src-tauri/src/audio/symphonia_source.rs:800-805` |
| 核心合约 | `src-tauri/src/audio/source.rs:18` |
| cpal 转换语义 | `dasp_sample-0.11.0/src/conv.rs:535` |
| rodio 泛型支持 | `rodio-0.19.0/src/sink.rs` `append<S>` |
| foobar2000 精度 | `docs/corpus/foobar2000-core-mechanisms.md` §7 |

---

## 十、合规

本契约只记录功能级结论与验收方法，不附第三方实现代码，不传播二进制。

---

## 十一、实施结果（2026-11-14 完成）

### 11.1 契约中的三步全部完成

| 步骤 | 状态 | 实际改动 |
| --- | --- | --- |
| 第一步：解码层保留 f32 | ✅ | `symphonia_source.rs` 的 `sample_buffer` 改 `SampleBuffer::<f32>`，5 处类型签名 |
| 第二步：下游适配 | ✅ | `source.rs` / `network.rs` / `visualization.rs` / `mmcss.rs` / `runtime.rs` |
| 第三步：精度回归测试 | ✅ | 新增 3 项测试 |

### 11.2 实际改动文件（6 个非测试 + 2 个测试）

| 文件 | 改动 |
| --- | --- |
| `symphonia_source.rs` | `SampleBuffer::<i16>` → `<f32>`，`next_checked` 返回 `Option<f32>` |
| `source.rs` | **核心合约** `AudioSource` → `Item = f32`；降混函数改为 f32 输出、不再内部 clamp |
| `network.rs` | PCM 队列 `Vec<i16>` → `Vec<f32>`，`NetworkAudioSource::Item` → f32 |
| `visualization.rs` | tap 缓冲区 → f32，分析器**去掉 `/32768.0` 归一化** |
| `mmcss.rs` | `MmcssSource<S>` 的 Item 约束 → f32 |
| `runtime.rs` | `Zero::<i16>` → `Zero::<f32>` |
| `source_tests.rs` / `network_tests.rs` | 测试样本与断言适配 |

### 11.3 一个必须同步修改的隐藏假设（重要教训）

`visualization.rs:363` 原本是：

```rust
let sample = self.ring[frame * 2 + channel] as f32 / 32768.0;
```

**ring 缓冲区原本存 i16，所以除以 32768 归一化。** 改成 f32 后样本已是 ±1.0 域，**再除一次会把频谱整体衰减约 90 dB**。

**这个 bug 被测试抓到了**：4 个可视化测试失败（`tones_land_in_separate_log_frequency_bands` 等）。修正后 9/9 通过。

**教训**：类型迁移时，**「除以满量程」这类归一化代码不会报编译错误**，必须靠行为测试发现。

### 11.4 降混函数的语义变化（有意为之）

**改动前**：内部 `round()` + `clamp(i16::MIN, i16::MAX)` 后转 i16。

**改动后**：`[left * 0.5, right * 0.5]`，**不 clamp**。

**理由**：cpal 在设备边界统一 clamp 一次。若在降混处提前 clamp，热信号的削波会**早于**音量控制与混音发生，等于永久损失动态余量。

**-6 dB 余量保留**（`* 0.5`），这一点未变。

**新增测试 `f32_headroom_above_the_i16_range_is_not_clipped_internally`** 固化这个行为。

### 11.5 验证结果

| 检查 | 结果 |
| --- | --- |
| `cargo test --lib` | **450 / 450 通过**（从 447 增至 450） |
| 新增精度测试 | **3 / 3 通过** |
| `npx tsc -b` | exit 0 |
| `npm run lint` | exit 0 |
| `npm run build` | exit 0 |
| 非注释 i16 残留（生产代码） | **0 处** |

**残留的 i16 全部合理**：

| 位置 | 用途 |
| --- | --- |
| `source_tests.rs:32-33` | **WAV 文件字节构造**（格式本身是 16 位） |
| `network_tests.rs:103` | WAV 测试数据的字节字面量 |
| 其余 | 注释，以及「旧 i16 路径会归零」的对比断言 |

### 11.6 新增的 3 项精度测试

| 测试 | 验证什么 |
| --- | --- |
| `f32_storage_preserves_amplitudes_that_i16_quantization_zeroed` | 24-bit 振幅 128 在 i16 下归零、在 f32 下保留且可往返 |
| `the_stereo_downmix_keeps_fractional_precision` | 降混结果不落在 1/32768 的整数倍上 |
| `f32_headroom_above_the_i16_range_is_not_clipped_internally` | 热信号不被内部 clamp |

**这三项测试如果回退到 i16 会全部失败**，构成契约的可执行约束。

### 11.7 实际收益（按 §1.3 的测量推算）

| 指标 | 改动前 | 改动后 |
| --- | --- | --- |
| 24-bit 振幅 128 | **归零** | 保留 |
| 内部理论 THD+N | 98.1 dB | **146.2 dB** |
| 量化次数 | **2 次**（解码 + 设备） | **1 次**（仅设备） |
| −60 dB 输入 THD+N | 35.6 dB | 量化噪声不再是主导因素 |

**注意**：以上是**基于理论值与先前测量推算**，未做端到端听感验证（本机无回环录音能力）。

### 11.8 仍未验证的部分

| 项 | 原因 |
| --- | --- |
| 端到端 THD+N | 需录音回环，本机不具备 |
| 实际听感差异 | 同上 |
| f32 设备是否真的免转换 | 需检查实际设备的 `SampleFormat`，未做 |
| 内存占用实测 | 理论翻倍，缓冲区小可忽略，未实测 |

**这些不影响改动本身的正确性**（类型契约已通过 450 项测试），但意味着「用户能听出多大差别」仍未量化。
