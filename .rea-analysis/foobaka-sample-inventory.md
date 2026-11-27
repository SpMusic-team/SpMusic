---
doc_id: "REA-FOOBAKA-SAMPLE-INVENTORY"
title: "foobar2000 / foobaka Mixture 三样本实物盘点"
doc_type: "research-inventory"
status: "draft"
owner_agent: "Architecture Agent"
version_scope: "research"
created: "2026-11-12"
updated: "2026-11-12"
source_documents:
  - "user request: 提供三份逆向样本"
  - "docs/tasks/foobar2000-foobaka-ds-research-goals.md"
  - "docs/architecture/foobar2000-research.md"
---

# 三样本实物盘点（只读）

对应任务卡 §1「先确定比较对象」第 1、4 条。全部结论来自文件系统只读读取与 PE 版本资源解析，**未执行任何样本程序，未做任何逆向**。

## 1 样本登记

| 标签 | 文件 | 形态 | 大小 | SHA-256 |
| --- | --- | --- | --- | --- |
| A 原版 | `foobar2000-x64_v2.26.3_preview_2026-11-08.exe` | 官方安装器（单 exe） | 7,966,808 | `5AD52143596C110727AC9A9AF9CF2BAD48C66530F7E267D8A0065BE23072D0B3` |
| B 全量 | `foobaka Mixture ver1.7.12.zip` | 便携包（整目录归档） | 274,371,187 | `84704D3289B877F41FA4040436AD05C4532646047D675E665ED90B71F663182C` |
| C 增量 | `增量更新.zip` | 主题 JS 局部补丁 | 31,521 | `E0B617AA6C36125C166AF26962F9446627E4E8773C0497E469A5ADA28F9A111D` |

