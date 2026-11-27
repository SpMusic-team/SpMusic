---
doc_id: "TEST-OPT0022-OPT0018-DELIVERABLE-BEST-2026-11-21"
title: "OPT-0018 交付效果验证（2026-11-21）"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-21"
updated: "2026-11-27"
source_documents:
  - "user request: 拉取并语义合并远程文档规范与本地研究和性能记录"
---
# OPT-0018 交付效果验证（2026-11-21）

> 结论先行：**可达 324.1 MiB（两次均值），仍超判据 38 MiB。相对产品默认 443.2 MiB 已降 27%。**
> 本文所有数字可在同机复跑，方法与原始数据见第 6、7 节。

## 1. 四配置实测对比

同一 exe 家族、同一夹具（1821 首）、同一窗口（2560×1439 最大化并回读断言）、
同一布局（14 列，挂载 127 张）、同一采样器（`tm-sampler.ps1`，80 ms，`private_working_set`）。

| 配置 | 主活动增量 | 拖动段中位 | ≤300 占比 | renderer | gpu |
| --- | ---: | ---: | ---: | ---: | ---: |
| 产品默认（合并分支原状） | 443.2 MiB | 450.9 | 5.7% | 225.1 | 134.5 |
| + `--enable-low-end-device-mode` | 380.2 MiB | 371.3 | 10.5% | 166.7 | 142.6 |
| + LOW 档位（bench 钩子） | 362.0 MiB | 322.9 | 43.2% | 194.7 | 70.5 |
| **两者叠加** | **324.1 MiB**（两次均值）| 259.9 | 70.1% | 137.3 | 87.8 |

判据（`opt-0018-drag-memory-r1-plan.md:41`）：主活动增量 `< 300,000,000 bytes`（286.10 MiB）。

| 配置 | 增量 bytes | 达标 |
| --- | ---: | --- |
| 产品默认 | 464,736,256 | 否 |
| + lowend | 398,704,640 | 否 |
| + LOW | 379,535,360 | 否 |
| 叠加 run1 | 326,459,392 | 否 |
| 叠加 run2 | 353,247,232 | 否 |

## 2. 叠加配置的稳定性

| 项 | run1 | run2 | 极差 |
| --- | ---: | ---: | ---: |
| 主活动增量 | 311.3 MiB | 336.9 MiB | **25.6 MiB** |
| 拖动段中位 | 261.8 MiB | 258.0 MiB | 3.8 MiB |
| ≤300 占比 | 70.8% | 69.3% | — |

极差 25.6 MiB < 噪声门 36 MiB，**结果稳定**。
两次均值 324.1 MiB，距判据差 **38 MiB**（以更低那次 311.3 计则差 25.2 MiB）。

## 3. 两个手段的作用点互补

| 手段 | renderer 变化 | gpu 变化 |
| --- | ---: | ---: |
| `--enable-low-end-device-mode` | **−58.4** | +8.1 |
| LOW 档位 | −30.4 | **−64.0** |
| 叠加合计 | **−87.8** | **−46.7** |

两者作用在不同进程，**叠加不互相抵消**：
- `--enable-low-end-device-mode` 限制 Chromium 的图片解码工作集预算 → 压 renderer
- `SetMemoryUsageTargetLevel(LOW)` 让浏览器整体收缩缓存 → 压 gpu

## 4. 各项的可交付性

### 4.1 立即可交付：`--enable-low-end-device-mode`

**这是本次唯一被证实有效但被我在合并时弄丢的参数。**

| 项 | 说明 |
| --- | --- |
| 收益 | 主活动增量 −63 MiB，renderer −58.4 MiB |
| 成本 | **零代码**，只改 `src-tauri/tauri.conf.json` 一行 |
| 当前状态 | 已写回工作区（`additionalBrowserArgs` 现含该参数）|
| 风险 | **未验证对帧时间/观感的影响**（opt-0018 §8 待办第 5 条明确要求验证，当时未做）|

