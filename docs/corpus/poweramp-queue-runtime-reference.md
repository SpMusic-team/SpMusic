---
doc_id: "ARCH-POWERAMP-QUEUE-RUNTIME-REFERENCE"
title: "Poweramp 播放队列运行逻辑参考记录（外部实现）"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "project"
revision: 1
open_items: 0
created: "2026-10-27"
updated: "2026-11-27"
source_documents:
  - "user request: 把 Poweramp 播放队列运行逻辑写成外部参考文档，用于评估 SpMusic 队列行为的设计取舍"
  - "user request: 按新增方法体实证证据修订本文，更正 3 处任务卡错误并闭环 Q4"
  - "shared task: task-6 记录 Poweramp 播放队列运行逻辑（外部参考实现）"
  - "shared task: task-7 修订 Poweramp 队列文档：证据升级 + 更正 3 处错误 + 闭环 Q4"
  - "user request 2026-11-27: 逆向 shuffle 机制，闭合 Q2/Q8/Q9，产出 mShuffle 五档映射、f.B 门控、跨分类可逆性与 shuffle_random_factor 机制"
  - ".rea-analysis/smali/smali/androidx/appcompat/widget/f.smali :: B(I)Z"
  - ".rea-analysis/smali/smali/com/maxmpz/audioplayer/player/b0.smali :: next/prev/prevCategory/updateCurrentTrack/prepareFilesUri/getParentCategoryListUriMatch"
  - ".rea-analysis/decoded/res/values/integers.xml :: SHUFFLE_* 五档枚举"
  - "docs/decisions/2026-07-09-document-metadata-standard.md"
  - ".rea-analysis/Poweramp-v3.apk :: com.maxmpz.audioplayer build-1025-uni (1025009) :: SHA-256 4467fdac3e89b98485866e454bc3b7dc2d73d788d7a1aa9c73ea1028d36b82e0"
  - ".rea-analysis/findings-queue.md :: 9 个队列方法的 JADX 方法体原文 + Evidence ID"
  - ".rea-analysis/REPORT-playlist-loading.md"
  - ".rea-analysis/findings-core.md"
  - ".rea-analysis/findings-db.md"
  - ".rea-analysis/findings-format.md"
  - "src/features/player/model/playbackModes.ts"
  - "src/features/player/model/pageShuffleSession.ts"
  - "src/features/player/model/playbackQueue.ts"
  - "src/features/player/model/playerUiViewModel.ts"
  - "src/features/player/hooks/useAudioPlayer.ts"
---

# Poweramp 播放队列运行逻辑参考记录（外部实现）

## 0. 文档定位声明（必读）

**本文记录的是外部实现 Poweramp 的行为，不是 SpMusic 的现状描述，也不是要求照抄的规格。**

用途只有一个：为 SpMusic 队列行为（尤其随机播放、上一首、跨分类导航）的设计取舍提供**一个有实证支撑的对照物**。凡涉及「我们该怎么做」的内容，全部集中在第 10 章且明确标注为提案。

### 证据分级（全文统一使用）

| 标记 | 含义 | 可信度 |
| --- | --- | --- |
| **【实证·产物】** | 能在 `D:\SpMusic\.rea-analysis\` 的 md 中直接查到的反编译结论／字面量／方法体 | 最高 |
| **【实证·任务卡】** | 仅来自任务描述，**未**落在 `.rea-analysis` 产物文件中 | 中（无法独立复核） |
| **【推断】** | 本文作者的推理，可能出错 | 低 |

### 关于「队列方法体」的证据状态（本轮已升级）

| 版本 | 状态 |
| --- | --- |
| 本文 v1（task-6） | 8 个队列方法体**不在**任何产物文件中，只能标【实证·任务卡】。当时于 §11 提出 Q1 要求复核 |
| 本文 v2（task-7，当前） | **Q1 已关闭**。9 个方法（`isQueueMode` / `modesSupportCategoryNavigation` / `supportsCategoryNavigation` / `next` / `prev` / `nextCategory` / `prevCategory` / `shouldMoveToQueueAfterSong` / `shouldMoveToQueueAfterList`）的 JADX 方法体**原文**已落入 **`.rea-analysis/findings-queue.md`**，每条附 Evidence ID |

⇒ **本文第 2–8 章涉及的队列方法体，现在全部是【实证·产物】级**，可直接引用 `findings-queue.md` 的小节与 Evidence ID 复核（索引见 §12.1）。

**仍未闭环的部分（不得当作事实使用）**：

| 项 | 内容 | 位置 |
| --- | --- | --- |
| **Q2** | 随机播放是否对全局文件库洗牌。取决于 `loadFilesCursorAndSetState` / `prepareFilesUri` 内部，**本轮未取** | §5.3、§11 |
| **Q8** | `androidx.appcompat.widget.f.B(int)` 的判定逻辑（混淆复刻类，未反编译） | §5.4、§11 |
| **Q3 剩余** | `C0732.Q.f3810` / `C0732.R.f3810` 的**取值集合与来源**（存在性与用途已实证） | §7.3、§11 |

## 1. 目标标识

| | |
| --- | --- |
| 包名 | `com.maxmpz.audioplayer` |
| 版本 | `build-1025-uni`（versionCode `1025009`） |
| APK SHA-256 | `4467fdac3e89b98485866e454bc3b7dc2d73d788d7a1aa9c73ea1028d36b82e0` |
| 体积 / 类数 | 20,449,483 B / 6,218 个顶层类（单 `classes.dex`，强混淆） |
| SDK | minSdk 21 / targetSdk 35 / compileSdk 36 |
| Native | `libpowerampcore.so` (3.59 MB)、`libffmpeg_neon.so`、`libyayicn.so` |
| 队列管理器 | `com.maxmpz.audioplayer.player.b0`（91 方法 / 45 字段），日志 tag `RestNowPlaying` |
| 反编译引擎 | JADX headless 0.7.1 via REA（`mode: "java"`、`fell_back: false`） |
| 混淆说明 | 类名／字段名均为混淆后标识，本文保留原样以便回溯 |

分析产物：

| 文件 | 覆盖内容 | 含队列导航方法体 |
| --- | --- | --- |
| `REPORT-playlist-loading.md` | 总报告：存储／查询／加载链路、导入导出、CUE | 否 |
| `findings-core.md` | `b0` 字段与导航 API 清单、`toUriCore`、Provider／URI | 否（仅 API 清单） |
| `findings-db.md` | `folders.db` schema、SQL 组装、分页引擎 `h1.C`、`m3` vs `k3` | 否 |
| `findings-format.md` | M3U／M3U8／PLS／WPL／CUE 格式 | 否 |
| **`findings-queue.md`** | **9 个队列方法的 JADX 方法体原文 + Evidence ID** | **是（本文 §2–§8 的实证来源）** |

## 2. 状态模型

### 2.1 字段

| 字段 | 类型 | 作用 | 证据 |
| --- | --- | --- | --- |
| `mFilesCursor` | `Cursor` | **队列本体**（结果集游标，非物化数组） | 【实证·产物】`findings-core.md:68` |
| `mCatCursor` | `Cursor` | 父分类游标（如「播放列表」列表页） | 【实证·产物】`findings-core.md:69` |
| `mFilesEntity` / `mCatUriMatch` | `rest.library.o0` / `f4` | 当前实体 + URI 匹配描述符 | 【实证·产物】`findings-core.md:70` |
| `mContentProvider` | `rest.RestProvider` | 取游标的 ContentProvider | 【实证·产物】`findings-core.md:64` |
| `mDb` | `SQLiteDatabase` | 直接句柄（洗牌结果写回） | 【实证·产物】`findings-core.md:66` |
| `mStatementCache` | `rest.library.c3` | 预编译语句缓存 | 【实证·产物】`findings-core.md:67` |
| `mCurrentTrack` | `player.g0` | 当前曲目模型（47 字段） | 【实证·产物】`findings-core.md:71` |
| `mShuffle` | `int` | 随机模式；`1` = 纯随机（见 §2.2） | 取值域见 §2.2 |
| `mRepeat` | `int` | 循环模式；`1`／`2`／`3`／`5`（见 §2.2） | 取值域见 §2.2 |
| `mRawFileMode` | `boolean` | 播放库外裸文件模式 | 【实证·产物】`findings-core.md:74` |
| `mHasPendingQueue` | `boolean` | 未决队列（延迟队列）标志 | 【实证·产物】`findings-core.md:75` |

### 2.2 `mShuffle` / `mRepeat` 取值域

产物未给出枚举定义，以下由**方法体中的比较字面量**归纳（【实证·产物】+ 归纳）：

| 字段 | 出现过的比较 | 证据 |
| --- | --- | --- |
| `mShuffle` | `== 1`（`modesSupportCategoryNavigation`、`prev`、`next`）、`!= 1`（`next`）、`!= 0`（`prev`） | `findings-queue.md:44`、`:180`、`:132`、`:184`、`:188` |
| `mRepeat` | `== 3`、`== 1`、`== 2`、`== 5`（均见 `next`／`prev`） | `findings-queue.md:75`、`:108`、`:122`、`:136`、`:183` |

> `mShuffle == 1` 是「纯随机」的唯一字面量；其余非零值只能由 `f.B(int)`（§5.4）与 `!= 0` 判定，**具体值域未解**。

### 2.3 队列模式判定

```java
private boolean isQueueMode() {
    return this.mFilesEntity instanceof m3;
}
```

【实证·产物】`findings-queue.md:32-36`，Evidence `ev_d77ba8c3563c026139cd1be2d40b7837d953db0339024bac51986a5c251003f9`。

`m3` = 队列表实体（`g1.getQueue()`，`findings-core.md:198`）。

### 2.4 实体分类（理解「分类导航」的前提）

`rest.library.g1` 是统一媒体库门面（`findings-core.md:191-207`）：

| 访问器 | 实体类 | 含义 |
| --- | --- | --- |
| `getQueue()` | `m3` | 当前播放队列（独立表 `queue`） |
| `getFiles()` | `n0` | 全部音频文件 |
| `getPlaylists()` | `j3` | 播放列表集合 |
| `j3.Z0()` | `k3` | 某播放列表的成员 |
| `getRawFiles()` | `p3` | 库外裸文件 |
| `getFolders()` / `getFoldersHier()` | `t0` / `x0` | 文件夹／层级 |

**关键架构事实**：队列不是数组，而是一个**活游标**。上／下一首 = 移动游标；顺序由 SQL `ORDER BY` 决定；随机 = 换掉 `ORDER BY`，而非重排数据【实证·产物】`REPORT-playlist-loading.md:28-29`。

## 3. 三条主路径的决策树

> 本轮全部升级为 **【实证·产物】**，方法体原文见 `findings-queue.md` §4–§7。

### 3.1 `next(boolean z, boolean z2)`

- `z` = 允许跨分类
- `z2` = 仅探测不执行（预取模式）

```mermaid
flowchart TD
  A["next(z, z2)"] --> P0["i2 = mRepeat<br/>if (!z2 && mRawFileMode) restoreNPFromRawFileMode()<br/>qm = isQueueMode()"]
  P0 --> B{"i2 == 3 && z && hasSomething()"}
  B -->|是| R3["return 3<br/>单曲循环原地重播"]
  B -->|否| C{"z2 ?"}
  C -->|是| C1{"shouldMoveToQueueAfterSong()"}
  C1 -->|是| R10["return -10"]
  C1 -->|否| CUR
  C -->|否| D{"!qm && startQueueIfNeededOnNext() >= 0"}
  D -->|是| DE["return updateCurrentTrack(n)<br/>延迟队列启动"]
  D -->|否| CUR["cursor = mFilesCursor<br/>null/closed → return -1"]
  CUR --> M{"cursor.moveToNext()"}
  M -->|成功| OK["i = 1 → uriCore = 1"]
  M -->|失败| BK["恢复 position，i = -3"]
  BK --> Q{"qm（队列模式）"}
  Q -->|是| Q1{"z2"}
  Q1 -->|是| R9["return -9"]
  Q1 -->|否| Q2["mHasPendingQueue = false<br/>if (C0732.R.f3810 == 1) return exitQueueImpl()"]
  Q2 --> Q3{"i2 == 1"}
  Q3 -->|是| Q4["cursor.moveToFirst()<br/>成功 → return updateCurrentTrack(1)<br/>失败 → Log.e 后 return -3"]
  Q3 -->|否| R3B["return -3"]
  Q -->|否| S{"z2 && shouldMoveToQueueAfterList()"}
  S -->|是| R10B["return -10"]
  S -->|否| T{"startQueueIfNeededOnList() > 0"}
  T -->|是| TE["return updateCurrentTrack(1)"]
  T -->|否| U{"i2 == 1 或 (i2 == 2 且<br/>mCatUriMatch.f3309 instanceof o0)"}
  U -->|是| U1{"f.B(mShuffle)"}
  U1 -->|是| U2{"z2"}
  U2 -->|是| R8["return -8"]
  U2 -->|否| U3["uriCore = toUriCore(mFilesUri, true, -1, false)<br/>★ 重新洗牌"]
  U1 -->|否| U4["cursor.moveToFirst() 成功 → uriCore = 1<br/>失败 → uriCore 保持 -1"]
  U -->|否| V{"mShuffle != 1 && mCatCursor != null &&<br/>(i2 == 2 或 i2 == 5 或 !z)"}
  V -->|是| V1{"z2"}
  V1 -->|是| R11["return -11"]
  V1 -->|否| V2["return nextCategory(i2 != 5)"]
  V -->|否| V3["uriCore = -3"]
  OK --> END["return z2 ? uriCore : updateCurrentTrack(uriCore)"]
  U3 --> END
  U4 --> END
  V3 --> END
```

【实证·产物】`findings-queue.md:66-143`，Evidence `ev_8bff79453f5e6398e74d15254f7e892027c8a7c5eb9024bda34f57eeab929b33`。

**本轮从方法体新确认的细节**（任务卡与本文 v1 均未提）：

| # | 事实 | 影响 |
| --- | --- | --- |
| 1 | **`mRawFileMode` 恢复受 `z2` 门控**：`if (!z2 && this.mRawFileMode) restoreNPFromRawFileMode();` | 预取探测**不会**触发裸文件模式恢复；对比 `prev()`／`nextCategory()` 都是无条件恢复 |
| 2 | **队列模式越界退出由配置决定，不由 `mRepeat` 决定**：`if (C0732.R.f3810 == 1) return exitQueueImpl();` 位于 `if (i2 == 1)` **之前** | 见 §6.1（v1 此处有误） |
| 3 | **队列模式 `z2` 分支提前 `return -9`，且不清理 `mHasPendingQueue`** | `mHasPendingQueue = false` 只在非 `z2` 路径执行。预取探测**无副作用** |
| 4 | **`uriCore` 初始化为 `-1`**，`moveToFirst()` 失败时不赋值 | 该分支最终返回 `-1`（游标错误语义），而非 `-3` |
| 5 | **重洗牌用 `f.B(mShuffle)`，换分类用 `mShuffle != 1`** | 同一方法内两套「是否随机」判定，见 §5.4 |
| 6 | `i >= 0` 判定（非 `> 0`） | 因 `i` 只可能为 `1` 或 `-3`，二者等价；记录以免误读 |

### 3.2 `prev()`

```java
public int prev() {
    int i;
    if (this.mRawFileMode) {
        restoreNPFromRawFileMode();
    }
    Cursor cursor = this.mFilesCursor;
    int i2 = -1;
    if (cursor == null) {
        return -1;
    }
    int position = cursor.getPosition();
    if (cursor.moveToPrevious()) {
        i = 1;
    } else {
        cursor.moveToPosition(position);
        i = -4;
    }
    if (i >= 1) {
        i2 = i;
    } else {
        if (isQueueMode()) {
            return exitQueueImpl();
        }
        int i3 = this.mShuffle;
        if (i3 == 1) {
            return i;
        }
        if (this.mRepeat == 1) {
            if (i3 != 0 || cursor.moveToLast()) {
                i2 = 1;
            }
        } else {
            if (i3 != 1 && this.mCatCursor != null) {
                return prevCategory(true);
            }
            i2 = -4;
        }
    }
    return updateCurrentTrack(i2);
}
```

【实证·产物】`findings-queue.md:156-195`，Evidence `ev_a36863ee9cd575acb4b221527e19bc779647d36827ecef53d8a2b613541c3575`。

```mermaid
flowchart TD
  A["prev()"] --> P["mRawFileMode → restoreNPFromRawFileMode()<br/>（无 z2 门控，无条件）"]
  P --> N{"cursor == null"}
  N -->|是| R1["return -1"]
  N -->|否| M{"cursor.moveToPrevious()"}
  M -->|成功| S1["i = 1"]
  M -->|失败| S2["恢复 position，i = -4"]
  S1 --> Q{"i >= 1"}
  S2 --> Q
  Q -->|是| OK["i2 = 1"]
  Q -->|否| K{"isQueueMode()"}
  K -->|是| KE["return exitQueueImpl()<br/>★ 无条件退出，不看 mRepeat、不看配置"]
  K -->|否| SH{"i3 = mShuffle; i3 == 1 ?"}
  SH -->|是| SH4["return i（即 -4）<br/>★ 随机：不跨分类、不回绕"]
  SH -->|否| RP{"mRepeat == 1 ?"}
  RP -->|是| RP1{"i3 != 0 || cursor.moveToLast()"}
  RP1 -->|真| RP2["i2 = 1"]
  RP1 -->|假| RP3["i2 保持 -1"]
  RP -->|否| PC{"i3 != 1 && mCatCursor != null"}
  PC -->|是| PC1["return prevCategory(true)"]
  PC -->|否| PC2["i2 = -4"]
  OK --> E["return updateCurrentTrack(i2)"]
  RP2 --> E
  RP3 --> E
  PC2 --> E