B 已解压于 `foobaka Mixture ver1.7.12\`：1,202 文件 / 464.9 MB，含 `portable_mode_enabled` 标记、`profile\`、`install.log`（91 KB），确认为完整便携安装，可直接运行。

## 2 版本与架构（关键差异）

| 项 | A 原版 | B foobaka Mixture |
| --- | --- | --- |
| 产品版本资源 | `2.26.3 preview 2026-11-08` | `2.24.6.0` |
| FileDescription | foobar2000 Installer | foobar2000 |
| PE 架构 | **x64 (AMD64)** | **x86 (i386)** |
| CompanyName | — | Piotr Pawlowski |

**结论：A 与 B 内核既不同版本也不同架构。**符合任务卡 L37 的「版本混杂」情形，需增加 A′（官方 2.24.6 x86 便携包）作为控制样本，否则内核级结论不可归因。

**已证伪的误导信息：**`foobaka Mixture ver1.7.12\version.txt` 内容为 `foobar2000 v1.6.10`，与 `foobar2000.exe` 的 `2.24.6.0` 资源矛盾。`profile\version.txt` 同为 18 字节。判定：`version.txt` 为 foobaka 上游沿用的陈旧文件，**不可作为版本依据**。同理：

- `features.log` 通篇标记 `foobar2000 v1.6.10` —— 该日志是主题/配置脚本写入的版本字段，同样陈旧。
- B 的 `【0、请读我！！！】.txt` 自称「内核版本 foobar2000 v2.24.6 [x86]」，与 PE 资源一致，采信。

## 3 版本谱系（据 readme 与鸣谢，仅转述）

FBKM = foobaka 1.6.10 + foobaka alpha 1.4.4 + asion 中文化，二次整合。作者虎啸ROAR，署名日期 25-8-14。上游三层：唐人清风（foobaka）→ Yotta℃C（alpha）→ asion（中文化）。

## 4 架构判定：改版主体是 JS 主题，不是二进制

这是本次盘点最重要的结构性发现。

| 层 | 位置 | 文件数 | 说明 |
| --- | --- | --- | --- |
| 内核二进制 | `foobar2000.exe` | 1 | 3,604,480 B，官方 2.24.6 x86，**未改动迹象待验** |
| 启动器 | `foobaka.exe` | 1 | 1,218,048 B，**无版本资源**，用途未定（疑为包装/参数注入） |
| 官方组件 | `components\` | 20 DLL | foo_input_std / foo_ui_std / foo_albumlist / foo_playcount 等 |
| 第三方组件 | `user-components\` | 31 项 / 103 文件 / 113.6 MB | 见 §5 |
| **UI 主题脚本** | `foobaka-themes\` | **182 文件 / 18 JS / 1.34 MB** | **改动主战场** |
| 配置档 | `profile\configuration\` | 34 个 `.cfg` | `foo_ui_columns.dll.cfg` 45 KB 为布局主体 |

渲染链：`foo_ui_columns`（Columns UI）→ `foo_uie_wsh_panel_mod_plus`（WSH Panel Mod Plus，1184768 B DLL + 完整 API 文档）→ 执行 `foobaka-themes\Mix\**\*.js`。**该主题全部为明文 JavaScript**，可直读，无需反编译。

## 5 关键第三方组件（按逆向价值排序）

- `foo_uie_wsh_panel_mod_plus` — **JS 宿主，39 文件含 interface.api / jscript.api / Interfaces1-2.txt（共 91 KB API 文档）**。逆向主题行为的第一入口。
- `foo_ui_columns` — 布局容器。
- `foo_uie_eslyric` — 歌词（readme 重点宣传的桌面歌词开关、颜色自定义均在此）。
- `foo_out_asio` / `foo_out_asio+dsd` — 音频输出（对应研究 O5/O6）。
- `foo_dsd_processor` / `foo_dsd_converter` / `foo_input_sacd` — DSD 链路。
- `foo_input_ffmpeg` + `foobaka-FFmpeg64\`(89.8 MB) — 解码补充（对应 P4 格式兼容）。
- `foo_mpv`（78.5 MB）+ `mpv\` — 视频/封面渲染。
- `foo_uie_panel_splitter`、`foo_ui_hacks`、`foo_scheduler`、`foo_upnp`/`foo_out_upnp`、`foo_input_ncm`（网易云加密格式）、`foo_input_zxtune`、`foo_midi`。

## 6 增量包 C 的内容（改版演进方向）

C 仅含 `foobaka-themes` 下 5 个 JS + sln，其中 **4 个与 B 完全一致，仅 `Mix\left\left.js` 变更**（19 增 / 3 删）。

变更内容（`left.js:204,434,2677`）：

1. `on_init()` 与 `sxys()` 中各新增一段 `clear_off/clear_ov/clear_on = btnImgs.clear.*` 赋值，并加 `typeof` 守卫 —— 修复按钮图片在初始化时序上可能未就绪的问题。
2. Queue 列表字体 **14→18、9→12**，副标题 Y 偏移 `+8→+16` —— 增大字号（呼应 readme「调整文字大小」卖点）。
3. 删除 `TODO:` 占位标记；`sxys()` 末尾新增 `refresh_bt()` 调用与 `window.Repaint()`。

判定：C 是对「切换配色/主题时按钮与列表不刷新」问题的补丁。**这是 JS 层可观测、可复现的功能缺陷修复，是极佳的首个定点逆向样本。**

## 7 与现有研究文档的对照

- 研究文档 L3 引用的 `LargeFieldsConfig-v2`，B 根目录实际存在 `LargeFieldsConfig.txt`（1132 B），内容含 `basicMetaMax=2000` / `defaultMetaMax=1000` / `infoMax=200` 与 `fieldBasic` / `fieldSpam` 清单。**该机制可直接实测**，无需逆向。
- 研究文档 M3、P2 引用的 `foo_playcount`，B 的 `components\` 与 `profile\configuration\foo_playcount.dll.cfg` 均在位，可实测。
- B 含 `metadb.sqlite`（7.1 MB）、`library-v2.0\`、`playlists-v2.0\`、`index-data\`、`thumbcache.db` —— 对应研究文档 L1/L2 的持久化与索引条目，**可直接做数据库与文件层观测**。

## 8 待确认项（下一步输入）

1. A′ 控制样本：需官方 foobar2000 **2.24.6 x86** 便携包。
2. `foobaka.exe` 用途未知（1.2 MB 无版本资源），未运行、未分析。
3. `三页面.fcl`（43 KB）、`theme.fth`、`features.dat/json` 的格式与消费方未查。
4. `E68EA5F89862694BAC4707B7BCE0BC0D.tmp` / `F71C3A7AE7BEFC4C815BA701BD74100E.tmp`（各 10752 B，与 `dsound.dll` 同大小）来源不明，疑为构建残留。

## 9 合规边界

按任务卡 L42/L69：交付功能级契约、证据定位与独立行为测试，不附第三方实现代码，不提交安装包、第三方 DLL、私有配置与受许可限制的主题/脚本。本文件仅记录文件事实与哈希。
