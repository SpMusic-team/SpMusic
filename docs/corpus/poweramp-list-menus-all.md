---
doc_id: "ARCH-POWERAMP-LIST-MENUS-ALL"
title: "全部列表菜单：5 种布局 · 16 个菜单项的实现对照"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "docs/corpus/poweramp-playlist-menu.md"
  - "docs/corpus/poweramp-playlist-menu-deep.md"
---

# 全部列表菜单：5 种布局 · 16 个菜单项的实现对照

> 取证口径：build-1025-uni (versionCode 1025009)；原修订号 1，原未闭合项 0。

## 0. 一句话结论

所有列表页共用**同一套菜单框架**，差异只在「页面声明哪个布局」。
菜单内容由 **1 个基线布局 + 3 个特化布局** 组合而成。

| 布局 | 项数 | 用在哪些页 |
| --- | ---: | --- |
| **`merge_selection_menu_list_base_items`** | **5** | 所有菜单的基线（include） |
| `merge_selection_menu_list_items_w_aa` | 6 | `list/у`（专辑） |
| `merge_selection_menu_list_tracks_items` | 7 | `list/t0`/`v0`/`С`（歌曲类 3 页） |
| `merge_selection_menu_playlist_items` | 7 | `list/o0`（播放列表） |
| `merge_selection_menu_queue_items` | 7 | `list/q0`（队列） |

---

## 1. 各页类声明的菜单布局（`t()` 钩子）

| 页类 | 布局 id | 布局名 |
| --- | --- | --- |
| **`list/у`** | `0x7f0400b9` | `merge_selection_menu_list_items_w_aa` |
| **`list/t0`** | `0x7f040093` | `merge_selection_menu_list_tracks_items` |
| **`list/v0`** | `0x7f040093` | 同上 |
| **`list/С`** | `0x7f040093` | 同上 |
| **`list/o0`** | `0x7f040094` | `merge_selection_menu_playlist_items` |
| **`list/q0`** | `0x7f040096` | `merge_selection_menu_queue_items` |
| `list/j` | — | 无（空占位页） |
| `list/q` | — | 无（歌词页） |

> **6 个页类 → 4 种特化布局**。歌曲类的 3 个页（`t0`/`v0`/`С`）**共用同一布局**。

---

## 2. ★ 基线 5 项（`merge_selection_menu_list_base_items.xml`，13 行）

### 2.1 三个「可长按切换模式」按钮

这三项不是普通按钮，而是 **`BusSelectablePopupButtonLayout`**（1782 行，88 字段）：

| 项 | id | 点击消息 | 长按切换 |
| --- | --- | --- | --- |
| **添加到播放列表** | `add_to_pl` | `cmd_list_add_to_pl_dialog` | `state_playlist_insert_pos` |
| **加入队列** | `enqueue` | `cmd_list_add_to_q` | `state_queue_insert_pos` |
| **下一首播放** | `queue_as_next` | `cmd_list_add_as_next_to_q` | `state_play_next_insert_pos` |

### 2.2 三个按钮的完整属性（以 `add_to_pl` 为例）

```xml
<BusSelectablePopupButtonLayout
    android:id="@id/add_to_pl"
    w:stateId="@id/state_playlist_insert_pos"       <-- 当前插入位置状态
    w:stateBusId="@id/list"
    w:buttonsMsgId="@id/cmd_set_playlist_insert_pos" <-- 切换时发这个
    w:buttonsArg1="@array/playlist_insert_args1"     <-- 三个位置的值
    w:buttonsLabels="@array/add_to_pl_modes"         <-- 三个位置的文案
    w:buttonsLabels2="@array/playlist_insert_modes"  <-- 第二套文案
    w:buttonsDrawables="@array/add_to_pl_modes_icons_24dp"
    w:enableForStateId="@id/state_list_something_selected"  <-- 启用条件
    w:disableForStateBusId="@id/list"
    w:disableForStateMsgId="@id/state_list_selection_count"
    w:clickBusId="@id/list"
    w:clickMsgId="@id/cmd_list_add_to_pl_dialog"      <-- 点击时发这个
    w:clickOnClick="true" />
```

> **一个控件承载两件事**：单击执行操作，长按弹出「插入位置」三选一。
> 三个位置（开头/末尾/洗牌）由 `@array/add_to_pl_modes` 提供。

### 2.3 两个普通按钮

| 项 | 文案 | 点击消息 | 启用条件 |
| --- | --- | --- | --- |
| **删除** | `Delete` | `cmd_list_delete_dialog` | `state_list_can_delete` |
| **分享** | `Share` | `cmd_list_send_dialog` | `state_list_something_selected` |

> **删除的启用条件更严**（`can_delete` 而非 `something_selected`）——
> 某些列表即使选中了也不允许删。

---

## 3. 四个特化布局

### 3.1 `list_items_w_aa`（6 项，专辑页）