```

**Q4 已关闭**：`if (i3 == 1) return i;` 位于 `if (this.mRepeat == 1)` **之前**，因此随机模式下 `prev` 在头部**直接返回 `-4`**，永不进入 `mRepeat == 1` 的回绕分支。

⇒「随机 + 循环下 `prev` 回绕」**不成立**。本文 v1 §4.2 曾标注「若分支顺序相反则结论反转」，现确认**不反转**。

**死条件（本轮新增）**：`if (i3 != 1 && this.mCatCursor != null)` 中的 `i3 != 1` **恒为真**——因为 `i3 == 1` 已在上方 `return`。这是反编译忠实还原的**冗余条件**（源码本来就写了，不是反编译笔误）。等价写法是 `if (this.mCatCursor != null)`。

**一处细微行为后果（【推断】）**：`if (i3 != 0 || cursor.moveToLast())` 使用短路 `||`。由于 `i3 == 1` 已返回，此处 `i3` 只可能是 `0` 或 `>= 2`：

| `mShuffle` | `mRepeat == 1` 且到头部时 | 是否调用 `moveToLast()` |
| --- | --- | --- |
| `0`（关） | 求值 `cursor.moveToLast()`，成功则 `i2 = 1` | **是** |
| `1`（随机） | 不可达（上方已 `return -4`） | — |
| `>= 2`（分类型随机） | `i3 != 0` 短路为真，`i2 = 1` | **否**（游标停在恢复后的原位置） |

⇒ 对 `mShuffle >= 2`，`mRepeat == 1` 时「上一首到头」的游标**不被重定位**却报告成功（`i2 = 1`）。若 `updateCurrentTrack(1)` 只是转述状态码而不移动位置，则表现为**原地重播同一首**。这依赖 `updateCurrentTrack` 语义（未反编译），标记为 §11 Q9。

### 3.3 `nextCategory(boolean z)`

```java
public int nextCategory(boolean z) {
    if (this.mRawFileMode) {
        restoreNPFromRawFileMode();
    }
    if (!supportsCategoryNavigation()) {
        return -6;
    }
    if (isQueueMode()) {
        return exitQueueImpl();
    }
    int iStartQueueIfNeededOnList = startQueueIfNeededOnList();
    if (iStartQueueIfNeededOnList > 0) {
        return updateCurrentTrack(iStartQueueIfNeededOnList);
    }
    Cursor cursor = this.mCatCursor;
    if (cursor == null) {
        return -6;
    }
    int position = cursor.getPosition();
    if (!cursor.moveToNext() && (!z || cursor.getCount() <= 1 || !cursor.moveToFirst())) {
        cursor.moveToPosition(position);
        return -3;
    }
    o0 o0Var = this.mFilesEntity;
    if (o0Var == null) {
        Log.w("RestNowPlaying", "nextCategory !mFilesEntity");
        return -6;
    }
    int iLoadFilesCursorFromCatCursor = loadFilesCursorFromCatCursor(
            cursor, o0Var, this.mCatUriMatch, this.mShuffle, true, 0, false, false);
    if (iLoadFilesCursorFromCatCursor > 0) {
        iLoadFilesCursorFromCatCursor = 2;
    }
    return updateCurrentTrack(iLoadFilesCursorFromCatCursor);
}
```

【实证·产物】`findings-queue.md:208-242`，Evidence `ev_f89e759f57279115c59bbcc64853c92a8358086ff29f45cceccf60a99da3358b`。

| 顺序 | 条件 | 结果 |
| --- | --- | --- |
| 0 | `mRawFileMode` | `restoreNPFromRawFileMode()`（**有条件恢复**） |
| 1 | `!supportsCategoryNavigation()` | `return -6` |
| 2 | `isQueueMode()` | **`return exitQueueImpl()`（直接返回）** |
| 3 | `startQueueIfNeededOnList() > 0` | `return updateCurrentTrack(...)` |
| 4 | `mCatCursor == null` | `return -6` |
| 5 | `!moveToNext() && (!z \|\| count <= 1 \|\| !moveToFirst())` | 恢复 position，`return -3` |
| 6 | `mFilesEntity == null` | `Log.w` + `return -6` |
| 7 | 成功换分类 | `loadFilesCursorFromCatCursor(...)`，`>0` 归为 `2`，`return updateCurrentTrack(...)` |

⚠️ **对本文 v1 的更正**：v1 在 `isQueueMode()` 一行写「`exitQueueImpl()`（随后继续，非直接返回）」，**这是错的**。实际是 `return exitQueueImpl();` —— **直接返回**，后续步骤（含 `startQueueIfNeededOnList`）全部不执行。

**换分类后不移动 `mFilesCursor`** —— 新分类的游标停在首项位置（`loadFilesCursorFromCatCursor` 装入后未显式定位）。与 `prevCategory` 相反，见 §3.4。

### 3.4 `prevCategory(boolean z)`

```java
private int prevCategory(boolean z) {
    if (!supportsCategoryNavigation()) {
        return -6;
    }
    if (isQueueMode()) {
        return exitQueueImpl();
    }
    Cursor cursor = this.mCatCursor;
    if (cursor == null) {
        return -6;
    }
    int position = cursor.getPosition();
    if (!cursor.moveToPrevious() && (cursor.getCount() <= 0 || !cursor.moveToLast())) {
        cursor.moveToPosition(position);
        return -4;
    }
    o0 o0Var = this.mFilesEntity;
    if (o0Var == null) {
        Log.w("RestNowPlaying", "nextCategory !mFilesEntity");
        return -6;
    }
    int iLoadFilesCursorFromCatCursor = loadFilesCursorFromCatCursor(
            cursor, o0Var, this.mCatUriMatch, this.mShuffle, true, 0, false, false);
    Cursor cursor2 = this.mFilesCursor;
    if (z && iLoadFilesCursorFromCatCursor > 0 && cursor2 != null) {
        cursor2.moveToLast();
    }
    if (iLoadFilesCursorFromCatCursor > 0) {
        iLoadFilesCursorFromCatCursor = 2;
    }
    return updateCurrentTrack(iLoadFilesCursorFromCatCursor);
}
```

【实证·产物】`findings-queue.md:252-283`，Evidence `ev_c73da790d9bb677ffe972dc53ba640200826a4226b3749fc77b9d30032508f4f`。

**`prevCategory` 与 `nextCategory` 的五处不对称**（本轮新增；任务卡与本文 v1 均未提）：

| # | 维度 | `nextCategory` | `prevCategory` | 判定 |
| --- | --- | --- | --- | --- |
| 1 | `mRawFileMode` 恢复 | **有** | **无** | **缺失（缺陷）** |
| 2 | `startQueueIfNeededOnList()` | **有**（`>0` 则启动挂起队列并返回） | **无** | **缺失（缺陷）** |
| 3 | 换分类后游标落点 | 不移动（停在首项） | `z && loadResult > 0 && mFilesCursor != null` 时 **`moveToLast()`**（进入该分类**最后一首**） | 对称（方向一致） |
| 4 | 回绕判据 | `count <= 1` | `count <= 0` | 对称（「当前项是否计入」基准不同，方向语义一致） |
| 5 | 日志文案 | `"nextCategory !mFilesEntity"` | `"nextCategory !mFilesEntity"` | **复制粘贴错误** |

### 3.5 分类导航门控

```java
public boolean supportsCategoryNavigation() {
    return (this.mCatCursor != null && modesSupportCategoryNavigation(this.mShuffle)) || isQueueMode();
}
private boolean modesSupportCategoryNavigation(int i) {
    return (this.mRawFileMode || i == 1) ? false : true;
}
```

【实证·产物】`findings-queue.md:43-58`：
- `modesSupportCategoryNavigation` → Evidence `ev_51deccfbbbc83d75235d772904918b4c7b7ca05f188c8ee9e77197617ee0e8d8`
- `supportsCategoryNavigation` → Evidence `ev_2ca2704d614077e753bee9d449ea2133326061039910395ec3482bf490c254fa`

⇒ **`mShuffle == 1`（随机）或 `mRawFileMode` 时分类导航返回 `false`**。

门控用 `||`：**队列模式下即使随机也「支持」分类导航**（第二项短路为真）。但此时 `nextCategory`／`prevCategory` 的下一步是 `return exitQueueImpl()`（§3.3 步骤 2、§3.4 步骤 2）——即队列模式下调分类导航只会退出队列，**不会真的换分类**。此组合语义现已由方法体确认。

## 4. `next` vs `prev` 不对称专章

### 4.1 逐格对照（基于方法体原文）

| 维度 | `next(z, z2)` | `prev()` | 判定 |
| --- | --- | --- | --- |
| 签名参数 | `(z, z2)` 两个 | 无参数 | **不对称** |
| `mRawFileMode` 恢复 | `!z2 && mRawFileMode` 时恢复 | 无条件恢复 | **不对称** |
| 单曲循环 `mRepeat == 3` | `z && hasSomething()` → `return 3` | **无对应分支** → 落入 `mRepeat != 1` 的 `else`，即 `prevCategory(true)` | **不对称** |
| 成功前进 | `moveToNext()` → `i=1` | `moveToPrevious()` → `i=1` | 对称 |
| 失败语义 | `i = -3`（**末尾**） | `i = -4`（**开头**） | 对称（方向相反） |
| 队列入队／出队副作用 | 越界时 `mHasPendingQueue = false`（非 `z2` 路径） | 无此副作用 | **不对称** |
| 队列模式越界 | **先看 `C0732.R.f3810 == 1`** 决定退出；否则 `mRepeat == 1` 决定重播；否则 `-3` | **无条件** `exitQueueImpl()` | **不对称（核心）** |
| 随机（`mShuffle == 1`）到边界 | 进入越界链，**可能**重洗牌（见下） | **`return -4`**，不进任何后续分支 | **不对称（核心）** |
| 越界后是否重洗牌 | **可能**（条件见下） | **从不** | **不对称（核心）** |
| 越界后是否进下一分类 | **可能**（条件见下） | **可能**（`prevCategory(true)`） | 对称（方向相反） |
| 延迟队列启动 | `startQueueIfNeededOnNext()` / `startQueueIfNeededOnList()` | **无** | **不对称** |
| 预取信号 | `-8` / `-9` / `-10` / `-11` | 无 `z2`，无信号 | **不对称** |
| 末尾返回值 | `return z2 ? uriCore : updateCurrentTrack(uriCore)` | `return updateCurrentTrack(i2)` | **不对称**（`z2` 时不更新） |

**`next` 越界链的两个精确条件**（v1 写得过粗，此处修正）：

| 分支 | 精确条件（`findings-queue.md:122`、`:132`） |
| --- | --- |
| 重洗牌路径 | `i2 == 1 \|\| (i2 == 2 && mCatUriMatch.f3309 instanceof o0)` **且** `f.B(mShuffle)` 为真 |
| 换分类路径 | `mShuffle != 1 && mCatCursor != null && (i2 == 2 \|\| i2 == 5 \|\| !z)` |

> v1 曾写作「`mRepeat == 1 \|\| (== 2 && 父实体为 o0)` 时若随机则重洗牌，否则 `moveToFirst()`；其余走 `nextCategory(mRepeat != 5)`」。方向正确，但漏了三点：①`f.B(mShuffle)` 与 `mShuffle != 1` 是**两套独立判定**（§5.4）；②`!z` 也是换分类的触发条件之一；③`z2` 在每个分支都会先返回专用信号码。

### 4.2 「随机 `prev` 直接 `-4`」：有意设计还是历史包袱？

**判断：有意的工程取舍（数据结构约束所致），但在用户可见层留下未兑现的产品承诺。**

**依据一：随机由 SQL `ORDER BY` 实现，游标没有「反向历史」可走。**

- `?shs` 参数触发实体 `V0()` 生成洗牌 ORDER BY，**不改 `sort` 列**【实证·产物】`findings-db.md:308`
- 洗牌结果持久化在 `playlists.shuffle_order` / `playlist_entries.shuffle_order` / `queue.shuffle_order`【实证·产物】`findings-db.md:111`、`:359`、`:65`
- `mDb` 字段用途注释即 "shuffle writes"【实证·产物】`findings-core.md:66`
- **`findings-db.md` 的完整表清单中没有任何 shuffle-history 表或列**

⇒ `mFilesCursor` 只能对一份**已物化的单向顺序**前后移动。`moveToPrevious()` 在同一次物化内可用；但「跨到上一轮洗牌」需要历史栈，而 schema 里没有。

**依据二：`next` 越界重洗牌成本低且语义自洽。**

`toUriCore(mFilesUri, true, -1, false)` 的第二个参数即 reshuffle 开关（`findings-core.md:91` 签名 `toUriCore(Uri, boolean reshuffle, int shuffleModeOverride, boolean noCur)`）。重洗 = 重发一次带 `reshf` 的查询，成本与首次加载同阶。

**依据三：UI 文案暴露了未兑现的意图。**

【实证·产物】`findings-core.md:50-53`：

```
-4 → shuffle_history_start_reached  (当 getShuffleMode() != 0)
   → start_reached                  (否则)
```

**存在 `shuffle_history_start_reached` 这个专属文案**，说明产品层假设「随机播放有一个可回退的历史起点」。但代码里既无历史栈、`prev` 也不回绕——**文案承诺了「洗牌历史」，实现只有「物理游标头部」**。

> **结论**：这是「产品意图（有历史）」与「工程实现（无栈）」的落差。判为**有意取舍**（数据结构确实不支持，文案属预留），而非纯历史包袱。但它**是已知的不一致，不应作为设计范例照抄**。

### 4.3 不对称的合理性评价

| 不对称项 | 判定 | 理由 |
| --- | --- | --- |
| 越界重洗牌（next 有 / prev 无） | 合理 | 数据结构只支持单向物化顺序；反向需历史栈 |
| 单曲循环仅在 `z` 为真时生效 | 合理 | 「不跨分类的单曲循环」语义模糊，交由调用方决定 |
| 单曲循环下 `prev` 落到「上一分类」 | **可疑** | `mRepeat == 3` 时 `next` 原地重播，`prev` 却跳去上一分类（`findings-queue.md:187-190`）。同一模式下两个方向语义完全不同 |
| 队列越界：next 看配置+repeat / prev 无条件退出 | **可疑** | 同一个「队列越界」事件，两个方向后果不同 |
| `next` 恢复 `mRawFileMode` 受 `z2` 门控，`prev` 不受 | 合理 | `z2` 是只读探测，不应有副作用。注意 `nextCategory` 也无条件恢复，说明 `prev`／`nextCategory` 属「有副作用」路径 |
| 无预取参数（prev 缺 `z2`） | 合理 | 只预取前进方向 |
| `count <= 1` vs `count <= 0` | 合理（非缺陷） | 见 §3.4 第 4 条：因「当前项是否计入」基准不同，方向语义一致 |
| `prevCategory` 缺 `mRawFileMode` 恢复 | **可疑** | 与 `nextCategory` 不对称，且无 `z2` 可解释——疑为遗漏 |
| `prevCategory` 缺 `startQueueIfNeededOnList()` | **可疑** | 延迟队列只在前进时启动，后退时挂起队列被忽略 |
| `prevCategory` 日志打印 `"nextCategory ..."` | **缺陷（无功能影响）** | 复制粘贴错误，仅影响日志可读性 |

## 5. 「随机播放」语义的完整推导

### 5.1 观测事实链

| # | 事实 | 证据 |
| --- | --- | --- |
| 1 | `modesSupportCategoryNavigation(i)` 在 `i == 1` 或 `mRawFileMode` 时返回 `false` | 【实证·产物】`findings-queue.md:43-46` |
| 2 | `supportsCategoryNavigation()` = `(mCatCursor != null && modes...) \|\| isQueueMode()` | 【实证·产物】`findings-queue.md:55-57` |
| 3 | ⇛ 非队列模式下随机 ⇒ 分类导航 `false` ⇒ `nextCategory`／`prevCategory` 返回 `-6` | 【推断】由 1+2 直接推得 |
| 4 | `prev()` 在 `mShuffle == 1` 时直接 `return i`（`-4`），早于 `mRepeat` 判定 | 【实证·产物】`findings-queue.md:179-182` |
| 5 | `next()` 的**换分类**分支显式要求 `mShuffle != 1` | 【实证·产物】`findings-queue.md:132` |
| 6 | `next()` 的**重洗牌**分支用 `f.B(mShuffle)`，**不是** `mShuffle == 1` | 【实证·产物】`findings-queue.md:123` |
| 7 | 随机加载时 `loadFilesCursorAndSetState` **重建 URI 为 `getFiles()` + `shs=1`**，而非从 `playlist_entries` 读 | 【实证·产物】`findings-core.md:161-165` |
| 8 | 队列独立于播放列表：`queue INNER JOIN folder_files`，**无 `playlist_id` 谓词** | 【实证·产物】`findings-db.md:819`、`:835-838` |
| 9 | 洗牌结果落 `shuffle_order` 持久列，不破坏 `sort` | 【实证·产物】`findings-db.md:308` |

### 5.2 因果链（把事实 7 与事实 3 连起来）

```
随机播放某播放列表
      ↓
loadFilesCursorAndSetState 把 URI 换成 getFiles() + ?shs=1
      ↓
队列游标 = 「全局所有音频文件」的洗牌视图
         （不再是「这个播放列表的成员集合」）
      ↓
mCatCursor（父分类 = 「播放列表」列表）与当前游标不再有成员关系
      ↓
「下一个分类」失去定义（当前游标不属于任何播放列表）
      ↓
modesSupportCategoryNavigation(1) == false
      ↓
nextCategory → -6 ；prev → -4
```

**⇒ Poweramp 的「随机」不是「在某个列表内打乱顺序」，而是「把播放源整体切换成全局文件库的洗牌视图」。**

这解释了三个原本看似无关的行为：

| 现象 | 解释 | 证据 |
| --- | --- | --- |
| 随机时分类导航被禁用 | 队列已不属于任何分类，无「下一个分类」可言 | 事实 1–3 |
| 随机时 `prev` 到头返回 `-4`，文案叫 `shuffle_history_start_reached` | 洗牌视图是物化顺序，物理头部就是「洗牌历史的开头」 | 事实 4 + `findings-core.md:53` |
| 随机时 `next` 越界能重洗牌 | 重洗 = 对同一个源再发一次 `reshf` 查询，天然可行 | 事实 6 + `findings-core.md:91` |

### 5.3 一个反直觉的后果（**Q2，仍开放**）

既然随机队列 = 全局文件洗牌视图，那么：

> **「随机播放某播放列表」与「随机播放全部歌曲」在队列层面可能是同一件事。**

**为什么本轮仍无法定论**：这取决于 `loadFilesCursorAndSetState`／`prepareFilesUri` 内部是否给 `getFiles()` URI 附加了「限制在播放列表范围内」的参数。产物 `findings-core.md:120-121` 列出的 query 参数只有 `reshf`／`shf_no_cur`（及下层 `shs`／`lim`／`no_empty`），**没有任何范围／过滤参数**。

- 支持「无范围限制」的线索：`toUriCore` 给 `filesUri` 附加的是 `encodedFragment(String.valueOf(id))`（`REPORT-playlist-loading.md:284`），其中 `id` 是目标曲目 id——那是**定位起点**，不是**限制范围**。
- 反证线索：`shf_no_cur`（洗牌时排除当前曲目）的存在说明洗牌确有参数化能力，但它是排除单曲，不是限制集合。

⚠️ **本文立场：Q2 保持「待验证」，不写入结论。** 评估 SpMusic 取舍时不得基于此推断做决定。见 §11 Q2。

### 5.4 新增未解点：`f.B(int)` 不等价于 `mShuffle == 1`（本轮新增）

方法体显示 `next()` 的重洗牌判定是：

```java
if (androidx.appcompat.widget.f.B(this.mShuffle)) {   // findings-queue.md:123
    if (z2) { return -8; }
    uriCore = toUriCore(this.mFilesUri, true, -1, false);
} else if (cursor.moveToFirst()) {
    uriCore = 1;
}
```

而同一方法的换分类分支用的是**字面量** `this.mShuffle != 1`（`:132`）。

⇒ **同一方法内存在两套「是否随机」的判定**：

| 判定 | 形式 | 已知语义 |
| --- | --- | --- |
| 换分类门控 | `this.mShuffle != 1` | 只有 `1` 被排除 |
| 重洗牌门控 | `f.B(this.mShuffle)` | **未知**，可能是「任意随机模式」的集合判定 |

这是**本轮新发现的未解点**。可能的解释（均属【推断】）：
- `f.B(int)` 判断「该值属于随机类模式集合」（如 `{1,2,3,4}`），比 `== 1` 宽；
- 或它判断「当前是否已按随机排序」（读另一个状态），与 `mShuffle` 取值只是间接相关。

`findings-queue.md:351` 已把它列入未闭环。**影响**：若 `f.B` 对 `mShuffle >= 2` 也返回真，则「分类型随机」在列表末尾也会走重洗牌路径，而非 `moveToFirst()`——这会改变 §4.1「重洗牌 vs 回绕」的完整语义。见 §11 Q8。

## 6. 队列模式（`m3`）的特殊行为

`isQueueMode()` 为真时，四条路径都与普通模式不同：

| # | 行为 | 精确条件 | 证据 |
| --- | --- | --- | --- |
| 1 | **`next` 越界** | `z2` → `return -9`；否则 `mHasPendingQueue = false`，然后 **`C0732.R.f3810 == 1` → `return exitQueueImpl()`**；否则 `mRepeat == 1` 且 `moveToFirst()` 成功 → `updateCurrentTrack(1)`；否则 `-3` | 【实证·产物】`findings-queue.md:100-115` |
| 2 | **`prev` 越界** | **无条件** `return exitQueueImpl()`，不看 `mRepeat`、不看配置 | 【实证·产物】`findings-queue.md:176-178` |
| 3 | **分类导航** | `supportsCategoryNavigation()` 因 `\|\| isQueueMode()` 短路为真，但 `nextCategory`／`prevCategory` 随后 `return exitQueueImpl()` ⇒ 只退出队列，**不换分类** | 【实证·产物】`findings-queue.md:56`、`:215-217`、`:256-258` |
| 4 | **加载时定位失败** | `moveFilesCursorToId` 失败且队列模式 → `moveToFirstNotPlayedQueueEntryOrLast()` | 【实证·产物】`findings-core.md:114-115` |

### 6.1 与本文 v1 的差异（更正）

v1 §6 第 1 条写作「`next` 越界：若 `mRepeat == 1` 则 `moveToFirst()` 重播队列；否则 `exitQueueImpl()` 退出队列模式」。

**这是错的。** 实际顺序是：

```
if (C0732.R.f3810 == 1) return exitQueueImpl();   ← 配置优先
if (mRepeat == 1) { ... moveToFirst() ... }
return i;                                          ← -3
```

即：**是否退出队列由配置 `C0732.R.f3810` 决定**，与 `mRepeat` 无关；`mRepeat == 1` 只在未配置退出时才决定「重播」。v1 把「配置开关」误当成「`mRepeat` 的 else 分支」。

### 6.2 结构性事实（补充）

- `queue` 是**独立表**：`CREATE TABLE queue (_id INTEGER PRIMARY KEY, folder_file_id INTEGER, created_at INTEGER NOT NULL DEFAULT 0, sort INTEGER)`（`findings-db.md:147-148`）
- 队表查询 `m3.X0`：`queue INNER JOIN folder_files ON queue.folder_file_id = folder_files._id`，**无谓词、无 CUE 过滤**，`ORDER BY queue.sort`（`findings-db.md:819-828`）
- 对比播放列表 `k3.X0`：`playlist_entries LEFT JOIN … WHERE playlist_id=? AND cue_folder_id IS NULL ORDER BY sort`（`findings-db.md:237-248`）
- ⇛ **「加入队列」= 把行复制进 `queue` 表，不是对 `playlist_entries` 建视图**（`findings-db.md:858`）

> 第 1 条与第 2 条的差异正是「可疑」项的具体体现：**在队列里按上一首到头部会直接退出队列模式，而按下一首到尾部在配置／循环下可能重播或不退出。**

## 7. 延迟队列机制

### 7.1 两个判定**不同型**（更正任务卡与本文件 v1）

```java
private boolean shouldMoveToQueueAfterSong() {
    if (!this.mHasPendingQueue || isQueueMode()) {
        return false;
    }
    int i = C0732.Q.f3810;
    return i == 2 || i == 1;
}