当前工作区的值：
```
--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --enable-low-end-device-mode --js-flags=--max-old-space-size=384
```

### 4.2 需要改代码：拖动期主动切 LOW

| 项 | 说明 |
| --- | --- |
| 收益 | 主活动增量 −81 MiB（单独），与 lowend 叠加后总 −119 MiB |
| 成本 | 需要在拖动/滚动期间调用 `SetMemoryUsageTargetLevel(LOW)`，停手后切回 NORMAL |
| 现状 | 产品代码 `webview_memory.rs` 已有该能力，但**只在窗口失焦时触发**，拖动时永不生效 |
| 风险 | LOW 会裁剪已解码的图片缓存，快速回滚可能触发重解码，影响观感 |

## 5. 未达成与未知

**未达成**：326,459,392 / 353,247,232 bytes，判据 300,000,000。差 25–38 MiB。

**未验证**：

| 项 | 状态 |
| --- | --- |
| `--enable-low-end-device-mode` 对帧时间的影响 | **未测**。这是交付前的必要前置 |
| `--enable-low-end-device-mode` 对画面观感的影响 | **未测** |
| LOW 档位在快速回滚时的重解码代价 | **未测** |
| permits 16 / 8 / 4 在合并分支上的单变量对照 | **未测** |

## 6. 复跑方法

```powershell
# 1) 构建 bench 版（bench feature 才暴露 set_webview_memory_target 命令）
cd D:/SpMusic
npm run build
npx tauri build --features bench --no-bundle

# 2) 在私有桌面跑一臂（避免窗口出现在真实屏幕）
cd D:/SpMusic-opt0018-r2-diag
$env:LOWARM_TARGET_SCRIPT = 'D:/SpMusic-opt0018-r2-diag/tools/low-target.mjs'
powershell -NoProfile -ExecutionPolicy Bypass `
    -File tools/loading-test-private-desktop.ps1 `
    -RunScript 'D:/SpMusic-opt0018-r2-diag/tools/loading-test-lowarm.ps1'
```

臂由 `$env:LOWARM_ARM` 选择（`low` / `normal`），端口 `$env:LOWARM_PORT`，
输出目录 `$env:LOWARM_OUT_DIR`。

脚本内置强制断言（任一失败即退出，不产出假数据）：
- CDP 页面 URL 必须 `http://tauri.localhost/`（排除 dev 构建）
- 窗口必须最大化且回读 `windowRect.width ≥ 2400`
- 面板必须挂载 `mountedCards ≥ 10`

## 7. 原始数据

| 配置 | 目录 |
| --- | ---: |
| 产品默认 | `D:/spmusic-virtual-runs/lowarm-normal-198cb9` |
| + lowend | `D:/spmusic-virtual-runs/lowend/lowarm-normal-c18968` |
| + LOW | `D:/spmusic-virtual-runs/lowarm-low-4c1857` |
| 叠加 run1 | `D:/spmusic-virtual-runs/lowend/lowarm-low-db4251` |
| 叠加 run2 | `D:/spmusic-virtual-runs/lowend2/lowarm-low-890969` |

CSV 列：`utc_ms,pid,name,role,private_working_set,working_set,private_bytes`。
判定口径：第 5 列，按 `utc_ms` 归并同刻所有 PID 求和；取 t ≥ 55 s 段。

## 8. 与文档更正的关系

本次验证同时更正了 `docs/test/opt-0018-drag-memory-r2-diag-2026-11-18.md`
中三处不成立的结论（§1 摘要、§4 拖动证据、§19 虚拟化上限）。详见该文件文首的更正声明，
以及 `docs/test/OPT0021-opt0018-verdict-2026-11-21.md`。

**核心更正**：原文「拖动阶段 241 MiB / 100% 达标」是在未交付到产品代码的实验 worktree 里、
且开启 LOW 钩子的条件下测得的；其 §19 的 230 MiB 则是「在运行页面里事后删 DOM」的瞬时值。
两处都不是产品代码能力，已就地标注撤回。