```xml
<include android:layout="@layout/merge_selection_menu_list_base_items" />   <!-- 5 项 -->
<BusStateEnabledActionButton android:text="@string/art_image"
    w:msgId="@id/cmd_list_album_art" />                                    <!-- +1 -->
```

> **= 基线 5 项 + 「Image」1 项**。
> 注意用的是 `art_image`（不是 `album_art`），文案不同。

### 3.2 `list_tracks_items`（7 项，歌曲类 3 页）

```xml
<include @layout/merge_selection_menu_list_base_items />                  <!-- 5 项 -->
<BusStateEnabledActionButton android:text="@string/info"
    w:msgId="@id/cmd_list_info_dialog" />                                  <!-- Info/Tags -->
<BusStateEnabledActionButton android:text="@string/album_art"
    w:msgId="@id/cmd_list_album_art" />                                   <!-- Album Art -->
```

> **= 基线 5 项 + 「Info/Tags」+「Album Art」**。

### 3.3 `playlist_items`（7 项，播放列表页）

```xml
<include @layout/merge_selection_menu_list_items_w_aa />                   <!-- 6 项 -->
<BusStateEnabledActionButton android:text="@string/rename"
    android:drawable="?rename_24dp" w:msgId="..." />                     <!-- +重命名 -->
```

> **= `list_items_w_aa`（6 项）+ 重命名**。
> 注意它是 include `list_items_w_aa` 而非直接 include `base_items`。

### 3.4 `queue_items`（7 项，队列页）

```xml
<include @layout/merge_selection_menu_list_base_items />                  <!-- 5 项 -->
<BusStateEnabledActionButton android:text="@string/info"
    w:msgId="@id/cmd_list_info_dialog" />                                  <!-- Info/Tags -->
<BusStateEnabledActionButton android:text="@string/clear_q_short"
    w:msgId="@id/cmd_list_clear_q" />                                     <!-- Clear Queue -->
```

> **= 基线 5 项 + 「Info/Tags」+「Clear Queue」**。

---

## 4. 继承树（重要）

```text
merge_selection_menu_list_base_items.xml        5 项（3 长按 + 删除 + 分享）
   ├─ include 被 list_items_w_aa        6 项（+Image）
   │     └─ include 被 playlist_items   7 项（+Rename）
   ├─ include 被 list_tracks_items      7 项（+Info/Tags + Album Art）
   └─ include 被 queue_items            7 项（+Info/Tags + Clear Queue）
```

> **`playlist_items` 是最深的一层**（3 层 include）。
> 改 `base_items` 会影响**全部 5 种菜单**。

---

## 5. ★ 16 个菜单项与 `n0.onBusMsg` 的对照

| # | 项 | 消息 id | 所在菜单 | `n0` 处理行 |
| ---: | --- | --- | --- | ---: |
| 1 | 添加到播放列表 | `cmd_list_add_to_pl_dialog` `0x7f0d0075` | 全部 | **6184** |
| 2 | 加入队列 | `cmd_list_add_to_q` `0x7f0d0175` | 全部 | **6295** |
| 3 | 下一首播放 | `cmd_list_add_as_next_to_q` `0x7f0d0422` | 全部 | **6304** |
| 4 | 删除 | `cmd_list_delete_dialog` `0x7f0d0068` | 全部 | **5104** |
| 5 | 分享 | `cmd_list_send_dialog` `0x7f0d006a` | 全部 | **5113** |
| 6 | Image | `cmd_list_album_art` `0x7f0d030d` | 专辑 / 歌曲 | **5331** |
| 7 | Info/Tags | `cmd_list_info_dialog` `0x7f0d0177` | 歌曲 / 队列 | **5252** |
| 8 | Album Art | `cmd_list_album_art` `0x7f0d030d` | 歌曲 | **5331** |
| 9 | Rename | `cmd_list_rename_dialog` `0x7f0d006c` | 播放列表 | **5490** |
| 10 | Clear Queue | `cmd_list_clear_q` `0x7f0d0077` | 队列 | **5881** |
| 11 | 重新扫描/解析播放列表 | `cmd_list_rescan` `0x7f0d03f1` | 播放列表 | **7145** |
| 12 | 专辑封面 | `cmd_list_album_art` `0x7f0d030d` | 播放列表 | **5331** |
| 13 | 删除重复项 | `cmd_list_delete_dups_dialog` `0x7f0d0071` | 播放列表 | **5709** |
| 14 | 重新排序 | `cmd_list_resort_dialog` `0x7f0d0073` | 播放列表 | **5825** |
| 15 | 添加地址 | `cmd_list_add_url` `0x7f0d03cd` | 播放列表 | **7008** |
| 16 | 加入桌面 | `cmd_list_add_to_launcher` `0x7f0d050a` | 播放列表 | **5921** |

> **注意 #6/#8/#12 三项都发同一个 `cmd_list_album_art`**——只是文案不同
> （`art_image` / `album_art` / `album_art`）。**处理逻辑完全共用**。

---

## 6. 处理端质量分级

### 6.1 实质实现（有完整业务逻辑）