private boolean shouldMoveToQueueAfterList() {
    if (!this.mHasPendingQueue || isQueueMode()) {
        return false;
    }
    int i = C0732.Q.f3810;
    return i == 1 || i == 2 || i == 3;
}
```

【实证·产物】`findings-queue.md:298-318`：
- `shouldMoveToQueueAfterSong` → Evidence `ev_5fbded7b8b35abb6447506cb805559378910e67cf48313f1043729d5996186a1`
- `shouldMoveToQueueAfterList` → Evidence `ev_fadb8e8b109de8293c67c1db02d83ca0c850fdcefade173e3cab3cf11dd86db4`

⚠️ **修正**：任务卡称两者「同型」，**实为不同型**。`i == 3` **只在 `AfterList` 成立**。

#### 真值表

| `C0732.Q.f3810` | `shouldMoveToQueueAfterSong()` | `shouldMoveToQueueAfterList()` | 行为含义 |
| --- | --- | --- | --- |
| `1` | ✅ | ✅ | 单曲播完**或**列表播完都切队列 |
| `2` | ✅ | ✅ | 同 `1`（在这两个方法内无差异） |
| `3` | ❌ | ✅ | **仅**列表播完后切队列；单曲播完**不**切 |
| 其它 | ❌ | ❌ | 永不自动切队列（挂起队列保持挂起） |

> 值 `1` 与 `2` 在**这两个方法内**行为相同。它们必须在别处有差异（否则不会存在两个取值），但差异点**未解**——可能影响切队列时的定位或其他参数。属 §11 Q7。

### 7.2 接入点

| 接入点 | 位置 | 证据 |
| --- | --- | --- |
| 单曲播完 → 转队列（预取探测） | `next` 的 `z2` 分支：`shouldMoveToQueueAfterSong()` → `-10` | `findings-queue.md:78-81` |
| 列表播完 → 转队列（预取探测） | `next` 越界且 `z2`：`shouldMoveToQueueAfterList()` → `-10` | `findings-queue.md:116-118` |
| 前进时启动挂起队列 | `next`：`!qm && startQueueIfNeededOnNext() >= 0` → `updateCurrentTrack(n)` | `findings-queue.md:82-84` |
| 越界时启动挂起队列 | `next` 越界：`startQueueIfNeededOnList() > 0` → `updateCurrentTrack(1)` | `findings-queue.md:119-121` |
| 分类导航时启动 | `nextCategory`：`startQueueIfNeededOnList() > 0` → `updateCurrentTrack(...)` | `findings-queue.md:218-221` |
| **（缺失）** | `prevCategory` **无** `startQueueIfNeededOnList()` | `findings-queue.md:252-283` 全文无该调用 |

### 7.3 `C0732` 常量：两个**不同字段**（更正任务卡与本文件 v1）

| 引用 | 出现位置 | 语义 | 取值状态 |
| --- | --- | --- | --- |
| `C0732.Q.f3810` | `shouldMoveToQueueAfterSong` / `shouldMoveToQueueAfterList` | **延迟队列触发时机**（1/2/3） | 存在性与用途【实证·产物】；**取值集合与来源未解** |
| `C0732.R.f3810` | `next()` 队列越界分支 | **队列播完是否退出**（`== 1` 时 `exitQueueImpl()`） | 存在性与用途【实证·产物】；**取值集合与来源未解** |

⚠️ **这是同一常量类 `C0732` 下不同内部类（`Q` / `R`）的同名字段 `f3810`，语义完全不同。** 任务卡与本文 v1 曾把二者混提为「延迟队列配置开关」，**已在此更正**。

另注意与 `C0742` 的区别：

| 常量类 | 已知引用 | 用途 |
| --- | --- | --- |
| `C0732` | `.a1.f3789`（M3U UTF-8，`findings-format.md:724`）、`.U.f3789`（CUE remap，`findings-core.md:107`）、`.Q.f3810`、`.R.f3810` | 队列与格式相关开关 |
| `C0742` | `.U.f3810`（播放列表列表排序，`findings-db.md:230`）、`.O.f3789`、`.f1`、`.f3414`、`.f3418` | 媒体库／列投影／排序开关 |

**两个类的初始化均未反编译**（`findings-db.md:469`：`C0742` "not enumerated"；`findings-queue.md:352`：`C0732` 取值集合未解）。

## 8. 错误码语义表

| 码 | 含义 | 精确触发条件 | 证据 |
| --- | --- | --- | --- |
| `1` | 成功前进／后退一首 | `next`：`moveToNext()` 成功；`prev`：`moveToPrevious()` 成功 | `findings-queue.md:91-92`、`:167-168` |
| `2` | 成功且**换了分类** | `nextCategory`／`prevCategory` 中 `loadFilesCursorFromCatCursor(...) > 0` 时改写为 `2` | `findings-queue.md:238-240`、`:279-281` |
| `3` | 单曲循环原地重播 | `next`：`i2 == 3 && z && hasSomething()` | `findings-queue.md:75-77` |
| `-1` | 游标 null／已关闭；或 `uriCore` 未被赋值 | `next`：`mFilesCursor == null \|\| isClosed()`；`prev`：`mFilesCursor == null`；`next` 重洗牌分支中 `moveToFirst()` 失败时 `uriCore` 保持 `-1` | `findings-queue.md:87-89`、`:163-165`、`:128-130` |
| `-3` | 到达末尾 | `next` 越界且无可走分支 | `findings-queue.md:93-96`、`:138` |
| `-4` | 到达开头 | `prev` 越界后（随机／无分类游标）；`prevCategory` 回绕失败 | `findings-queue.md:169-172`、`:181`、`:264-267` |
| `-6` | 不支持 | `!supportsCategoryNavigation()`；`mCatCursor == null`；`mFilesEntity == null`；`toUriCore` 实体解析失败 | `findings-queue.md:212-213`、`:223-225`、`:231-235`；`findings-core.md:101`、`:118` |
| `-8` | 预取：该重洗牌 | `next` 重洗牌分支且 `z2` | `findings-queue.md:124-126` |
| `-9` | 预取：队列已到末尾 | `next` 越界 + 队列模式 + `z2` | `findings-queue.md:101-103` |
| `-10` | 预取：该转队列 | `next`：`z2 && shouldMoveToQueueAfterSong()`；或越界时 `z2 && shouldMoveToQueueAfterList()` | `findings-queue.md:78-81`、`:116-118` |
| `-11` | 预取：该换分类 | `next` 换分类分支且 `z2` | `findings-queue.md:133-135` |

**本轮更正**：`-8` / `-9` / `-11` 的具体条件首次确认（v1 只写「语义未说明」）。

### 8.1 错误码 → UI Toast 映射

【实证·产物】`findings-core.md:50-53`（映射发生在 `PlayerService.L(...)`，不在 `b0` 内）：

```
i == -1  →  too_many_failed  /  no_files_in_the_db
i == -3  →  end_reached
i == -4  →  shuffle_history_start_reached   (当 getShuffleMode() != 0)
         →  start_reached                    (否则)
```

⚠️ `-1` 映射到**两个**文案（`too_many_failed` / `no_files_in_the_db`），二者选择条件未在产物中说明。`findings-queue.md:353` 注明该映射本次未复核。

> `b0.next/prev` 只返回整数码，UI 语义在上层决定。

## 9. 与 SpMusic 的对照表

SpMusic 侧事实来源：`playbackModes.ts`、`pageShuffleSession.ts`、`playbackQueue.ts`、`useAudioPlayer.ts`（本工作区已核对代码）。

| 维度 | Poweramp | SpMusic | 差异性质 |
| --- | --- | --- | --- |
| **队列本体** | **活游标** `mFilesCursor` | **物化 `Vec`**：`PlaybackQueueSelection.entries` → `PlaybackQueuePlaylist.tracks`（`useAudioPlayer.ts:3933-3940`） | 根本性：游标 vs 数组 |
| **顺序权威** | SQL `ORDER BY sort`（`k3.X0`）／`queue.sort`（`m3.X0`） | 后端 `tracks` 顺序（`playlist.rs:197-203` 按文件名），前端仅随机／循环改索引 | 排序发生的层不同 |
| **前进** | `moveToNext()`；越界转入「重洗牌／下个分类／重播队列／退出队列」分支链 | `resolveNextTrackIndex(tracks, idx, +1, mode)`（`playbackModes.ts:73-79`），数组索引回绕 | Poweramp 有真实「终点」；SpMusic 结构性回绕 |
| **随机（一般）** | 纯随机 `mShuffle==1` + 分类型随机（`!=1` 且非 0）；纯随机 = **全局文件洗牌视图**（Q2 待验证） | `shuffle-all` = 在**当前队列数组内**随机取索引 | 见 9.1 |
| **随机算法** | SQL `ORDER BY V0()` 物化洗牌结果到 `shuffle_order` 列，**需持久化** | ⚠️ `shuffle-all` 每次 `Math.random()` 现算（`playbackModes.ts:38-40`），**已播集合不去重** | 见 9.2 |
| **随机 + 跨分类** | **禁止**：`modesSupportCategoryNavigation(1)==false` ⇒ 分类导航禁用 | **允许**：`shuffle-category-order`／`shuffle-category-random` 显式实现跨分类（`playbackModes.ts:42-71`） | 见 9.3 |
| **随机下的上一首** | **`-4` 直接失败**，不跨分类、不回绕（Q4 已关闭） | ⚠️ `shuffle-all` 下 `resolveShuffleAllIndex` **无 `direction` 参数**（`playbackModes.ts:38-40`）⇒ prev 与 next 行为相同 | 见 9.4 |
| **随机 + 循环的上一首** | **永不回绕**（`mShuffle==1` 先 `return -4`，`mRepeat==1` 分支不可达） | `shuffle-all` + `all-categories-until-stop` 时改用 `pageShuffleSession`：**Fisher-Yates 固定序列，prev 可正确后退，到头返回 `null`** | SpMusic 在特定组合下更完整 |
| **单曲循环** | `next` 且 `mRepeat==3 && z` → `return 3`；`prev` **无对应分支**，落到「上一分类」 | `repeat-one` 时 `targetIndex = currentIndex`（`useAudioPlayer.ts:3131-3133`），**next/prev 都原地** | SpMusic 更对称 |
| **队列表** | **独立表** `queue`（`INNER JOIN`，无谓词）；加入队列 = 复制行 | **无独立表**；队列是内存 `Vec`；持久化靠 localStorage 快照 | Poweramp 可跨会话保留队列 |
| **队列作用域** | `queue` 全局，无「来源」概念 | `kind: 'playlist'` **必须**带非空 `sourceScope`；`kind: 'all-songs'` **刻意不带**（`playbackQueue.ts:30-31`） | SpMusic 显式建模了「队列来源」 |
| **延迟队列** | 有：`mHasPendingQueue` + 两个**不同型**判定（值 3 = 仅列表播完才切） | **无对应机制** | SpMusic 缺该能力 |
| **分类来源** | **数据库游标** `mCatCursor`（父分类列表） | **每首歌自带的标签字段**：`track.category ?? track.album`（`playbackModes.ts:21-27`） | 见 9.3 |
| **队列越界退出** | 队列模式越界会 `exitQueueImpl()`（next 受配置门控，prev 无条件） | 无「队列模式」概念，不会退出 | 概念差异 |
| **预取探测** | `next(z, z2)` 的 `z2` 返回 `-8/-9/-10/-11` 信号，且**无副作用** | 无预取探测码；预取由 `prefetchAdjacentPlaylistTracks` 独立完成 | 接口形态不同 |

### 9.1 关键差异：随机到底在哪个集合上洗牌

- **Poweramp**：随机 = 把播放源**切换**成 `getFiles()` + `?shs=1`【实证·产物】`findings-core.md:161-165`。当前播放列表的成员关系**不再是队列的定义**（但范围是否有额外限制 ⇒ **Q2 待验证**）。
- **SpMusic**：随机 = 在**当前队列数组**（`queueTracks`）内部选下一个索引（`useAudioPlayer.ts:3133`）。队列的集合身份不变，只有遍历顺序变随机。

这决定了后续所有差异：Poweramp 的随机是「换集合 + 换顺序」，SpMusic 的随机是「保留集合 + 换顺序」。前者的行为后果（丢失分类上下文）迫使它禁用分类导航；后者不需要。

### 9.2 关键差异：随机是否有历史

| | Poweramp | SpMusic（`shuffle-all` + 非 `all-categories-until-stop`） | SpMusic（`shuffle-all` + `all-categories-until-stop`） |
| --- | --- | --- | --- |
| 算法 | SQL `ORDER BY` 物化 | 每次 `Math.random()` 现算 | Fisher-Yates 生成固定序列 |
| 是否有序列 | 有（持久化到 `shuffle_order`） | **无** | 有（`pageShuffleSession.order`，运行时） |
| 已播是否去重 | 是（序列天然不重复） | **否** | 是 |
| 能否 prev | 仅能走物理游标倒退；到头 `-4`，**不回绕** | **不能**（prev 同样随机跳） | **能**（`resolvePageShuffleTarget` 支持 `direction = -1`） |
| 到头行为 | `-4` + `shuffle_history_start_reached` | 无「到头」概念 | 返回 `null` ⇒ 调用方判定终止（`useAudioPlayer.ts:2585-2586`） |

> SpMusic 里**已经存在**一种「洗牌序列 + 可回退 + 到头终止」的实现（`pageShuffleSession.ts`），只是被 `repeatMode === 'all-categories-until-stop'` 这个额外条件门控（`useAudioPlayer.ts:612`）。这是评估改动成本时最重要的内部事实。

### 9.3 关键差异：为什么 Poweramp 必须禁止随机跨分类，而 SpMusic 可以允许

**Poweramp 的约束是结构性的，不是偏好**：

```
分类 = mCatCursor（数据库父分类游标的当前行）
随机 = 把队列换成全局文件洗牌视图
     ⇒ 队列不再属于某个分类
     ⇒ mCatCursor 与 mFilesCursor 失去成员关系
     ⇒ 「下一个分类」无定义
     ⇒ 必须禁用（modesSupportCategoryNavigation(1) == false）
```

**SpMusic 没有这个约束**：

```
分类 = 每首歌的 track.category ?? track.album（playbackModes.ts:21-23）
     ⇒ 分类是「歌的属性」，不是「游标的位置」
     ⇒ 无论顺序怎么随机，当前曲目的分类始终可知
     ⇒ 「下一个分类」永远可算
     ⇒ 不需要禁用