| 项 | 处理入口 | 实现规模 |
| --- | --- | --- |
| **删除** | `n0.у(Z)`（`:8822-9037`） | **215 行** |
| **加入队列 / 下一首** | `n0.x(Z)`（`:7567-7667`） | **100 行** |
| **清空队列** | 选择计数门禁 + `cmd_data_clear_q` | 见 §6.2 |
| 其余（弹窗类） | 直接构建 `PseudoAlertDialog` | 数十行 |

### 6.2 「清空队列 / 清空列表 / 显示全部」的特殊门禁

这三项不看 `instance-of`，而看**选中数量**：

```smali
// n0.smali:5892-5896（清空队列）
int n = this.A.PowerList.A;        // :5892  ★ 选中项数
if (n == 1) { ... }                // :5896  只有选中 1 项才执行

// n0.smali:6101-6107（清空列表）
if (n != 1) goto skip;             // :6103
if (!(entity instanceof library/x1)) goto skip;  // :6105  实体也要对
```

> **必须恰好选中 1 项**——这是「单项操作」的语义约束。

### 6.3 ~~未接通（2 项）~~ → 实为接通

| 项 | 消息 | 接收方 |
| --- | --- | --- |
| 删除重复项 | `cmd_data_delete_dups` | ✅ **`android/support/v4/media/session/К.smali:3403`** |
| 重新排序 | `cmd_data_resort` | ✅ **`К.smali:3505` → `w2.T()` :3547** |

> 接收方是 **`n0.M`**（`n0.smali:35`），一个伪装成 `android.support.v4` 包的 Handler。
> 详见 `poweramp-playlist-menu-deep.md` §1.8。

> **全部 16 个菜单项都有完整实现。**

---

## 7. 与 SPMusic 的对照

### 7.1 Poweramp 的做法

| 维度 | 做法 |
| --- | --- |
| 菜单内容 | **XML 声明**，`msgId` 属性驱动 |
| 代码量 | 16 项 ≈ **0 行点击回调** |
| 继承 | 3 层 include，基线下沉 |
| 启用条件 | **StateBus 状态表达式**（`enableForStateId` / `disableForStateMsgId`） |
| 长按切换 | **`BusSelectablePopupButtonLayout`** 一个控件承载「操作 + 位置选择」 |

### 7.2 可借鉴

| # | 做法 |
| --- | --- |
| A1 | **菜单项用声明式 `msgId`**，不写回调 |
| A2 | **基线 + 特化**的 include 结构（改一处影响全部，需谨慎） |
| A3 | **启用条件用状态表达式**而非命令式 `setEnabled` |
| A4 | **长按切换插入位置**（一个按钮两种粒度操作） |
| A5 | **按选中数量门禁**（恰好 1 项才能做单项操作） |

### 7.3 不建议照抄

| # | 问题 |
| --- | --- |
| N1 | 3 层 include 嵌套，一处改动波及 5 种菜单 |
| N2 | 同一消息 `cmd_list_album_art` 被 3 个不同文案的按钮复用，语义模糊 |
| N3 | ~~未接通的菜单项~~（此项已排除：全部接通） |

---

## 8. 未解（1 项）

| # | 问题 |
| --- | --- |
| ~~Q1~~ | ✅ **已闭合**（`poweramp-bus-selectable-btn.md`）：单击走父类按 `clickMsgId` 发主操作；长按取当前子项位置值发 `buttonsMsgId`（`:1715`）；状态机 `V1(I)`（`:1266-1375`）用 `argMap` 把位置值映射到子项索引，只激活一个。 |

---

## 9. 证据索引

> 布局/资源路径相对 `.rea-analysis/decoded/res/`；smali 路径相对 `.rea-analysis/smali/smali/com/maxmpz/`。

| 主题 | 位置 |
| --- | --- |
| 基线 5 项 | `.rea-analysis/decoded/res/layout-sw2dp/merge_selection_menu_list_base_items.xml`（13 行） |
| 专辑 6 项 | `.../merge_selection_menu_list_items_w_aa.xml`（7 行） |
| 歌曲 7 项 | `.../merge_selection_menu_list_tracks_items.xml`（8 行） |
| 播放列表 7 项 | `.../merge_selection_menu_playlist_items.xml`（7 行） |
| 队列 7 项 | `.../merge_selection_menu_queue_items.xml`（8 行） |
| 各页 `t()` | `audioplayer/list/{у,t0,v0,С,o0,q0}.smali`（`:207-213` 区间形态） |
| 可长按按钮类 | `widget/base/BusSelectablePopupButtonLayout.smali`（1782 行） |
| 点击消息分派 | `audioplayer/list/n0.smali:5104/5113/5252/5331/5490/5709/5825/5881/5921/6086/6134/6184/6295/6304/7008/7145` |
| 删除实现 | `audioplayer/list/n0.smali:8822-9037`（`у(Z)`，215 行） |
| 入队实现 | `audioplayer/list/n0.smali:7567-7667`（`x(Z)`，100 行） |

> 口径：**build-1025**。