```

**评价：SpMusic 的建模更适合「允许随机跨分类」。**

理由：
1. **分类作为数据属性是更弱的耦合**。它不依赖游标状态，因此与任何遍历策略正交，可自由组合。
2. **Poweramp 的禁用是「实现泄漏到产品」**。用户在大列表里开了随机就无法用「下一个专辑」，而这恰是最需要跨专辑跳跃的场景。禁用的根因是用游标实现分类，而非产品判断。
3. **SpMusic 的代价是每个候选曲目都要算 `getTrackCategory`**（`playbackModes.ts:49`、`:59`、`:68` 都做全数组 `map`+`filter`）。复杂度 O(n) per 跳转，对万级列表是实际开销。这是「更灵活」换来的成本，可优化但不必回退设计。

> 但要注意：SpMusic 两个模式名里的「order」／「random」**指向对象不明确**，容易误读。按代码（`playbackModes.ts:42-71`、`:75-76`）：
>
> | 模式 | 分类选择 | 分类内选择 | 实现函数 |
> | --- | --- | --- | --- |
> | `shuffle-category-order` | **顺序**（当前分类索引 + direction） | **随机** | `resolveCategoryOrderRandomIndex` |
> | `shuffle-category-random` | **随机**（边界处随机选分类） | **顺序**（分类内按序走） | `resolveCategoryRandomSequentialIndex` |
>
> 即两名字里各有一个词描述分类、一个词描述分类内，但**哪个词对应哪一层并未统一**：`-order` 读作「分类有顺序」成立；`-random` 读作「分类内随机」则不成立。本文不判定为缺陷，仅记录为**命名歧义**（属本文范围之外）。

### 9.4 SpMusic 的一处缺陷级事实

`resolveShuffleAllIndex` 的签名是 `(tracks, currentIndex)`，**没有 `direction` 参数**（`playbackModes.ts:38-40`）：

```ts
function resolveShuffleAllIndex(tracks: readonly TrackSummary[], currentIndex: number) {
  return randomFromIndexes(tracks.map((_, index) => index), currentIndex, currentIndex)
}
```

而 `resolveNextTrackIndex` 把它无差别用于两个方向（`playbackModes.ts:74`）。

⇒ **在 `shuffle-all` 模式下，`prev` 与 `next` 行为完全相同：随机跳到另一首。** 「上一首」在纯随机模式下语义丢失。

与 Poweramp 对照：Poweramp「随机下 prev 返回 `-4`」至少**如实告诉用户「回不去」**；SpMusic 则**给出一个看似成功但方向错误的跳转**。就用户困惑程度而言二者是**两种不同的失败方式**，不能简单说谁更优。

⚠️ **适用范围**（否则易误判为全局缺陷）：仅对 `repeatMode !== 'all-categories-until-stop'` 成立。当 repeat 为 `all-categories-until-stop` 时 `getPageShuffleSession` 介入（`useAudioPlayer.ts:611-623`），`resolvePageShuffleTarget(..., -1)` 能正确后退。此组合门控是否为有意设计，代码注释未说明——`useAudioPlayer.ts:617-618` 只解释了「运行时遍历、不恢复未保存历史」，未解释为何与 repeat 绑定。

更准确的说法是：**SpMusic 存在两种并存的随机实现**——「无方向的纯随机跳转」（`shuffle-all` 常规路径）与「有方向的洗牌序列」（`pageShuffleSession`）；后者只在特定 repeat 组合下启用，导致 `prev` 语义随 repeat 模式变化。

## 10. 可借鉴 / 不建议照抄（提案，非现状）

> 本章全部为**提案**，不代表已批准范围，也不是对 SpMusic 现状的描述。

### 10.1 可借鉴

| # | 做法 | 理由 | 对应 SpMusic 现状 |
| --- | --- | --- | --- |
| A1 | **显式的「到达端点」返回码 + 专属文案** | Poweramp 用 `-3`／`-4` 明确区分「到尾」「到头」，随机时换成 `shuffle_history_start_reached`。比「静默回绕」对用户更诚实——用户知道播放停止了，而不是以为播放器还在工作 | SpMusic 用 `(idx + dir + len) % len` 结构性回绕（`playbackModes.ts:78`），**没有「到头」状态**。`sequential`／`all-categories-until-stop` 已有 `stopsAtPlaylistEnd` 判定（`useAudioPlayer.ts:2587-2588`），但随机路径没有 |
| A2 | **把「洗牌序列」与「显示顺序」分离，且不破坏原始顺序** | Poweramp 用独立 `shuffle_order` 列，`sort` 永不被改写（`findings-db.md:308`）。SpMusic 的 `pageShuffleSession` 也是这个思路（只存运行时 `order`，不动 `tracks`，`pageShuffleSession.ts:5` 注释明确） | 已有正确实现，**但只在 `all-categories-until-stop` 组合下启用**。可考虑推广到全部随机模式 |
| A3 | **区分「播放列表」与「播放队列」两个概念** | Poweramp 是两张表；SpMusic 用 `PlaybackQueueOrigin.kind` 区分，且 `all-songs` 刻意不带 `sourceScope`（`playbackQueue.ts:30`） | 已具备，**且建模更显式**（Poweramp 的 `queue` 表没有来源概念） |
| A4 | **`z2`（只读探测）作为显式参数，且保证无副作用** | `next(z, z2)` 的 `z2` 路径有 4 个专用信号（`-8/-9/-10/-11`），且**不执行** `mHasPendingQueue = false`、不移动游标、不做 `updateCurrentTrack`。这让「预取」与「执行」共用一套判定逻辑而不互相污染 | SpMusic 的预取由 `prefetchAdjacentPlaylistTracks` 独立实现，与换曲逻辑不共享判定。Poweramp 的「同判定、双模式」在需要保证预取与真实换曲一致时更可靠 |
| A5 | **游标／惰性迭代而非全量物化** | Poweramp 队列是游标，5 万首列表不一次性进内存 | SpMusic 是物化 `Vec`。**但对本地桌面播放器，物化带来的可控性（稳定索引、易做可视化、易做队列编辑）通常比内存收益更重要**。不建议为省内存改成游标 |
| A6 | **「延迟队列」的产品概念，且区分「单曲播完切」与「仅列表播完切」** | 用户从列表开始播放，队列挂起，播完自动接管。值 `3` = 仅列表播完才切，粒度更细 | SpMusic 无对应能力。若未来做「下一首播放」，可参考其状态建模（`mHasPendingQueue` + 两个**不同型**判定） |

### 10.2 不建议照抄

| # | 反模式 | 理由 |
| --- | --- | --- |
| N1 | **随机时完全禁用分类导航** | 「用游标实现分类」导致的结构性限制（§9.3），不是产品判断。SpMusic 的分类是曲目属性，没有这个约束，**不应人为引入** |
| N2 | **`prev` 在随机下直接失败（`-4`）** | 对用户是能力缺失：随机播放中想回上一首是合理诉求。SpMusic 的 `pageShuffleSession` 已证明「洗牌序列 + 可回退」可实现且成本不高 |
| N3 | **`next` / `prev` 在队列越界时行为不同构** | `next` 走「配置 → repeat → `-3`」三步，`prev` 无条件退出（§6 第 1/2 条）。同一个「越界」事件两个方向两种后果，不可辩护 |
| N4 | **`prevCategory` 缺 `startQueueIfNeededOnList()`** | 延迟队列只在前进时启动，后退时挂起队列被忽略。属遗漏而非设计【推断】 |
| N5 | **`prevCategory` 缺 `mRawFileMode` 恢复** | `nextCategory` 有、`prevCategory` 无，且无 `z2` 可解释。疑为遗漏【推断】 |
| N6 | **`prevCategory` 日志打印 `"nextCategory ..."`** | 复制粘贴错误。虽无功能影响，但会让日志排障时误判方向 |
| N7 | **单曲循环下 `prev` 落到「上一分类」** | `mRepeat == 3` 时 `next` 原地重播、`prev` 跳上一分类（`findings-queue.md:187-190`）。同一模式两个方向语义完全不同，用户无法预测 |
| N8 | **依赖未解出的混淆配置常量作为行为开关** | `C0732.Q.f3810` / `C0732.R.f3810` **取值与来源均未解**（§7.3）。任何「配置为 N 时行为如何」的描述都只是基于比较字面量的推断 |
| N9 | **洗牌结果持久化到 DB 列** | `shuffle_order` 落库意味着洗牌状态跨会话留存。对本地播放器，`pageShuffleSession` 这种「运行时序列 + 不持久化」更简单，且避免「昨天的洗牌顺序今天还在」。SpMusic 注释已明此立场（`pageShuffleSession.ts:5`） |
| N10 | **同一方法内两套「是否随机」判定并存** | `next()` 里换分类用 `mShuffle != 1`、重洗牌用 `f.B(mShuffle)`（§5.4）。即使 `f.B` 最终等价，这种写法也让行为难以静态推断。属可读性／可维护性反模式 |
| N11 | **冗余的死条件** | `prev()` 的 `if (i3 != 1 && ...)` 中 `i3 != 1` 恒真（§3.2）。虽被混淆器保留、无功能影响，但会让读代码的人误以为存在第三种情形 |

### 10.3 若只做一件事

**建议优先修 SpMusic 的 `shuffle-all` 下 `prev` 语义丢失（§9.4）** —— 因为：

1. 这是**用户可感知的功能缺陷**（按上一首会随机跳到另一首），而 Poweramp 至少给出明确的「回不去」反馈；
2. **修复成本低**：`pageShuffleSession` 已实现完整的「洗牌序列 + 双向遍历 + 到头终止」，只需放宽其启用条件（当前被 `repeatMode === 'all-categories-until-stop'` 门控，`useAudioPlayer.ts:612`）；
3. 它同时解决 A1（到头终止）、A2（序列与顺序分离）与 A4（判定复用）三个借鉴点。

## 11. 待验证清单（诚实标注）

### 11.1 状态总览

| # | 问题 | 状态 | 说明 |
| --- | --- | --- | --- |
| **Q1** | 8 个方法体是否如任务卡所述 | ✅ **已关闭** | 8/8 全部属实（`findings-queue.md`）。但发现 1 处任务卡描述错误（`shouldMoveToQueueAfter*` 不同型）与多处遗漏，已在 §7、§4、§6 更正 |
| **Q2** | 随机播放是否对全局文件库洗牌 | ✅ **已关闭**（2026-11-27） | `prepareFilesUri` 已读到：2/4 档给文件 URI 加 `shs=1`，1 档按 `hier_flat_shf`（默认 true）加 `shs=h`，0/3 档不加。见 §12.4 |
| **Q3** | `C0732.Q.f3810` / `C0732.R.f3810` 是否存在 | ✅ **已关闭**（2026-11-27） | 实为 fastprefs 偏好：`Q`=`queue_start`(默认 2，三档 1/2/3)，`R`=`queue_end`(默认 1，两档)。见 §16.1 |
| **Q4** | `prev()` 中 `mShuffle==1` 与 `mRepeat==1` 的分支先后 | ✅ **已关闭** | `mShuffle==1` 在前并直接 `return -4` ⇒「随机+循环下 prev 回绕」**不成立**。见 §3.2、§4.2 |
| **Q8** | `androidx.appcompat.widget.f.B(int)` 的判定逻辑 | ✅ **已关闭**（2026-11-27） | `f.smali:1000-1025` 真值集 = **{1,2,4}**，语义为「是否打乱歌曲」；**不等价于 `mShuffle == 1`**。见 §12.1 |
| **Q9** | `updateCurrentTrack(int)` 的语义 | ✅ **已关闭**（2026-11-27） | 仅按当前游标行刷新 `mCurrentTrack` 并回传码值，不移动游标。§3.2「到头」= **原地重播第 1 首**。见 §12.6 |
| **Q5** | `-1` 到 Toast 的完整映射（`too_many_failed` vs `no_files_in_the_db`） | ✅ **已关闭**（2026-11-27） | 不是二选一：两条被打包成 `CharSequence[2]` 同发；条件 `p1==5 && p2!=7 && (flags&0x2000)==0`。见 §16.2 |
| **Q6** | 队列模式下 `exitQueueImpl()` 的返回码 | ✅ **已关闭**（2026-11-27） | 成功 `2`（`:411-413`），`restoreNP <= 0` 时 `-6`（`:416-418`）。见 §16.3 |
| **Q7** | `C0732.Q.f3810` 值 `1` 与 `2` 的行为差异点 | ✅ **已关闭**（2026-11-27） | 差异在 `queue_start` 语义：1=立即、2=当前曲后、3=当前列表后。`AfterSong` 内 1/2 等价是同一定义的必然结果。见 §16.1 |
| — | 实体 URI 段字符串（如 `/playlists` vs `/playlist`） | 低优先 | 与队列行为无关（`findings-core.md:243-245`、`findings-db.md:465`） |

### 11.2 已关闭项的复核方式

| 项 | 复核入口 |
| --- | --- |
| Q1 | `.rea-analysis/findings-queue.md` §4–§7（方法体原文）+ §11（Evidence ID 索引） |
| Q4 | `.rea-analysis/findings-queue.md:179-182`（`if (i3 == 1) return i;` 位置）+ `:198`（结论） |
| Q3（存在性） | `.rea-analysis/findings-queue.md:303`（`C0732.Q.f3810`）、`:105`（`C0732.R.f3810`）、`:334-342`（常量对照表） |

### 11.3 本轮对任务卡的更正汇总

| # | 任务卡原文 | 实证事实 | 证据 |
| --- | --- | --- | --- |
| 1 | 「另有 `shouldMoveToQueueAfterSong()` **同型**」 | **不同型**：`AfterSong` = `i==2 \|\| i==1`；`AfterList` = `i==1 \|\| i==2 \|\| i==3`。值 `3` 仅存在于 `AfterList` | `findings-queue.md:304`、`:316` |
| 2 | 把 `C0732.Q.f3810` 与 `C0732.R.f3810` 混提为「配置开关」 | **不同内部类的同名字段**：`Q` = 延迟队列时机；`R` = 队列播完是否退出 | `findings-queue.md:105`、`:303`、`:315` |
| 3 | `prev` 中「`mRepeat == 1`：`if (mShuffle != 0 \|\| cursor.moveToLast()) i2 = 1` ← 随机时不回绕」（表述让读者以为分支顺序未定） | **已定**：`mShuffle==1` 的 `return` 在前，该分支对随机**不可达**；且 `i3 != 1` 是死条件 | `findings-queue.md:179-186` |

### 11.4 对本文 v1 自身的更正汇总

| # | v1 说法 | 更正 |
| --- | --- | --- |
| 1 | §6 第 1 条：「`next` 队列越界：若 `mRepeat == 1` 则重播，否则退出」 | 顺序相反：**先看 `C0732.R.f3810 == 1`** 决定退出；`mRepeat` 只在其后决定重播 |
| 2 | §3.3：`nextCategory` 的 `isQueueMode()` 「`exitQueueImpl()`（随后继续，非直接返回）」 | 实际是 **`return exitQueueImpl();` 直接返回** |
| 3 | §4.1：「重洗牌条件 = `mRepeat==1 \|\| (==2 && 父实体为 o0)` 时若随机」 | 需拆成两套判定：`f.B(mShuffle)`（重洗牌）与 `mShuffle != 1`（换分类）；且 `!z` 也是换分类触发条件 |
| 4 | §7：「两者同型」 | **不同型**（见 §11.3 第 1 条） |
| 5 | §8：`-8`/`-9`/`-11`「语义未说明」 | 条件已确认（见 §8 表） |
| 6 | §11 Q1 状态「待验证」 | **已关闭** |
| 7 | §0「重要诚实声明」称 8 个方法体不在产物中 | **已改写**（迁移为 §0「关于队列方法体的证据状态」），现为【实证·产物】 |

### 11.5 2026-11-27 随机器制修订（对应 §12）

| # | 原说法 | 更正 |
| --- | --- | --- |
| 1 | §5.3「`mShuffle != 1` 且有 `mCatCursor` 时走 `nextCategory`」被读成 `== 2` 的专属分支 | **不限于 2**：`mRepeat ∈ {2,5}` 或 `p1 != 0` 时，**3 与 4 档同样走 `nextCategory`**；仅 `mShuffle == 1` 被排除（`b0.smali:6981`） |
| 2 | 「随机 = `getFiles()` + `shs=1`」被当作全部随机档的通式 | **仅 1 号档**（且受 `queue_no_shuffle`／`hier_flat_shf` 影响）；2/4 档是在**当前分类内**加 `shs`，3 档对歌曲层**不加** |
| 3 | 分类随机顺序来源未定 | 定为**分类表自身的 `shuffle_order` 列**（`getParentCategoryListUriMatch` 仅 3/4 档加 `shs=1`），非内存排序 |
| 4 | `mRepeat` 取值未枚举 | 资源已给出：`REPEAT_NONE=0 / ON=1 / ADVANCE=2 / SONG=3 / ADVANCE_AND_STOP=5`（`res/values/integers.xml`） |

## 12. 随机器制实证追加（2026-11-27，闭合 Q2 / Q8 / Q9）

> 口径：**build-1025**（`.rea-analysis/smali/smali/`）。本节所有行号为该产物物理行号（1 起点）。
> 标记：【实证·产物】= 直接读到方法体/字面量；【推断】= 由多处实证推出的模型，未被单一常量直接证实。

### 12.1 mShuffle 完整枚举与 UI 五档（闭合 Q8）

枚举值来自资源，不是猜的【实证·产物】：

```
.rea-analysis/decoded/res/values/integers.xml
  SHUFFLE_NONE = 0   SHUFFLE_ALL = 1   SHUFFLE_SONGS = 2
  SHUFFLE_CATS = 3   SHUFFLE_SONGS_AND_CATS = 4
```

对应播放界面随机按钮的五档（同文件 + `strings.xml`）：

| 值 | 资源名 | UI 文案 | 语义 |
| ---: | --- | --- | --- |
| **0** | `SHUFFLE_NONE` | Shuffle Off | 关闭 |
| **1** | `SHUFFLE_ALL` | Shuffle All | 随机全部歌曲（打乱整个文件库） |
| **2** | `SHUFFLE_SONGS` | Shuffle Songs | 随机歌曲（**分类保持顺序**，`shuffle_songs_line2` = "Categories remain in order"） |
| **3** | `SHUFFLE_CATS` | Shuffle Categories | 随机分类（**歌曲保持顺序**，`shuffle_cats_line2` = "Songs remain in order"） |
| **4** | `SHUFFLE_SONGS_AND_CATS` | Shuffle Songs/Categories | 歌曲与分类都随机 |

取值域由 `b0.extractShuffle` 硬钳制【实证·产物】：`b0.smali:449-453` 读 `shf` 查询参数后判 `if (0 <= v && v <= 4) return v;`，否则记 `"invalid shuffle for uri="` 并返回 `-1`（`:462-480`）。**不存在第 5、6 档。**

**`f.B(int)` 判定（原 Q8）已闭合**【实证·产物】：

```
androidx/appcompat/widget/f.smali:1000-1025
.method public static B(I)Z
    if-eq p0, 1  -> true      // SHUFFLE_ALL
    if-eq p0, 2  -> true      // SHUFFLE_SONGS
    if-eq p0, 4  -> true      // SHUFFLE_SONGS_AND_CATS
    return false              // 0(关闭) 与 3(仅分类随机) 均为 false
```

⇒ `f.B` 真值集 = **{1, 2, 4}**；`{0, 3}` 为假。**语义 = "这一档是否打乱歌曲顺序"**，与 `mShuffle == 1` 完全不等价（这正是原 Q8 要求的更正）。

### 12.2 next() 的重洗牌门控与分类推进（闭合 Q3 分支）

`b0.next(ZZ)`【实证·产物】`b0.smali:6785-7077`。分类游标耗尽后（`:6885 if-gez v5`）分两条主路：

- **`mRepeat == 1`（单分类循环）→ `:7022 goto :goto_2` 分支**：
  - `f.B(mShuffle)` 为真（1/2/4）→ `:7036` 调 `toUriCore(mFilesUri, true, -1, false)` ⇒ **分类内整段重新洗牌**；
  - `f.B(mShuffle)` 为假（0/3）→ `:7048 cursor.moveToFirst()` ⇒ **回到本分类第 1 首**（3 号档因歌曲顺序不变，就是"顺序循环"）。
- **`mRepeat != 1`（推进/关闭）→ `:6961-7010`**：
  - 前提 `mShuffle != 1` 且 `mCatCursor != null`（`:6979-6985`）；
  - 触发条件 `mRepeat ∈ {2, 5}` 或 `p1 != 0`（`:6987-6993`）；
  - 命中则 `nextCategory(mRepeat != 5)`（`:7006`），否则 `v4 = -3`（到头，`:7018`）。

**关键推论**：`mShuffle == 1`（SHUFFLE_ALL）被 `:6981` 显式排除在"换分类"之外 ⇒ **全局随机时不会做分类推进**，因为队列本身就是全库洗牌视图。这与 13.3 的 `shs=1` 一致。

分类推进方向由 `nextCategory`【实证·产物】`b0.smali:7079-7168` 决定：`mCatCursor.moveToNext()`，到头且 `p1` 为真则 `moveToFirst()` 回绕（`:7139-7159`）。**`mCatCursor` 的物理顺序 = 分类的随机或顺序顺序**，不是另建数组。

### 12.3 分类随机 = 给分类列表自身加 shs=1（闭合 Q4 后半）

`b0.getParentCategoryListUriMatch`【实证·产物】`b0.smali:6550-6629`：

```
if (mShuffle == 3 || mShuffle == 4) uri.appendQueryParameter("shs", "1")   // :6582-6595
```

⇒ **只有 3（仅分类随机）和 4（歌曲+分类）会给"分类列表"加 `shs=1`**。也就是说分类的随机顺序**不是内存排序**，而是分类表自身的 `shuffle_order` 列排序（见 13.5）。`mCatCursor` 就是这条 SQL 的游标，顺序随 DB 持久化。

### 12.4 扁平视图改分类型随机（闭合 Q2）

`b0.prepareFilesUri(o0, uri, mode)`【实证·产物】`b0.smali:3964-4043`：

```
mode==1: 若实体是 m3(queue) 且 prefs.В.C(queue_no_shuffle) 为真 -> 不加 shs
         否则 shs = (prefs.В.U ? "h" : "1")
mode==2 或 4: shs = "1"          // :4024-4034
mode==0 或 3: 不加 shs           // 走 :goto_0
```

- `prefs.В.U` = 偏好键 **`hier_flat_shf`**（`prefs/В.smali:789-795`），默认值 **true**（`<clinit>` 中 `v2 = 0x1`，`В.smali:389`）。
- `shs=h` 的查询语义【实证·产物】`rest/library/y0.smali:127-245`：以当前文件夹为根，用
  `path BETWEEN (SELECT path FROM folders WHERE _id=?) COLLATE NOCASE AND RTRIM(...)||'0' COLLATE NOCASE`
  圈定**整个文件夹层级**（`:189`），再按 `shuffle_order` 排。

⇒ **在「所有歌曲 / 单一播放列表」这类无父分类列表下选 Shuffle Songs（2）**：**既不退化为顺序，也不做隐式专辑/文件夹分组**——默认 `hier_flat_shf=true` 时对整个文件库做一次扁平随机（`shs=h`）；关掉该偏好则退化为与 1 号档相同的 `shs=1` 全库随机。3 号档（Shuffle Categories）在扁平列表下**不加 shs**，即**等价于关闭随机**——因为此处"分类"层级不存在，无对象可洗。

### 12.5 shuffle_order 的生成与 played_at 权重（闭合 Q7）

**生成**：所有可洗实体表在插入时就分配随机序【实证·产物】，模式统一为
`ABS(MAX(-9223372036854775807, RANDOM()))`：

| 表 | 位置 |
| --- | --- |
| `folder_files`（歌曲） | `scanner/library/А.smali:142` |
| `folders` | `scanner/folder/y.smali:95`、`scanner/library/А.smali:158` |
| `playlists` | `scanner/folder/y.smali:183` |
| `playlist_entries` | `data/А.smali:2107` |
| `albums` / `artists` / `album_artists` / `composers` / `genres` | `scanner/library/B.smali:78/118/136/154/172` |
| `queue` 洗牌 | `data/А.smali:3964-3970` |

排序子句即 `ORDER BY <表>.shuffle_order`【实证·产物】（`data/А.smali:3942`、`rest/library/j3.smali:147`）。

**`played_at` 权重**【实证·产物】：重洗牌时按"是否播过"把值域拆成正负两半——

```
rest/library/n0.smali:148  UPDATE folder_files SET shuffle_order=-ABS(MAX(...,RANDOM())) WHERE played_at<=?
rest/library/n0.smali:156  UPDATE folder_files SET shuffle_order= ABS(MAX(...,RANDOM())) WHERE played_at>?
```

同样的成对 SQL 存在于 `queue`（`m3.smali:473/481`）、`bookmarks`（`a0.smali:283/291`）、`albums`（`i.smali:54/76`）、`folders`（`x0.smali:373/389`），以及通用实现 `х.smali:227/259`（表名由 `n()` 注入）。
分界值来自 `SELECT played_at ... LIMIT 1 OFFSET ?`（`n0.smali:132`）。

**分界值不是一个常量，而是由 `shuffle_random_factor` 算出的 pivot**【实证·产物】。

`shuffle_random_factor`：float 偏好，默认 `0.5f`（`rest/library/у.smali:1143-1151`），全库唯一读取点 `rest/library/х.smali:380-402`：

```
f  = clamp(pref, 0.0f, 1.0f)    // Utils.у(FFF)F，:388
v14 = (f < 1.0f)                // :392-401  —— 是否执行 played_at 分组
v16 = f                         // :570      —— 分组时的乘数
```

`v16` 在方法体里被**直接参与乘法**，不是纯布尔门控：

| 分支 | 位置 | 计算 |
| --- | --- | --- |
| 大表（行数 > 4） | `:712-718` | `pivot = (MIN(played_at) + MAX(played_at)) * f` |
| 小表（行数 ≤ 4） | `:740-754` | `offset = round(行数 * f)`，再 `SELECT played_at ... LIMIT 1 OFFSET offset`（`n0.smali:132`） |

⇒ **`shuffle_random_factor` 是"把播放历史切成新旧两段"的切分比例**：`0.5` = 按时间中点切一半；`0.0` = pivot 落在最早端（几乎所有曲都在"新"侧）；`1.0` = 直接关闭分组（`v14 == 0`，跳过 `P0` 与后续重排），退化为纯 `ABS(RANDOM())` 均匀随机。

**排序方向的实测校正**：`shuffle_order` 的列子句有 ASC / DESC 两种（`p0.smali:709-719`、`d4.smali:187-197`），由排序枚举的 bit30（`0x40000000`）决定（`p0.smali:603-616`）。用 Node `node:sqlite` 按上述两段式 SQL 实测（同批数据）：

```
ASC  pivot=mid   → 负值组在前（played_at 较小的一侧）
DESC pivot=mid   → 正值组在前（played_at 较大的一侧）
```

⇒ **"哪一组先播"不是写死的常量，取决于用户选择的排序方向**。上一版本节写的"未播组整体在前"只在 `ASC` 下成立，属于当时的推断错误，此处更正为：**方向由排序枚举决定，实际顺序请以 `p0.O(int)` 的调用方传入值为准**。

### 12.6 手动选曲与跨分类可逆性（闭合 Q9 与 Q4 前半）

**`updateCurrentTrack(int)`（原 Q9）**【实证·产物】`b0.smali:6170-6195`，仅 26 行：

```
if (p1 > 0) { mTrackInfo=null; if (!mRawFileMode) mCurrentTrack = getCurrentTrack(); }
return p1;   // 原样返回，不移动游标、不切分类
```

⇒ 它**只按当前游标行刷新 `mCurrentTrack` 并回传码值**。因此 `prev()` 在 `mShuffle != 0 && mRepeat == 1` 到头时（`b0.smali:7554-7572`，`v1` 置 1 且**不调 `moveToLast()`**）的实际表现是：**原地重播当前（第 1）首**，既不提示"到头"也不切上一分类。原 Q9 的三种猜测中，"原地重播第 1 首"成立。

**跨分类回退**【实证·产物】`b0.prevCategory(true)` `b0.smali:4045-4163`：

```
mCatCursor.moveToPrevious()               // 分类游标回退一格（:4085）
loadFilesCursorFromCatCursor(mCatCursor, mFilesEntity, mCatUriMatch, mShuffle, 1, 0, 0, 0)   // :4138
if (p1 && ret>0 && mFilesCursor!=null) mFilesCursor.moveToLast()   // :4150
```

第 5 个实参 `p6 = 0`（`:4134 const/4 v6, 0x0`）传入 `loadFilesCursorAndSetState`，而 `reshuffleEntity` 被 `:3095 if-eqz p6, :cond_9` **跳过** ⇒ **返回分类 A 时不重洗牌**，直接复用分类 A 在 DB 中现有的 `shuffle_order`，并 `moveToLast()` 定位到该分类随机序的**最后一首**。

⇒ **完全可逆**：分类 A 的随机序列由持久化的 `shuffle_order` 决定，来回切不改变它。序列只在 `next()` 的重洗牌分支（13.2）或 `reshuffleEntity` 被调用时才变。**手动选曲（`toUri`/`moveFilesCursorToId`）不重洗牌**，而是把游标**定位到该曲在现有 `shuffle_order` 中的位置**（`b0.smali:3765-3846`：按 entry id 在现有游标里找位置，找不到返回 `-5`）——即原 Q7 的第一个选项成立。

### 12.7 手动选曲的真实机制：全局重洗 + 钉顶（修正 12.6）

12.6 的结论需要一处重要补正：**手动选曲确实会触发重洗**，但只发生在"重洗入口"被调用的路径上，且洗完后会把选中项**钉到序列最前**。

**`W(db, uri, id, z)` 的三步事务**（各实体自己的实现，模式完全一致）：

| 实体 | 位置 | 步骤 |
| --- | --- | --- |
| `albums` | `rest/library/i.smali:73-122` | ① `UPDATE albums SET shuffle_order=ABS(MAX(...,RANDOM()))`（全体正值重洗）② 命中当下级的一批置负值 `-ABS(...)` ③ 若 `id != 0` 再 `SET shuffle_order=-9223372036854775808 WHERE _id=?` |
| `folders` | `rest/library/x0.smali:370-417` | ① 层级内 `-ABS(...)` ② 层级外 `ABS(...)` ③ `SET shuffle_order=-9223372036854775808 WHERE _id=?` |

`-9223372036854775808` = `Long.MIN_VALUE`【实证·产物】（`i.smali:112`、`x0.smali:405`、`х.smali:914`、`milk/data/К.smali:116`）。

⇒ **"钉顶"是 Long.MIN_VALUE，不是 0**：在 `ASC` 排序下它排绝对最前；在 `DESC` 排序下排绝对最后。配合 12.5 的方向不确定性，这正是"为什么有时选中曲会跑到列表末尾"的机制来源。

⇒ 对 G7 的最终答案：**不是"把该曲移到新序列开头"这种简单操作，而是"整表重洗 + 把选中项钉到极值"**。是否发生重洗取决于调用方是否走 `W`；若只是 `moveFilesCursorToId`（游标定位，`b0.smali:3765`）则不重洗。

### 12.8 分类级 played_at 是从子项聚合的（回答"分类随机权重"）

这是本轮最重要的结构性发现。所有"分类"实体的 `played_at` **不是**自己记录的，而是每次重排前由 `Y0(db)` 从子项聚合：

| 实体 | 位置 | 聚合 SQL |
| --- | --- | --- |
| `albums` | `rest/library/l.smali:415` | `played_at = IFNULL((SELECT MAX(played_at) FROM folder_files WHERE folder_files.album_id=albums._id), 0)` |
| `artists` | `rest/library/t.smali:296` | 经 `multi_artists` 关联取 `MAX(played_at)` |
| `composers` | `rest/library/d0.smali:416` | 经 `multi_composers` |
| `album_artists` | `rest/library/О.smali:382` | 经 `multi_album_artists` |
| `genres` | `rest/library/z0.smali:394` | 经 `genre_entries` |
| `folders` | `rest/library/u0.smali:268` | `MAX(played_at) FROM folder_files WHERE folder_id=folders._id` |
| `years` | `rest/library/h4.smali:361` | `MAX(played_at) FROM albums WHERE album_year=years.year` |
| `artist_albums` | `rest/library/m.smali:242` | 按 (artist_id, album_id) 联合取 `MAX` |
| `playlists` | `rest/library/j3.smali:586` | 经 `playlist_entries` 取 `MAX` |

基类 `p0.Y0` 是**空实现**（`p0.smali:1013-1017`），故只有声明了聚合的实体会覆盖它。

调用点：`х.smali:561-566`，条件是 `v14`（即 `shuffle_random_factor < 1.0`）为真，**紧接着**才做 `P0` 的负正两段重排（`:598 行数>4` 分支）。

⇒ **语义闭环**：`shuffle_random_factor` 控制"按播放历史把内容切成新旧两段"的切分点；对**分类**而言，这个历史是**其子项历史的聚合最大值**——即"该专辑里最后播过的那首的时间"代表整张专辑的新旧程度。`years` 甚至跨两级聚合（years → albums → folder_files）。

⇒ 这也解释了为什么"Shuffle Categories"在分类层面也能体现播放历史权重：分类的 `played_at` 永远跟随其最新子项自动变化。

### 12.9 本节闭合项汇总

| 原编号 | 结论 | 状态 |
| --- | --- | --- |
| **Q8** | `f.B` 真值集 = {1,2,4}，语义为"是否打乱歌曲" | ✅ 闭合 |
| **Q2** | 扁平视图下 2/4 档加 `shs`（默认 `h`=层级扁平随机），3 档不加（等价关闭） | ✅ 闭合 |
| **Q9** | `updateCurrentTrack` 只刷新当前轨并回传码值；`prev` 到头 = 原地重播第 1 首 | ✅ 闭合 |
| **Q4 前半** | `prevCategory(true)` 不重洗牌，分类 A 序列完全可逆 | ✅ 闭合 |
| **Q4 后半** | 分类随机顺序 = 分类表 `shuffle_order` 列（`shs=1`），非内存排序 | ✅ 闭合 |
| —— | `shuffle_order` 生成式、`played_at` 正负分组 | ✅ 新增实证 |
| —— | `shuffle_random_factor` = **切分比例**（大表按 MIN/MAX 插值，小表按行数取 offset），非纯门控 | ✅ 实证更正 |
| —— | 手动选曲 = **整表重洗 + 选中项钉 `Long.MIN_VALUE`**（`i.smali:112`、`x0.smali:405`） | ✅ 新增实证 |
| —— | 分类 `played_at` = 子项 `MAX(played_at)` 聚合（9 张表，`Y0(db)`） | ✅ 新增实证 |
| —— | 排序方向（ASC/DESC）由排序枚举 bit30 决定，"哪组先播"非固定常量 | ✅ 实测更正 |

---

## 13. 随机入口全量审计与队列随机机制（2026-11-27 第二轮）

> 口径：**build-1025**（`.rea-analysis/smali/smali/`）。本节回应"所有随机方式是否都已逆向"与"随机与实际播放队列的关系"。

### 13.1 随机偏好键全量清单

对 `com/maxmpz/audioplayer/prefs/` 全目录扫描含 `shuffl` 的偏好键【实证·产物】，共 **4 个**（另 3 个在前几节已闭合）：

| 偏好键 | 字段 | 默认 | 读取点 | 作用 |
| --- | --- | --- | --- | --- |
| `shuffle_random_factor` | `rest/library/у.g1` | `0.5f` | `х.smali:380` | 播放历史切分比例（§12.5） |
| `hier_flat_shf` | `prefs/В.U` | `true` | `b0.smali:4025` | 扁平列表下 `shs=h`（§12.4） |
| `queue_no_shuffle` | `prefs/В.C` | — | `PlayerService.smali:718` → `Pipeline2.l(ZZ)`；`b0.smali:4016` | 队列永不随机（§15.4） |
| **`no_reshuffle`** | `prefs/В.V` | — | `H.smali:224`、`PlayerService.smali:9115` | 手动选曲不重洗，只定位 |
| **`no_reshuffle_for_large_lists`** | `prefs/В.n2` | — | `b0.smali:5627` | 超阈值列表不重洗 |
| **`category_shuffle`** | `prefs/В.Z1` | — | `Application.smali:3258`、`list/P.smali:708`、`list/y.smali:198`、`BrowserService.smali:809` | 分类内条目随机 |
| **`bt_ignore_repeat_shuffle`** | `prefs/В.q2` | — | `player/j.smali:532` | 忽略蓝牙 Repeat/Shuffle 命令 |

### 13.2 `no_reshuffle`：手动选曲的重洗总开关

两处读取，语义一致地把"是否重洗"作为 `E(uri, z, ...)` 的第 2 实参传入（即 `toUri` 的 `z`）：

```
player/H.smali:200-232        // 蓝牙/媒体按钮 cmd_play_uri 路径
  if (f.С(uri,"shf") == 1 || == 0)  z = (v9 ^ prefs.В.V)     // :204-232
player/PlayerService.smali:9115-9127   // handleOpenToPlay 路径
  z = (v14 ^ prefs.В.V)                                       // :9119
  E(uri, z, ...)                                              // :9127
```

⇒ **`no_reshuffle=true` 会翻转`z`**：原本要重洗的路径不洗，原本不洗的反而洗。这就是"随机中手动选曲是否重排序列"的真正总开关【实证·产物】。

配合 `H.smali:202-212` 的 `shf` 判定：`shf == 1` 或 `shf == 0` 时（即切到 1 号或 0 号档）才走 `prefs.В.V` 分支；其余档位固定 `z = 1`。

### 13.3 `no_reshuffle_for_large_lists`：按行数阈值封顶

【实证·产物】`b0.smali:5625-5647`：

```
if (prefs.В.n2) {                    // :5627
    if (mFilesCursor.getCount() > х.A) {   // :5635-5643
        v3 = 0;                      // :5645  —— 取消本次重洗
    }
}
```

阈值 `х.A` 按 SDK 分档【实证·产物】（`rest/library/х.smali:14-31`）：

```
SDK_INT >= 28  → 0x4e20 = 20000
SDK_INT <  28  → 0x2710 = 10000
```

### 13.4 队列随机（`queue` 表）与列表随机是两套算法

**关键差异**：列表随机是"整表 `shuffle_order` 重排"（§12.5）；**队列随机是"保留已播历史 + 把当前项与后续未播项整块提到队首"**。

`queue` 表结构（由全部 SQL 反推【实证·产物】，DDL 不在 smali 字符串中）：

| 列 | 语义 | 证据 |
| --- | --- | --- |
| `_id` | 队列项 id | `data/А.smali:3942` |
| `folder_file_id` | 指向 `folder_files._id` | `data/А.smali:3986` |
| `sort` | 插入顺序（`MAX(sort)+1`） | `data/А.smali:4057`、`:4086` |
| `created_at` | 入队时间戳 `System.currentTimeMillis()` | `data/А.smali:4053` |
| `shuffle_order` | 随机器内序号 | `data/А.smali:4004`、`:4020` |

**队列重洗三步**【实证·产物】`data/А.smali:3930-3978`：

```sql
-- ① 选出"当前项 + 未播过的项"到临时表
CREATE TEMP TABLE temp_queue_shuffle_order AS
  SELECT queue._id FROM queue
  INNER JOIN folder_files ON folder_files._id=queue.folder_file_id
  WHERE queue._id=?                                  -- 当前播放项
     OR folder_files.played_at >= queue.created_at   -- 入队后未播过
     OR queue.created_at=0                           -- 强制保留标记
  ORDER BY queue.shuffle_order, queue.sort;

-- ② 全体先归正
UPDATE queue SET shuffle_order=ABS(MAX(shuffle_order, -9223372036854775807));

-- ③ 命中项改为负序号（rowid - (count+1)）⇒ 排到前面
UPDATE queue SET shuffle_order=(SELECT rowid-N FROM temp_queue_shuffle_order
  WHERE temp_queue_shuffle_order._id=queue._id)
WHERE _id IN (SELECT _id FROM temp_queue_shuffle_order);
```

用 `node:sqlite` 实测该算法（6 项队列，当前播放 id3，已播 id1/id2）：

```
front=[3,4,5,6]   back=[1,2]
```

⇒ **已播过的项沉到队尾，当前项连同"入队后还没播过的项"整块提到队首**。这**不是**随机打乱，而是"轮次推进"：一个 shuffle session 内每项只出现一次，播完才轮到已播组。

`created_at=0` 是**强制保留标记**（`data/А.smali:4534`）：设 0 后该行永远满足 `OR queue.created_at=0`，无论是否播过都会进待播区。实测：全部 `created_at=0` 时 6 项全进 front。

### 13.5 随机历史 = 游标位置，无独立栈

【实证·产物】`PlayerService.smali:3028-3057`：`prev()` 返回 `-4`（到头）时，按 `getShuffleMode()` 选提示语——

```
if (b0.getShuffleMode() != 0)  →  "Start of the shuffled category" (0x7f080834)
else                            →  另一条（0x7f080875）
```

全库**不存在**独立于游标的历史栈结构（`b0` 中 `history` 关键词 0 命中）。`prev` 就是 `mFilesCursor.moveToPrevious()`（`b0.smali:7512`）。

⇒ **随机的"上一首"= 在 `shuffle_order` 序列上后退一格**。序列本身持久化在 DB，所以跨进程/跨重启都能原路返回——这也解释了 §12.6 的"完全可逆"。

### 13.6 队列模式与列表模式的分岔

`b0.next/prev/nextCategory/prevCategory` 全部以 `isQueueMode()` 分流【实证·产物】：

| 方法 | 队列模式行为 | 位置 |
| --- | --- | --- |
| `next` | `:6889 if-eqz v1` → `exitQueueImpl()` 或 `moveToFirst()` 循环 | `b0.smali:6889-6935` |
| `prev` | `:7538` → `return exitQueueImpl()` | `b0.smali:7534-7544` |
| `nextCategory` | `:7104` → `return exitQueueImpl()` | `b0.smali:7100-7110` |
| `prevCategory` | `:4063` → `return exitQueueImpl()` | `b0.smali:4059-4069` |

⇒ **队列模式下不做分类导航**：一旦进入 queue，所有 `*Category` 调用都变成"退出队列"。这从架构上保证了 §13.4 那套"轮次推进"算法不会被分类逻辑打断。

### 13.7 本节闭合与边界

| 项 | 结论 | 状态 |
| --- | --- | --- |
| 随机偏好键全量 | 7 个（4 个本轮新增 + 3 个前文），全部有读取点 | ✅ |
| `no_reshuffle` | 翻转 `E(uri,z,...)` 的 `z` 位 | ✅ |
| `no_reshuffle_for_large_lists` | 阈值 20000/10000（按 SDK） | ✅ |
| `bt_ignore_repeat_shuffle` | `player/j.smali:532` 屏蔽 BT 命令 | ✅ |
| 队列重洗算法 | 三步 SQL，实测 "轮次推进" 语义 | ✅ |
| 随机历史栈 | **不存在**，即游标位置 | ✅ |
| 队列 vs 列表随机 | 两套算法，队列模式禁用分类导航 | ✅ |

**~~硬边界~~ → 已闭合**：`queue` 表 DDL 在预置库 `assets/yayi/folders.db` 中找到完整定义，见 §21.2。native 侧已排除（0 命中 SQL 串）。

## 14. 播放界面切歌与封面加载（2026-11-27 第三轮）

> 口径：**build-1025**。本节回应“随机模式下播放界面切换歌曲的机制（歌曲选择与封面加载）”。

### 14.1 架构前提：UI 不参与选曲

播放界面 **不持有 `b0`（队列管理器）的任何引用**【实证·产物】：`widget/player/o2.smali`（6218 行，播放界面主视图）中 `player/b0;->` **0 命中**。

UI 通过两条总线被动接收状态：
- `MsgBus`（`o2.onBusMsg`，`o2.smali:2278`）—— 事件
- `StateBus`（`o2.getIntState/getObjectState` 等，`o2.smali:1324-1575`）—— 状态快照

⇒ **选曲决策 100% 在服务端**，UI 只负责“收到什么显示什么”。这条前提决定了后面所有结论。

### 14.2 选曲链路：服务端驱动，UI 被动

**唯一触发换歌的地方是 `PlayerService`**【实证·产物】（全库 `b0.next`/`b0.prev` 调用方仅 5 处，其中 3 处在 `PlayerService`）：

```
自动推进  PlayerService.smali:1772   b0.next(1, 0)   → L(..., "doAutoAdvance")
上一首    PlayerService.smali:1973   b0.prev()       → L(..., "playWhatInNp")
```

`b0.next/prev` **只返回游标位置（int）**，真正播放由 `PlayerService.L(pos, ...)` 完成（`PlayerService.smali:1784`、`:1991`）。

**UI 侧收到结果后**（`widget/player/t1.smali:1959-1986`，处理 `msg_player_track_changed` = `0x7f0d0096`）：

```
if (obj instanceof g0) {
    this.y = (g0) obj;          // :1970  仅存引用
    this.K = g0.c;              // :1974  曲名
    this.р = g0.К();            // :1980
    this.p = g0.X;              // :1984
}
return;                          // 不做任何选曲/预取
```

⇒ **UI 不做“预取下一首”**：没有 `b0.next` 的试探调用，也没有本地队列。所有“下一首是谁”由服务端在切歌瞬间决定。这一点对随机模式尤其关键——**随机序列的遍历完全发生在服务端游标上**，UI 无法提前知道下一首。

### 14.3 播放界面的消息契约

`o2.onBusMsg`（`o2.smali:2278-2407+`）按消息 id 长链分派。已解析的关键 id：

| id | 名称 | 用途 |
| --- | --- | --- |
| `0x7f0d0096` | `msg_player_track_changed` | 曲目变更 |
| `0x7f0d0097`/`0x7f0d0098` | `msg_player_playing_state_changed(_alt)` | 播放状态 |
| `0x7f0d009a` | `msg_player_repeat_mode_changed` | 循环模式 |
| `0x7f0d009b` | `msg_player_shuffle_mode_changed` | **随机模式变更** |
| `0x7f0d009d` | `msg_player_track_meta_switched` | 元数据切换 |
| `0x7f0d012d` | `msg_gui_vis_prefs_updated` | 可视化偏好 |
| `0x7f0d0314` | `msg_player_entity_reshuffled` | **实体重洗完成** |

`msg_player_entity_reshuffled` 正是 §12.7 中 `reshuffleEntity` 调用 `W()` 后发出的通知（`b0.smali:4186-4192`），UI 据此刷新列表顺序。

### 14.4 封面加载链路

封面**不随 `g0` 对象传递**，而是独立按实体 id 异步加载。完整链路：

```
① 播放界面请求       bitmaps/А.o(aa/А)               // bitmaps/А.smali:1297
② 异步加载器        aa/y (extends bitmaps/А)         // aa/y.smali
③ 解码             aa/х.К(I,J,aa/А,bitmaps/у)       // aa/х.smali:2663，由 aa/y:630 调用
④ 取位图           aa/х.y(String,int,bitmaps/у)      // aa/х.smali:2546
⑤ 回填             bitmaps/А.Р(Bitmap,int,int,aa/А,String)  // aa/y.smali:669
```

**缓存键结构**【实证·产物】`bitmaps/А.smali:138-142`：

```
final [Lcom/maxmpz/utils/С; a;      // 13 个尺寸档位的缓存数组
new-array v1, 0xd, [Lcom/maxmpz/utils/С;
```

⇒ **两级键**：`a[尺寸档位]` → `С<long 实体id, bitmaps/P>`。`X([JII)`（`bitmaps/А.smali:1218-1295`）按 `(ids[], count, 档位)` 精确失效：

```
С.X(long id) → bitmaps/P → P.х(档位, id)     // :1250-1258
```

### 14.5 随机跳转时的封面时序

随机切歌会跨越分类，封面的失效走**双通道**（`aa/y.onBusMsg`，`aa/y.smali:166-265`）：

| 事件 | id | 行为 |
| --- | --- | --- |
| `cmd_app_refresh_aa` | `0x7f0d003c` | 全量失效：`C()` + 重发 `msg_app_aa_refreshed`（`:179-193`） |
| `cmd_app_clean_aa` | `0x7f0d003d` | 按 id 精确失效，**仅当 `p4 == 1` 时**回发完成通知（`:256-264`） |
| `msg_app_aa_refreshed` | `0x7f0d0044` | 刷新完成，UI 重绘 |

`cmd_app_clean_aa` 的 payload 支持三种形态（`:204-254`）：`utils/y`（`[J`+`len`）、裸 `[J`、单个 `Long`。这解释了为什么**随机跳转时可以只失效当前曲的封面**而不清整个缓存。

⇒ **封面切换是“按需失效 + 异步回填”，不是随播放列表整体重建**。随机跳到一首新歌时，只有该曲的缓存项被清，其余 13 个档位下其他曲的封面保持不变。

### 14.6 与随机模式的交互点

| 随机事件 | 对播放界面的影响 | 证据 |
| --- | --- | --- |
| 切到下一首（含随机） | 收 `msg_player_track_changed`，更新 `y/K/р/p` 四个字段 | `t1.smali:1959-1986` |
| 随机档位切换 | 收 `msg_player_shuffle_mode_changed` | `t1.smali:2005-2008` |
| 实体重洗完成 | 收 `msg_player_entity_reshuffled`，列表刷新 | `b0.smali:4186-4192` |
| 封面更新 | 收 `msg_app_aa_refreshed` | `aa/y.smali:191`、`:264` |

**关键结论**：随机模式对播放界面**完全透明**。UI 收到的 `track_changed` payload 与顺序播放时同型，没有“随机专用”的 UI 分支。

### 14.7 本节闭合与边界

| 项 | 结论 | 状态 |
| --- | --- | --- |
| UI 是否参与选曲 | **否**，`o2` 对 `b0` 零引用 | ✅ |
| 预取下一首 | **不存在**，`t1` 收到后仅存字段即返回 | ✅ |
| 选曲唯一入口 | `PlayerService`（`b0.next/prev` → `L()`） | ✅ |
| 封面缓存键 | `a[13 档位]` → `С<long id, P>` | ✅ |
| 封面失效 | 双通道（全量/`clean_aa` 按 id），支持单 id | ✅ |
| 随机对 UI 的可见性 | 无专用分支，与顺序播放同型 | ✅ |

**硬边界**：封面实际解码（`aa/х.К`）内部有大量 native 调用与图片格式分支，其**解码器选择与失败降级策略**未展开；13 个尺寸档位的具体像素值依赖 `DisplayMetrics` 运行期计算（`bitmaps/А.smali:144-149`），静态不可判定。

## 15. 跨层级随机范围（2026-11-27 第四轮）

> 口径：**build-1025**。本节回应四个跨层级范围细节：mCatCursor 边界、SHUFFLE_ALL 来源、Hero Shuffle 传值、全库末尾行为。

### 15.1 mCatCursor 的边界：**只到当前实体自己，不跨父节点展平**（Q1）

核心链路 `b0.getParentCategoryListUriMatch(o0, uri, mode)`（`b0.smali:6550-6629`）：

```smali
p1.c1()              // :6553  → 取"父分类实体"
  .B0()              // :6557  → 取该实体自身基址
  .Х(uri)            // :6565  → 取当前 id
  fragment(id)       // :6579  → 只携带这一个 id
```

**关键**：各实体的 `c1()` 实现全是 `return-object p0`——**返回自己，不是父级**：

| 实体 | `c1()` | 位置 |
| --- | --- | --- |
| `artist_albums`（艺术家→专辑） | `return-object p0` | `rest/library/d4.smali:334-338` |
| `folder_files`（文件夹内歌曲） | `return-object p0` | `rest/library/n0.smali:205-209` |
| 其它（`o3`/`s0` 等） | 同为 `p0` | `o3.smali:74`、`s0.smali:34` |

且 `g1.Q(JJI)`（子级 URI 构造，`g1.smali:1393-1409`）**直接返回 `getFiles().B0()`，完全忽略传入的 id 参数**；其它实体 `Q()` 亦然，只取**自己这一级**的 `B0()`（`a1:160`、`e0:155`、`i4:155`、`u:155`、`С:263`）。

⇒ **`mCatCursor` 的范围 = 当前实体的直接子项，不展开到祖父级**。具体到用户的例子：

| 场景 | mCatCursor 内容 | 是否跨父节点 |
| --- | --- | --- |
| 艺术家 → 该艺术家的专辑列表 | **仅这一位艺术家的专辑** | ❌ 不跨 |
| 流派/年份 → 该组的专辑 | **仅这一组内** | ❌ 不跨 |
| 文件夹 → 当前父目录下的兄弟子文件夹 | **仅同级** | ❌ 不跨 |

> **⚠️ 本节此处推断已在 §19.3 修正。** 实际 `mCatCursor` 是 `artist_albums` 的**扁平组合行结果集**（每对 (artist, album) 一行），艺术家只有 1 张专辑时 `moveToNext()` 会**直接进入下一位艺术家**，不会停在原地。仅当整张结果集到末尾才返回 `-3`。详见 §19.1-19.3。

### 15.2 SHUFFLE_ALL 对来源无例外，但列表定位用原视图模板（Q2）

**SHUFFLE_ALL 一律切到全曲库**（`b0.smali:3035-3079`，`loadFilesCursorAndSetState` 内）：

```smali
if (mode == 1) {                               // SHUFFLE_ALL
    if (entity instanceof m3) {                // 仅队列实体有特判
        if (prefs.В.C /* queue_no_shuffle */) goto skip;
    }
    uri = getFiles().B0()                      // :3042-3054 → 全曲库基址
          .appendQueryParameter("shs","1");   // :3071-3075
}
```

⇒ **歌单 / M3U8 / 文件夹 / 艺术家→专辑 / 最近播放 全部被丢弃**，`getFiles()` 是无条件替换（唯一例外是 `m3` 队列 + `queue_no_shuffle`，与歌单无关）。

**切歌后的列表定位**——`PlayerService.smali:9115-9127`：

```smali
uri = <由当前曲目构造的 URI>;                    // :9111-9113
z   = (v14 ^ prefs.В.V /* no_reshuffle */);     // :9119
E(uri, z, ..., "handleOpenToPlay");             // :9127
```

⇒ **不存在独立的 `goToCurrentList` 映射**。返回列表时页面仍持有**原入口视图的 `f4`（实体 + URI）**，只用新曲目的 `artist_id`/`album_id` 去该模板里定位。这解释了用户观察到的「返回列表页定位到 ↑ CNBLUE 下的专辑 392」——那是**原视图模板 + 新曲 id**，不是另建映射。

### 15.3 Hero Shuffle 按钮的 shf 值与 category_shuffle（Q3）

入口 `list/P.g0(int)`（`P.smali:959-979`）→ `V(int)`（`P.smali:697-720`）：

```smali
public int V(int shf) {
    if (entity instanceof A) {                        // 专辑类列表
        if (prefs.В.Z1 /* category_shuffle */ == 2) { // :708-714
            return 4;                                 // :716 强制 SHUFFLE_SONGS_AND_CATS
        }
    }
    return shf;                                       // :719 原样
}
```

`category_shuffle` 三档（`arrays.xml:519-523` + `strings.xml`）：

| 值 | 文案 | 含义 |
| ---: | --- | --- |
| **4** | `shuffle_songs_and_cats` | 歌曲与分类都随机（**默认**，`В.smali:1663`） |
| **3** | `shuffle_cats` | 只随机分类 |
| **2** | `shuffle_songs` | 只随机歌曲（分类保持顺序） |

⇒ **Hero Shuffle 的 shf 由列表页自身决定，但在「专辑列表」实体上会被 `category_shuffle==2` 覆写成 4**。其余层级（艺术家概览、歌单、文件夹）不经过这段判断，原样使用页面给的默认档。

**播完是否跨出当前页**：由 §15.1 的 `mCatCursor` 边界决定——**不跨**。Hero 播完当前页即到头（`-3`）。

### 15.4 SHUFFLE_ALL 在 mRepeat 各档的全库末尾行为（Q4）

`b0.next(ZZ)`（`b0.smali:6961-7020`）：

```smali
:cond_d
    if (mShuffle == 1) goto :cond_11;     // :6979-6981  ★ SHUFFLE_ALL 被排除在分类推进外
    if (mCatCursor == null) goto :cond_11;
    if (mRepeat in {2,5} || p1 != 0) nextCategory(...);   // :6995-7010
:cond_11
    v4 = -3;                              // :7017-7018  ★ 到头
```

⇒ **`mShuffle == 1`（SHUFFLE_ALL）在 `:6981` 被短路排除**，无论 `mRepeat` 取何值都落到 `v4 = -3`：

| mRepeat | 值 | SHUFFLE_ALL 末尾行为 |
| --- | ---: | --- |
| `REPEAT_NONE` | 0 | **`-3` 停止** |
| `REPEAT_ON` | 1 | 走 `f.B(1)=true` → **分类内重洗**（`:7022-7040`），因全库本身就是一个"分类"，效果=**整库重洗继续** |
| `REPEAT_ADVANCE` | 2 | **`-3` 停止**（不自动重洗循环） |
| `REPEAT_ADVANCE_AND_STOP` | 5 | **`-3` 停止** |

**结论**：`SHUFFLE_ALL + 推进列表(2)` 末尾**不会**自动重洗循环，会停在 `-3`（`end_reached`，`PlayerService.smali:3010-3024` → `0x7f0801b8`）。只有 `mRepeat == 1`（单列表循环）才会触发 `f.B` 的重洗分支。

### 15.5 本节闭合与边界

| 项 | 结论 | 状态 |
| --- | --- | --- |
| Q1 mCatCursor 边界 | 只到当前实体直接子项，`c1()` 返回自身 | ✅ |
| Q1 单专辑艺术家 | 不跨艺术家，`getCount()<=1` 直接 `-3` | ✅ |
| Q2 SHUFFLE_ALL 来源 | 无例外取 `getFiles()`，仅 `m3`+`queue_no_shuffle` 例外 | ✅ |
| Q2 列表定位 | 原视图模板 + 新曲 id，无 `goToCurrentList` | ✅ |
| Q3 Hero shf | 页面决定；专辑列表 + `category_shuffle==2` 时强制 4 | ✅ |
| Q3 跨页 | 不跨，到头 `-3` | ✅ |
| Q4 SHUFFLE_ALL 末尾 | mRepeat∈{0,2,5} → `-3`；仅 mRepeat==1 走全库重洗 | ✅ |

**硬边界**：`pref_category_shuffle_summaries` 的三条文案（`pref_summary_list_shf_*`）未逐一核对语义，`category_shuffle==4`（默认）时 Hero 的原样值取决于各列表页的 `g0(int)` 调用处常量，未穷举全部页面。

## 16. 剩余开放项闭合（2026-11-27 第五轮）

> 口径：**build-1025**。本节闭合 §11.1 最后 4 项：Q3、Q5、Q6、Q7。

### 16.1 Q3 + Q7：`C0732.Q/R.f3810` 的真实身份是 fastprefs 偏好

**JADX 命名到 smali 的映射已确证**：`C0732.Q.f3810` 与 `C0732.R.f3810` 是**两个独立的偏好键**，不是常量：

| JADX 名 | smali 字段 | 偏好键 | 默认 | 定义位置 |
| --- | --- | --- | ---: | --- |
| `C0732.Q.f3810` | `prefs/В.Q` | **`queue_start`** | **2** | `prefs/В.smali:757-765` |
| `C0732.R.f3810` | `prefs/В.R` | **`queue_end`** | **1** | `prefs/В.smali:767-773` |

`queue_start` 三档（`arrays.xml:834-843` + `strings.xml`）：

| 值 | 文案 | 含义 |
| ---: | --- | --- |
| **1** | `pref_immediately` | 立即开始播放队列 |
| **2** | `pref_after_current_song` | **当前曲播完后**（默认） |
| **3** | `pref_after_current_list` | **当前列表播完后** |

这与 `findings-queue.md:322-330` 推断的 1/2/3 语义**完全吻合**，且现在有了字面量来源：

```smali
shouldMoveToQueueAfterSong  (b0.smali:4542-4556)
    v0 = prefs.В.Q   // queue_start
    return (v0 == 2) || (v0 == 1);      // 3 不触发
```

⇒ **Q7 关闭**：1 与 2 在 `AfterSong` 内等价，差异在 `AfterList`（`3` 仅此触发）。两个取值不是冗余，而是「立即/当前曲后/当前列表后」三态的不同落点。

`queue_end` 两档（`strings.xml`）：

| 值 | 文案 | 含义 |
| ---: | --- | --- |
| 0 | `pref_queue_end_stay` | 留在队列 / 循环队列 |
| **1** | `pref_queue_end_exit` | **返回上一个分类**（默认） |

对应 `b0.next()` 的 `:6902-6910`：`if (prefs.В.R == 1) return exitQueueImpl();`

### 16.2 Q5：`-1` 的两条 Toast 是**同时显示**，不是二选一

`PlayerService.L()` 错误码分派（`PlayerService.smali:2979-3007`）：

```smali
:cond_10
    if ((flags & 0x2000) == 0) {           // :2971-2973
        if (p1 == 5 && p2 != 7) {           // :2979-2981  ★ 触发条件
            v2 = getString(0x7f0808af);     // :2987  too_many_failed
            v4 = getString(0x7f0803ac);     // :2993  no_files_in_the_db
            post(msg_bus, v3, {v2, v4});    // :2999-3005  两条一起发
        }
    }
```

| 资源 | 名称 | 文案 |
| --- | --- | --- |
| `0x7f0808af` | `too_many_failed` | Too many failed files |
| `0x7f0803ac` | `no_files_in_the_db` | No files available in selected category |

⇒ **Q5 关闭**：'`too_many_failed` vs `no_files_in_the_db` 二选一'的前提不成立——**两条文案被打包成 `CharSequence[2]` 一次性发出**，由 UI 决定如何呈现。触发条件是 `p1 == 5 && p2 != 7 && (flags & 0x2000) == 0`。

### 16.3 Q6：`exitQueueImpl()` 的返回码

`b0.exitQueueImpl()`（`b0.smali:372-419`）：

| 路径 | 返回 | 位置 |
| --- | ---: | --- |
| `restoreNP(true) > 0` → 发 Toast + `next(true,false)` 后 | **`2`** | `:411-413` |
| `restoreNP(true) <= 0` | **`-6`** | `:416-418` |

⇒ **Q6 关闭**：成功 `2`，无可恢复状态 `-6`。注意 `2` 不是「下一首」的错误码，而是「已退出队列并重新装载 NP」的成功标记。

### 16.4 §11 全项状态

| # | 状态 |
| --- | --- |
| Q1 | ✅ 已关闭 |
| Q2 | ✅ 已关闭（§12.4） |
| **Q3** | ✅ **已关闭**（§16.1） |
| Q4 | ✅ 已关闭 |
| **Q5** | ✅ **已关闭**（§16.2） |
| **Q6** | ✅ **已关闭**（§16.3） |
| **Q7** | ✅ **已关闭**（§16.1） |
| Q8 | ✅ 已关闭（§12.1） |
| Q9 | ✅ 已关闭（§12.6） |
| — 实体 URI 段字符串 | 低优先，与队列行为无关 |

**§11 待验证清单至此全部闭合（9/9）。**

## 17. 播放模式补齐与手动切歌分派（2026-11-27 第六轮）

> 口径：**build-1025**。本节补齐第 6 档播放模式、手动切歌路径、手势与 `o0` 实体清单。

### 17.1 第 6 档：`SINGLE_SONG = 4`（补 §2 的空值 4）

`integers.xml` 里 `SINGLE_SONG = 4`【实证·产物】，此前文档只列到 `REPEAT_ADVANCE_AND_STOP = 5`，漏了 **4**。

`repeat_icons_32dp` 数组六项（`arrays.xml:88-95`）与枚举一一对应：

| 索引 | drawable | 对应 `mRepeat` |
| ---: | --- | ---: |
| 0 | `repeat_none_32dp` | 0 `REPEAT_NONE` |
| 1 | `repeat_32dp` | 1 `REPEAT_ON` |
| 2 | `repeat_advance_32dp` | 2 `REPEAT_ADVANCE` |
| 3 | `repeat_song_32dp` | 3 `REPEAT_SONG` |
| **4** | **`single_song_32dp`** | **4 `SINGLE_SONG`** |
| 5 | `repeat_advance_stop_32dp` | 5 `REPEAT_ADVANCE_AND_STOP` |

文案：`single_song` = "Play Single Song"，`play_single_song_and_pause` = "Play the current song and stop"。

**自动播完时的停止机制**【实证·产物】：`b0` 判定（`:8701-8719`）：

```smali
if (g0.A() == 0 && mRepeat == 4) v9 = 1;   // :8705-8715  单曲结束
```

`PlayerService` 侧（`:2148-2167`）：

```smali
v8 = b0.getRepeatMode();                  // :2148
if (v14 < v15) goto cond_a;               // 非末曲
if (v8 == 0) goto cond_a;                 // REPEAT_NONE 也走
if (v8 == 4) goto cond_a;                 // :2167  ★ SINGLE_SONG
```

命中后置 `PSTrackSession.o |= 0x40000`（`:2191`），该位是**单曲结束标志**；`e0(int)`（`setRepeatMode` 入口，`:6821-6864`）在切换模式时用 `-0x40001` 掩码清除它。

⇒ **`SINGLE_SONG` 的语义**：播完当前曲后**不自动前进**，停在该曲（`0x40000` 标志置位）。手动按下一首仍可切走（见 §17.2）。

### 17.2 手动切歌走独立命令，不经 `b0.next` 的分类推进

**两套命令完全分离**【实证·产物】：

| 操作 | 命令 id | 处理 |
| --- | --- | --- |
| 下一首 `>>` | `cmd_player_play_next_track` = `0x7f0d00cf` | `H:626` → `PlayerService.G(int)` |
| 上一首 `<<` | `cmd_player_play_prev_track` = `0x7f0d00d0` | `H:641` → 同类 |
| 下一分类 `>>>` | `cmd_player_play_next_category` = `0x7f0d00dc` | `H:1071` → `PlayerService.F(int)` |
| 上一分类 `<<<` | `cmd_player_play_prev_category` = `0x7f0d00dd` | `H:1087` → `b0.prevCategory()` |

**`G(int)`（下一首）的实际调用**（`PlayerService.smali:1256-1260`）：

```smali
const/4 v1, 0x0
invoke-virtual {v0, v1, v1}, Lcom/maxmpz/audioplayer/player/b0;->next(ZZ)I;   // next(false, false)
```

**`F(int)`（下一分类）的实际调用**（`:1206-1210`）：

```smali
const/4 v1, 0x1
invoke-virtual {v0, v1}, Lcom/maxmpz/audioplayer/player/b0;->nextCategory(Z)I;  // nextCategory(true)
```

⇒ **这解答了用户观察到的矛盾**：在 `mRepeat == 1` 下手动点 `>>` 时，`next(false,false)` 的 **`p2 = false`** 使 `:7032 if-nez p2` 成立，于是走 `toUriCore` **重洗当前分类**（`b0.smali:7034-7040`）。它**不会**跳到下一分类——因为 `mShuffle != 1` 且 `mRepeat == 1` 时，`:6962 if-eq v0, 1, :cond_12` 已把它导向重洗分支，绕过了 `:6979-7010` 的 `nextCategory`。

**要真正跨分类，必须按 `>>>`（`next_category` 命令）**，它直连 `nextCategory(true)`。

### 17.3 `instanceof o0` = 有父分类能力的实体（13 类）

`o0` 是抽象类（`.super p0`，`o0.smali:1-2`），不是接口。`instanceof o0` 表示**该实体是"列表"（可指向父分类）**。

直接继承 `o0` 的 13 个实体及其 URI 段【实证·产物】：

| 类 | URI 段 | 实体含义 |
| --- | --- | --- |
| `a0` | `bookmarks` | 书签 |
| `b0` | `bookmarks_files_forced` | 书签强制文件 |
| `d3` | `folder_files`/`long` | 长曲目 |
| `d4` | `stream_files` | 流文件 |
| `h3` | `most_played` | 最常播放 |
| `m3` | `queue` | **队列** |
| `n0` | `files` | **所有歌曲（扁平）** |
| `n3` | `queue_files_forced` | 队列强制文件 |
| `o3` | `rated_files` | 评级筛选 |
| `p3` | `raw_files` | 原始文件 |
| `q3` | `recently_added` | 最近添加 |
| `r3` | `recently_played` | 最近播放 |
| `s0` | `files` | 文件基类 |
| `v3` | `search` | 搜索 |

⇒ **"扁平列表"恰恰也在 `o0` 里**（`n0` = 所有歌曲、`s0` = files 基类）。所以 `mRepeat == 2 && entity instanceof o0` 这一判定**不能**用来区分"有父分类"与"扁平"——它是"这个实体是不是列表型"的总闸。是否有父分类要看 `c1()` 与 `mCatCursor` 是否非空（§15.1）。

### 17.4 六档 × 三触发落点矩阵

基于 `next()`（`b0.smali:6785-7077`）与 `G/F` 分派：【实证·产物 + 推断】

| `mRepeat` | 自动播完（列表末尾） | 手动 `>>` | 手动 `<<` |
| --- | --- | --- | --- |
| **0** NONE | 停止 `-3`（`:7017`） | 分类内重洗（`f.B` 真）或 `moveToFirst`（`:7048`） | `-4` 到头（`:7588`） |
| **1** ON | 分类内重洗（`:7034`） | 同上（重洗当前分类） | 不移动，`updateCurrentTrack(1)` 原地重播（`:7554-7572`） |
| **2** ADVANCE | 切下一分类（`:7006`），无则 `-3` | 同 0 | `prevCategory(true)`（`:7581`） |
| **3** SONG | 单曲循环（`g0.A()==0` 时不前进） | 同 0 | 同 1 |
| **4** SINGLE_SONG | **停在该曲**（`0x40000`，`:2167`） | 同 0（可切走） | 同 1 |
| **5** ADVANCE_AND_STOP | 切下一分类，无则 `-3`（`:7006`） | 同 0 | 同 2 |

**`mShuffle == 1`（SHUFFLE_ALL）的例外**：`:6981` 短路，自动播完一律 `-3`（除 `mRepeat == 1` 走全库重洗），不参与分类推进（§15.4）。

### 17.5 手势：静态产物中的可判定部分与边界

【实证·产物】`Navbar.J0(int, boolean, int)`（`Navbar.smali:117-216`）按第三个参数 `p3` 分派：

```smali
p3 == 0   →  cmd_player_play_pos        // :150  进度跳转
p3 == -1  →  cmd_player_play_prev_category  // :183
p3 == 6   →  cmd_player_play_next_category  // :208
```

⇒ **`>>>` / `<<<` 走的是 category 命令，不是 track 命令**，与 §17.2 一致。

**边界（如实标注）**：在 `.rea-analysis/smali` 全库中，`onFling` **0 命中**；`widget/player` 下无独立的手势切歌实现。`SubAAButtonsLayout.onTouchEvent`（`:2900-3146`）只做 `ViewConfiguration.getScaledTouchSlop()` 阈值的**长按/点击**判定（`:3054-3086`），不产生切歌命令。

⇒ **"水平拖封面切歌 / 超界拖动切分类"在 smali 层没有找到对应实现**。可能是：(a) 由 skin/native 层接管；(b) 通过 `PowerList` 的通用拖拽框架间接触发；(c) build-1025 尚未包含该特性。此项为**硬边界**，需运行期抓事件或分析 skin 包才能定论。

## 18. 超界滑动切分类的完整实现（2026-11-27 第七轮）

> 口径：**build-1025**。§17.5 把手势判为硬边界；本轮找到了实际实现——它**不是**封面手势，而是**列表超界滑动**。

### 18.1 结论先行：手势不在封面层，在 `PowerList` 的滚动解算层

全库排查结果【实证·产物】：

| 检索项 | 结果 |
| --- | --- |
| `GestureDetector` / `SimpleOnGestureListener` | **仅 3 个类**，全是 `com.google.android.material.timepicker` |
| `onFling` | 全库 **0 命中** |
| `widget/player` 下的手势切歌实现 | **不存在** |
| `skin` 包内的手势 | 无（skin 只提供 drawable/attrs） |

⇒ **Poweramp 不使用 Android 标准手势框架**，而是自研的 `widget/base` 滚动状态机。切分类的触发点是**列表滚动超界**，不是封面拖动。

### 18.2 完整调用链

```
① 触摸        widget/base/X.Х(MotionEvent)         // X.smali:685   多指状态机，返回状态码
② 解算        widget/base/х (X 子类)               // х.smali:42   调 H() 判超界
③ 超界判定    widget/base/А.H()Z                   // А.smali:451
                 if (abs(velocity) <= р) return false;   // :474-478
                 dir = (v2 < 0) ? +1 : -1;               // :484-491
                 Y0(dir, false)                          // :494
④ 列表侧      ListWidget.Y0(IZ)Z                   // ListWidget.smali:563
                 dir == +1  → post(cmd_player_play_next_category)  // :609-615
                 dir == -1  → post(cmd_player_play_prev_category)  // :633-639
                 dir ==  0  → post(cmd_player_play_pos)            // :586
⑤ 服务端      H:1071/1087 → PlayerService.F(int) / b0.prevCategory()
```

### 18.3 超界判定条件（回答「距离比例 / 速度阈值」）

**是速度阈值，不是距离比例**【实证·产物】`А.smali:466-478`：

```smali
v0 = interface.р()                    // :466  取速度
abs(v0)                               // :470
if (abs(v0) <= this.р) return false;  // :474-478  未超阈值则放弃
```

阈值 `р` 在构造器中硬编码（`А.smali:70-72`）：

```smali
const p2, 0x3f19999a    # 0.6f
iput p2, p0, Lcom/maxmpz/widget/base/А;->р:F
```

另一个字段 `p = 0.2f`（`:74-76`），用于方向/比例判定。

### 18.4 方向决定 `next` 还是 `prev`

`А.smali:484-494`：

```smali
if (v2 < 0) v2 =  1;    // :484-486  正向
else        v2 = -1;    // :490-491  反向
Y0(v2, v1);             // :494
```

`ListWidget.Y0(IZ)Z`（`:563`）据此分派（`:601-641`）：

| `p1` | 动作 | 位置 |
| ---: | --- | --- |
| **0** | `cmd_player_play_pos`（原地定位） | `:586` |
| **+1** | `cmd_player_play_next_category` | `:609` |
| **-1** | `cmd_player_play_prev_category` | `:633` |

且只有 `n0.v == true` 时才发（`:595-597`）——即该列表**支持分类导航**。

### 18.5 与 `mRepeat` / `mShuffle` 的关系

**超界滑动本身不受 `mRepeat` / `mShuffle` 门控**【实证·产物】：`ListWidget.Y0` 只检查 `n0.v`（实体是否可导航），不看播放模式。

模式的影响发生在**下游**——服务端收到 `next_category` 后：

| 模式 | `nextCategory(true)` 的实际结果 | 依据 |
| --- | --- | --- |
| `mShuffle == 1` | 直接 `exitQueueImpl()` 或到头 | `b0.smali:6981` 短路逻辑不在 `nextCategory` 内，但 `nextCategory` 自身检查 `supportsCategoryNavigation()` |
| 其它 | 正常切下一分类 | `b0.smali:7139-7159` |

⇒ 用户观察到的"在分类边界出现阻力/弹回"与"二段阈值"**不是** `mRepeat` 条件分支，而是滚动解算的阈值 + 速度判定（§18.3）。

### 18.6 本节闭合

| 项 | 结论 | 状态 |
| --- | --- | --- |
| 手势框架 | 自研 `widget/base/X`，非 `GestureDetector` | ✅ |
| 触发点 | 列表滚动超界，非封面拖动 | ✅ |
| 判定条件 | `abs(velocity) > 0.6f` | ✅ |
| 方向映射 | `+1`→next_category，`-1`→prev_category | ✅ |
| 与 mRepeat 关系 | 无关；模式影响在下游服务端 | ✅ |
| 封面区域手势 | **仍无实现**（`widget/player` 无手势代码） | ⚠️ 边界 |

## 19. 多级分类游标的真实结构（2026-11-27 第八轮）

> 口径：**build-1025**。本节核实「艺术家 → 专辑 → 歌曲」的游标模型，并**修正 §15.1 的一处推断**。

### 19.1 修正：模型是 **B（组合行单游标）**，不是两级游标

§15.1 曾据 `c1()` 返回 `p0` 推断「`mCatCursor` 只到当前实体直接子项」。这个结论**方向对，但机制描述错**——不存在「先遍历专辑、再切父级艺术家」的两级游标。

**实际结构**【实证·产物】：`albums_by_artist` 是一个**独立实体 `m`**（`m.smali`），SQL 为：

```sql
-- m.smali:554
FROM artist_albums
  INNER JOIN albums  ON albums._id  = artist_albums.album_id
  INNER JOIN artists ON artists._id = artist_albums.artist_id
-- m.smali:560
WHERE artist_albums._id = ?          -- 单行定位
```

`artist_albums` 表本身是 **(artist_id, album_id) 组合键**【实证·产物】`m.smali:407`：

```sql
SELECT artist_albums._id FROM artist_albums
 WHERE artist_albums.album_id=? AND artist_albums.artist_id=? LIMIT 1
```

⇒ **每一对 (artist, album) 是一行独立实体**，游标在这个扁平结果集上移动。**没有**「专辑游标 + 艺术家游标」两层结构。

### 19.2 为什么表现上像「先专辑后艺术家」

因为排序键把同一艺术家的行连续排列。排序偏好【实证·产物】`m.smali:268-276`（`d()`）：

```smali
sget-object v0, Lcom/maxmpz/audioplayer/rest/library/у;->G   // albums_by_artist_sort
```

该偏好决定 `ORDER BY`，同一 `artist_id` 的行因此相邻。⇒ **视觉上的「层级」是排序的副产品，不是游标分层。**

### 19.3 单专辑艺术家会跨到下一位艺术家吗？——**会**

**修正 §15.1 的结论。** 既然游标是扁平组合行，`nextCategory`（`b0.smali:7139-7159`）只需 `mCatCursor.moveToNext()` 就能前进到**结果集的下一行**——也就是**下一位艺术家的第一张专辑**。

```smali
invoke-interface {v1}, Landroid/database/Cursor;->moveToNext()Z   // :7139
if-nez v3, :cond_6                                            // 到头才回绕/终止
```

⇒ `-Prey` 只有 1 张专辑时，播完该专辑后 `moveToNext()` 直接落到**下一位艺术家的专辑**，**不会停在原地**。§15.1 原来推断的「返回 -3 不跨艺术家」**仅在整张结果集都到末尾时成立**，不是因为艺术家只有一张专辑。

### 19.4 各模式下谁随机、谁保序（艺术家 → 专辑 → 歌曲）

随机化作用在**每一层的 `shuffle_order` 列**上，但与导航层的交互不同：

| 模式 | 艺术家内专辑顺序 | 专辑内歌曲顺序 | 播完当前艺术家后 |
| --- | --- | --- | --- |
| **0 NONE** | 顺序（`albums_by_artist_sort`） | 顺序 | `moveToNext` → **进下一位艺术家**（§19.3） |
| **1 ALL** | 无层级（全库 `getFiles()`） | 全库随机 | 无「艺术家」概念 |
| **2 SONGS** | **顺序保序**（`f.B(2)` 只洗歌曲） | 随机（`shs=1`） | 顺序 → 进下一位艺术家 |
| **3 CATS** | **随机**（`shs=1` 加在分类列表） | **顺序**（`f.B(3)=false`） | 随机序 → 下一位 |
| **4 SONGS_AND_CATS** | **随机** | 随机 | 随机序 → 下一位 |

依据：`f.B(mShuffle)` 真值集 = {1,2,4} 决定**歌曲层**是否洗牌（§12.1）；`getParentCategoryListUriMatch` 仅 3/4 档加 `shs=1` 决定**分类层**是否洗牌（§12.3）。

⇒ **回答「SHUFFLE_CATS 是艺术家随机还是 (艺术家,专辑) 各自独立洗牌」**：分类层只有**一个** `shs=1`，作用在 `artist_albums` 扁平结果集上——即**每个 (artist, album) 行各自获得独立随机键**，不是「先随机艺术家、再保序专辑」。

### 19.5 反向回退（§18.5 的超界滑动反向）

`prevCategory(true)`（`b0.smali:4045-4163`）与 `nextCategory` 对称：

```smali
mCatCursor.moveToPrevious()                     // :4085
if (!moveToPrevious) { moveToLast() }            // :4097 到头回绕
loadFilesCursorFromCatCursor(..., mShuffle, 1, 0, 0, 0)   // :4138
if (p1 && ret>0) mFilesCursor.moveToLast()      // :4150
```

⇒ **能退回**上一位艺术家的最后一张专辑：`moveToPrevious` 在扁平结果集上后退一行即为「上一 (artist, album) 组合」，再 `moveToLast()` 定位该专辑最后一首。

且第 5 实参 `p6 = 0`（`:4134`）使 `reshuffleEntity` 被跳过（`:3095`）⇒ **不重洗**，原序列完全可逆。

### 19.6 其它多级视图是否同机制

【实证·产物】所有多级分类实体都是**扁平组合表 + JOIN**，无例外的两级游标：

| 视图 | 实体 | 组合表 | 证据 |
| --- | --- | --- | --- |
| 艺术家 → 专辑 | `m` (`albums_by_artist`) | `artist_albums(artist_id, album_id)` | `m.smali:407/554` |
| 专辑艺术家 → 专辑 | `m` 同族 | 同上（`album_artist_id`） | `m.smali:188` |
| 流派 → 专辑 | `a1` (`x=z0`=genres) | `genre_entries` | `a1.smali:160` |
| 年份 → 专辑 | `i4` (`x=h4`=years) | `albums.album_year` | `i4.smali:155` |
| 作曲家 → 专辑 | `e0` (`x=d0`=composers) | `multi_composers` | `e0.smali:155` |
| 文件夹层级 | `x0` | `folders.sort_path` GLOB | `x0.smali:373/389` |

⇒ **同一套机制**：`B0()` 取本级基址 → `Q(JJI)` 构造子级 URI（只换表）→ `shuffle_order` 列决定顺序。

### 19.7 本节闭合

| 项 | 结论 | 状态 |
| --- | --- | --- |
| ① 游标模型 | **B：组合行单游标**（`artist_albums` 扁平） | ✅ |
| ① 单专辑艺术家 | **会跨到下一艺术家**（修正 §15.1） | ✅ 已修正 |
| ② SHUFFLE_CATS | 分类层单个 `shs=1`，每行独立随机 | ✅ |
| ② SHUFFLE_SONGS | 专辑保序、歌曲随机；播完顺序进下一艺术家 | ✅ |
| ② SHUFFLE_SONGS_AND_CATS | 两层都随机 | ✅ |
| ② SHUFFLE_NONE | 全顺序，播完进下一艺术家 | ✅ |
| ③ 反向回退 | `moveToPrevious` + `moveToLast`，不重洗 | ✅ |
| ④ 其它视图 | 同一套机制（6 个视图） | ✅ |

## 20. 切档重排、列表记忆位置与剩余边界（2026-11-27 第九轮）

> 口径：**build-1025**。本节补齐 `setShuffleMode` 的实际行为与列表位置持久化结构。

### 20.1 播放中切换随机档 = 重建 URI 并重新 `toUri`

`b0.setShuffleMode(int)`（`b0.smali:7977-8143`）**不只是改字段**【实证·产物】：

```smali
if (mCurrentTrack != null) {
    if (mShuffle == 1 && entity instanceof w1 && !isQueueMode()) {
        // :8001-8090  从 1 档切出时，先算出当前曲在新实体里的位置
        uriBuilder = w1.Q(ids...);            // :8082
    }
    if (uriBuilder == null) uriBuilder = g0.В(false);   // :8097
}
if (mode == 1 && ...) { ... }                 // :8100 特殊分支
if (uriBuilder != null) {
    uriBuilder.appendQueryParameter("shf", mode);      // :8104-8110
    toUri(uri, true, -1, false, null);                 // :8126  ★ 重新装载
} else {
    commitShuffle(mode);                               // :8131  仅改字段
}
```

⇒ **有两套路径**：

| 条件 | 行为 |
| --- | --- |
| 当前有曲目（`mCurrentTrack != null`） | 重建 URI + `shf` → **`toUri` 重新装载队列**（会触发重洗） |
| 无曲目 | 仅 `commitShuffle(mode)` 改字段 |

这解释了为什么**播放中切随机档会立刻重排**——它走的是完整的 `toUri` 路径，不是简单赋值。

### 20.2 列表位置记忆：`j2` 四个字段 + DB 持久化

`j2`（`rest/library/j2.smali`）是列表记忆元数据，四个字段【实证·产物】（`toString` 在 `:34-84` 明确命名）：

| 字段 | 类型 | 语义 |
| --- | --- | --- |
| `В` | `long` | `listEntryId` — 上次停在哪一行 |
| `B` | `int` | `listPosHint` — 行号提示 |
| `А` | `boolean` | `keepListPos` — 是否保持列表位置 |
| `A` | `boolean` | `keepTrackPos` — 是否保持曲目内位置 |

**数据来源**【实证·产物】：`playlists` 与 `folders` 表各有 `keep_list_pos` / `keep_track_pos` 两列：

```sql
-- j3.smali:1519 (playlists)
SELECT keep_list_pos, keep_track_pos FROM playlists WHERE _id=?
-- u0.smali:593 (folders)
SELECT keep_list_pos, keep_track_pos FROM folders WHERE _id=?
```

`i0(SQLiteDatabase, Uri)` 是 `e2` 接口方法（`e2.smali:15`），仅 `j3`（播放列表）与 `u0`（文件夹）实现——**只有这两类实体有列表记忆**。

### 20.3 位置定位算法：id 优先，位置兜底

`b0.moveFilesCursorToListMemorizedPosition`（`b0.smali:3848-3895`）→ `n.С`（`androidx/appcompat/widget/n.smali:1754`）：

```smali
if (idsMap != null && colIndex == 0) {
    // :1763-1788  在 idsMap.B[] 里线性查找 id
    if (found) { cursor.moveToPosition(idx); }   // :1808
}
// :1819-1864  否则用当前游标位置与 id 比对校验
```

⇒ **先按 entry id 精确匹配**（不受重洗影响），失败才用 `listPosHint` 做位置提示。这就是「重洗后仍能定位到同一首」的机制。

### 20.4 `getPrevNextCategoryName`：分类切换时的名称提示

`b0.smali:2439` 的 `getPrevNextCategoryName(Cursor, f4, boolean)`，在 `loadFilesCursorAndSetState` 成功后被调用两次（`:3240` 上一分类、`:3246` 下一分类），结果存入 `mPrevCategoryLabel` / `mNextCategoryLabel`（字段见 `:59`、`:65`）。

⇒ 用于播放界面「上一分类 / 下一分类」按钮的**名称预览**。

### 20.5 本轮仍未攻克的三项（硬边界，附原因）

| 项 | 为何不可判定 |
| --- | --- |
| **封面 13 档实际像素值** | `bitmaps/А.smali:144-149` 依赖运行期 `DisplayMetrics`（屏幕密度/尺寸），静态只能确定数组长度 `0xd` |
| **`aa/х.К` 解码器选择** | 内部大量 native 调用与格式分支，`libpowerampcore.so` 内的解码策略未展开 |
| **`queue` 表 DDL** | smali 常量 0 命中，推测由 native 或早期迁移建表；列语义已由全部使用点反推 |

此外，第 18 轮确认的「`widget/player` 无独立封面拖动手势」仍成立——全库 `GestureDetector`/`onFling`/`VelocityTracker` 在 `widget/player` 下零命中。

## 21. 数据库 schema 全量还原（2026-11-27 第十轮）

> 口径：**build-1025**。本节**闭合长期标注为硬边界的 `queue` 表 DDL**——它不在 smali 里，而在预置库 `assets/yayi/folders.db`。

### 21.1 突破点：schema 来自预置数据库文件

全库 smali 中 `CREATE TABLE` 只有 **3 处，且全是临时表**【实证·产物】（`data/А.smali:2835/3942/4494`）。native 库 `libpowerampcore.so` 中 SQL 串 **0 命中**（8547 条可打印串中无 `CREATE TABLE`/`SELECT`/`sqlite`）。

真正的 schema 在【实证·产物】：

```
.rea-analysis/decoded/assets/yayi/folders.db    643,072 bytes    SQLite format 3
```

从中可完整读出所有建表语句。

### 21.2 `queue` 表 DDL（**此前标为硬边界，现已闭合**）

```sql
CREATE TABLE queue (
  _id            INTEGER PRIMARY KEY,
  folder_file_id INTEGER,
  created_at     INTEGER NOT NULL DEFAULT 0,
  sort           INTEGER,
  shuffle_order  INTEGER DEFAULT 0
)
CREATE INDEX queue_sort_index on queue(sort)
```

⇒ 与此前**由使用点反推**的列集合完全一致（§13.4）：`_id` / `folder_file_id` / `created_at` / `sort` / `shuffle_order`。**无额外隐藏列**，`created_at` 默认 0（对应 §13.4 的强制保留标记）。

### 21.3 关键表的完整列定义

**`folder_files`（歌曲）**——54 列，含随机与播放历史相关：

```sql
played_at       INTEGER NOT NULL DEFAULT 0
played_fully_at INTEGER NOT NULL DEFAULT 0
played_times    INTEGER NOT NULL DEFAULT 0
shuffle_order   INTEGER DEFAULT 0
last_pos        INTEGER NOT NULL DEFAULT 0
aa_status       INTEGER,        -- 封面状态位
rating          INTEGER NOT NULL DEFAULT 0
```

⇒ `played_at` / `played_fully_at` / `played_times` **三个独立的播放历史列**，印证 §12.8 的 `MAX(played_at)` 聚合。

**`artist_albums`（组合键，印证 §19）**：

```sql
CREATE TABLE artist_albums (
  _id          INTEGER PRIMARY KEY,
  artist_id    INTEGER,
  album_id     INTEGER,          -- ★ (artist_id, album_id) 组合
  num_files    INTEGER NOT NULL DEFAULT 0,
  played_at    INTEGER NOT NULL DEFAULT 0,
  shuffle_order INTEGER DEFAULT 0,   -- ★ 分类层随机键在这里
  duration, duration_all, dur_meta, dur_all_meta ...
)
```

⇒ **直接印证 §19.1 的 B 模型**：`artist_albums` 是独立表，每行是 (artist, album) 组合，自带 `shuffle_order`。`shuffle_order` 在这一层 ⇒ `SHUFFLE_CATS` 洗的是**组合行**，不是「艺术家集」或「专辑集」。

**`playlists`（含列表记忆列，印证 §20.2）**：

```sql
played_at       INTEGER NOT NULL DEFAULT 0
shuffle_order   INTEGER DEFAULT 0
keep_list_pos   INTEGER NOT NULL DEFAULT 0,   -- ★
keep_track_pos  INTEGER NOT NULL DEFAULT 0,   -- ★
```

**`folders`（同样有记忆列）**：

```sql
sort_path       TEXT,
keep_list_pos   INTEGER NOT NULL DEFAULT 0,
keep_track_pos  INTEGER NOT NULL DEFAULT 0,
hier_num_files, hier_duration ...   -- 层级聚合列
```

### 21.4 带 `shuffle_order` 的表全清单

从 DDL 中精确枚举【实证·产物】——**9 张表**具有独立随机键：

| 表 | `shuffle_order` | 语义 |
| --- | --- | --- |
| `folder_files` | ✅ | 歌曲 |
| `folders` | ✅ | 文件夹 |
| `playlists` | ✅ | 播放列表 |
| `playlist_entries` | ✅ | 歌单条目 |
| `albums` | ✅ | 专辑 |
| `artists` | ✅ | 艺术家 |
| `album_artists` | ✅ | 专辑艺术家 |
| `composers` | ✅ | 作曲家 |
| `genres` | ✅ | 流派 |
| `years` | ✅ | 年份 |
| `artist_albums` | ✅ | **(艺术家, 专辑) 组合** |
| `bookmarks` | ✅ | 书签 |
| `queue` | ✅ | 队列 |
| `milk_presets` | ✅ | MilkDrop 预设 |

共 **14 张表**，与 §12.5 从插入语句反推的清单一致，且多出 `artist_albums`、`bookmarks`、`milk_presets` 三张。

### 21.5 native 库的真实职能（排除 shuffle 与 SQL）

`libpowerampcore.so`（3.43 MB，ELF64 AArch64）字符串画像【实证·产物】：

| 关键词 | 命中 |
| --- | ---: |
| `audio` | 212 |
| `tag` | 169 |
| `decode` | 97 |
| `decoder` | 88 |
| `dsp` | 57 |
| `id3` | 31 |
| `resampler` | 15 |
| `ffmpeg` | 14 |
| **`sqlite`** | **0** |
| **`shuffle`** | **0** |
| **SQL 语句** | **0** |

导出符号（`JNI_OnLoad`/`JNI_OnUnload` 之外）：`pa_alloc_plugin_context`、`internal_set_dspi`、`internal_plugininterface_set_package`、`eglCreateContext`、`AndroidBitmap_lockPixels` 等。

⇒ **native 层是音频解码 + DSP + EGL 封面上传**，**不含任何 shuffle 或数据库逻辑**。这解释了为什么之前从 native 找不到任何随机相关实现——那里本来就没有。

### 21.6 本节闭合与剩余边界

| 原硬边界 | 状态 |
| --- | --- |
| `queue` 表 DDL | ✅ **已闭合**（§21.2） |
| `queue` 表默认值与约束 | ✅ **已闭合**（`created_at DEFAULT 0`、`shuffle_order DEFAULT 0`） |
| shuffle 逻辑是否在 native | ✅ **已排除**（0 命中） |

**仍不可判定的**：

| 项 | 原因 |
| --- | --- |
| 封面 13 档像素值 | `DisplayMetrics` 运行期计算 |
| `aa/х.К` 解码器选择 | native 有解码逻辑，但需反汇编具体函数（strip 后无符号） |
| `raw_files` 完整 DDL | 预置库中该表被分片存储，未完整拼出 |

## 22. 附录：证据索引

### 22.1 队列方法体（本轮新增，Evidence ID 出自 `findings-queue.md:359-369`）

| 方法 | `findings-queue.md` 小节 | Evidence ID |
| --- | --- | --- |
| `isQueueMode` | §1 | `ev_d77ba8c3563c026139cd1be2d40b7837d953db0339024bac51986a5c251003f9` |
| `modesSupportCategoryNavigation` | §2 | `ev_51deccfbbbc83d75235d772904918b4c7b7ca05f188c8ee9e77197617ee0e8d8` |
| `supportsCategoryNavigation` | §3 | `ev_2ca2704d614077e753bee9d449ea2133326061039910395ec3482bf490c254fa` |
| `next` | §4 | `ev_8bff79453f5e6398e74d15254f7e892027c8a7c5eb9024bda34f57eeab929b33` |
| `prev` | §5 | `ev_a36863ee9cd575acb4b221527e19bc779647d36827ecef53d8a2b613541c3575` |
| `nextCategory` | §6 | `ev_f89e759f57279115c59bbcc64853c92a8358086ff29f45cceccf60a99da3358b` |
| `prevCategory` | §7 | `ev_c73da790d9bb677ffe972dc53ba640200826a4226b3749fc77b9d30032508f4f` |
| `shouldMoveToQueueAfterSong` | §8.1 | `ev_5fbded7b8b35abb6447506cb805559378910e67cf48313f1043729d5996186a1` |
| `shouldMoveToQueueAfterList` | §8.2 | `ev_fadb8e8b109de8293c67c1db02d83ca0c850fdcefade173e3cab3cf11dd86db4` |

### 22.2 播放界面与封面（本轮新增）

| 主题 | 位置 |
| --- | --- |
| 播放界面主视图（无 `b0` 引用） | `widget/player/o2.smali`（6218 行） |
| `o2.onBusMsg` 分派入口 | `o2.smali:2278` |
| `t1` 处理 `track_changed` | `widget/player/t1.smali:1959-1986` |
| 自动推进 → `b0.next` | `PlayerService.smali:1772-1784` |
| 上一首 → `b0.prev` | `PlayerService.smali:1973-1991` |
| 封面请求入口 | `bitmaps/А.smali:1297` |
| 封面解码 | `aa/х.smali:2663`（`К`）、`:2546`（`y`） |
| 封面缓存数组（13 档） | `bitmaps/А.smali:138-142` |
| 封面按 id 失效 | `bitmaps/А.smali:1218-1295` |
| 封面失效事件处理 | `aa/y.smali:166-265` |
| 实体重洗通知 | `b0.smali:4186-4192` |

### 22.3 跨层级范围（本轮新增）

| 主题 | 位置 |
| --- | --- |
| `getParentCategoryListUriMatch` | `b0.smali:6550-6629` |
| `artist_albums.c1()` 返回自身 | `rest/library/d4.smali:334-338` |
| `folder_files.c1()` 返回自身 | `rest/library/n0.smali:205-209` |
| `g1.Q(JJI)` 忽略 id 参数 | `rest/library/g1.smali:1393-1409` |
| SHUFFLE_ALL → getFiles() | `b0.smali:3035-3079` |
| `handleOpenToPlay` 定位 | `PlayerService.smali:9111-9127` |
| Hero `V(int)` 覆写 | `list/P.smali:697-720` |
| `category_shuffle` 三档 | `arrays.xml:519-523`、`prefs/В.smali:1661-1669` |
| SHUFFLE_ALL 末尾 `-3` | `b0.smali:6979-7018` |
| `end_reached` Toast | `PlayerService.smali:3010-3024` |

### 22.4 剩余开放项（本轮新增）

| 主题 | 位置 |
| --- | --- |
| `queue_start` 定义（默认 2） | `prefs/В.smali:757-765` |
| `queue_end` 定义（默认 1） | `prefs/В.smali:767-773` |
| `queue_start` 三档 | `arrays.xml:834-843` |
| `shouldMoveToQueueAfterSong` | `b0.smali:4529-4561` |
| `-1` 双 Toast 分支 | `PlayerService.smali:2979-3007` |
| `too_many_failed` | `0x7f0808af` |
| `no_files_in_the_db` | `0x7f0803ac` |
| `exitQueueImpl` 返回 2 / -6 | `b0.smali:411-418` |

### 22.5 播放模式与手动切歌（本轮新增）

| 主题 | 位置 |
| --- | --- |
| `SINGLE_SONG = 4` | `integers.xml` |
| `repeat_icons_32dp` 六项 | `arrays.xml:88-95` |
| `single_song` 文案 | `0x7f080840`、`0x7f08042d` |
| `mRepeat==4` + `g0.A()==0` | `b0.smali:8701-8719` |
| `SINGLE_SONG` 停止判定 | `PlayerService.smali:2148-2167` |
| `0x40000` 标志置位/清除 | `PlayerService.smali:2191`、`:6840-6864` |
| `cmd_player_play_next_track` | `0x7f0d00cf` → `H:626` → `G(int)` |
| `cmd_player_play_next_category` | `0x7f0d00dc` → `H:1071` → `F(int)` |
| `G(int)` = `next(false,false)` | `PlayerService.smali:1256-1260` |
| `F(int)` = `nextCategory(true)` | `PlayerService.smali:1206-1210` |
| `Navbar.J0` 按 p3 分派 | `Navbar.smali:117-216` |
| `o0` 是抽象类（super p0） | `o0.smali:1-2` |
| `o0` 13 个子类 | `a0/b0/d3/d4/h3/m3/n0/n3/o3/p3/q3/r3/s0/v3` |

### 22.6 超界滑动（本轮新增）

| 主题 | 位置 |
| --- | --- |
| 多指手势状态机 | `widget/base/X.smali:685` |
| 超界判定 `H()` | `widget/base/А.smali:451-506` |
| 速度阈值 `р = 0.6f` | `А.smali:70-72` |
| 比例字段 `p = 0.2f` | `А.smali:74-76` |
| 方向映射 | `А.smali:484-494` |
| 触发链 `х.smali:42` | `widget/base/х.smali:20-89` |
| `ListWidget.Y0(IZ)Z` | `ListWidget.smali:563-650` |
| `cmd_player_play_next_category` 下发 | `ListWidget.smali:609-615` |
| `cmd_player_play_prev_category` 下发 | `ListWidget.smali:633-639` |

### 22.7 多级游标（本轮新增）

| 主题 | 位置 |
| --- | --- |
| `artist_albums` 组合键查询 | `m.smali:407` |
| `albums_by_artist` 扁平 JOIN | `m.smali:554-562` |
| 专辑曲目双键定位 | `m.smali:321` |
| 排序偏好 `albums_by_artist_sort` | `m.smali:268-276`（`у.G`） |
| `nextCategory` 扁平前进 | `b0.smali:7139-7159` |
| `prevCategory` 反向 + `moveToLast` | `b0.smali:4085-4150` |
| `p6=0` 跳过重洗 | `b0.smali:4134`、`:3095` |
| 流派/年份/作曲家的 `x` 父级字段 | `a1→z0`、`i4→h4`、`e0→d0` |

### 22.8 切档与列表记忆（本轮新增）

| 主题 | 位置 |
| --- | --- |
| `setShuffleMode` 重建 URI | `b0.smali:7977-8143`（关键 `:8104-8131`） |
| `commitShuffle` 仅改字段 | `b0.smali:364-370` |
| `j2` 四字段 | `rest/library/j2.smali:6-12`、`:34-84` |
| `playlists` 记忆列 | `j3.smali:1519` |
| `folders` 记忆列 | `u0.smali:593` |
| `i0` 接口 | `e2.smali:15` |
| 位置定位 `n.С` | `androidx/appcompat/widget/n.smali:1754-1864` |
| `getPrevNextCategoryName` | `b0.smali:2439`、调用点 `:3240/3246` |

### 22.9 数据库 schema（本轮新增）

| 主题 | 位置 |
| --- | --- |
| 预置库文件 | `.rea-analysis/decoded/assets/yayi/folders.db`（643,072 B） |
| `queue` DDL | 预置库内，见 §21.2 |
| `folder_files` 54 列 | 预置库内 |
| `artist_albums` 组合键 DDL | 预置库内 |
| `playlists` 记忆列 | 预置库内 |
| smali 中的 3 处 `CREATE`（全临时表） | `data/А.smali:2835/3942/4494` |
| native 无 SQL/无 shuffle | 字符串扫描 8547 条，0 命中 |

### 22.10 其它证据

| 主题 | 位置 |
| --- | --- |
| 队列本体是游标 | `findings-core.md:68`、`REPORT-playlist-loading.md:28-29` |
| `b0` 字段全表 | `findings-core.md:61-76` |
| `b0` 导航 API 清单 | `findings-core.md:82-85` |
| `toUriCore` 签名与 11 步算法 | `findings-core.md:89-122` |
| 随机 = `getFiles()` + `shs=1` | `findings-core.md:161-165` |
| 递归保护 3 层 | `findings-core.md:157-159` |
| Provider 基址 URI | `findings-core.md:171-181` |
| 实体分类表 | `findings-core.md:191-207` |
| `queue` 表 DDL | `findings-db.md:147-148` |
| `m3.X0` 队表查询 | `findings-db.md:817-831` |
| `k3.X0` 播放列表查询 | `findings-db.md:235-248` |
| `m3` vs `k3` 差异表 | `findings-db.md:833-843` |
| 洗牌列（`shuffle_order`） | `findings-db.md:111`、`:308`、`:356-358` |
| 分页引擎 `h1.C` | `findings-db.md:707-790` |
| `C0742` 常量未枚举声明 | `findings-db.md:469` |
| `C0732.a1.f3789`（M3U UTF-8） | `findings-format.md:724` |
| 错误码 → Toast 映射 | `findings-core.md:50-53` |
| `f.B(int)` 未闭环声明 | `findings-queue.md:351` |
| `C0732` 取值未解声明 | `findings-queue.md:352` |
| SpMusic `resolveNextTrackIndex` | `src/features/player/model/playbackModes.ts:73-79` |
| SpMusic `resolveShuffleAllIndex`（无 direction） | `src/features/player/model/playbackModes.ts:38-40` |
| SpMusic 分类来源 | `src/features/player/model/playbackModes.ts:21-27` |
| SpMusic `pageShuffleSession` | `src/features/player/model/pageShuffleSession.ts:1-30` |
| SpMusic 洗牌会话门控 | `src/features/player/hooks/useAudioPlayer.ts:611-623` |
| SpMusic 换曲主路径 | `src/features/player/hooks/useAudioPlayer.ts:3125-3151` |
| SpMusic 队列 origin 契约 | `src/features/player/model/playbackQueue.ts:5-42` |
| SpMusic 队列构造 | `src/features/player/hooks/useAudioPlayer.ts:3905-3956` |
