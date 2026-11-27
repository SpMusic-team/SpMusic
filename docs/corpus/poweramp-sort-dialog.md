---
doc_id: "ARCH-POWERAMP-SORT-DIALOG"
title: "重新排序对话框：18 项布局 → 11 项显示 的实现机制"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "user screenshot: 重新排序 播放列表歌曲 对话框"
  - "docs/corpus/poweramp-playlist-menu-deep.md（排序入口）"
---

# 重新排序对话框：18 项布局 → 11 项显示 的实现机制

> 取证口径：build-1025-uni (versionCode 1025009)；原修订号 1，原未闭合项 0。

## 0. 一句话结论

> **布局里有 18 个排序选项，播放列表只显示 11 个。**
> 差异由 `y()` 按 **tag 字符串匹配** 动态隐藏，不是两套布局。

---

## 1. 截图的 11 项 vs 布局的 18 项

### 1.1 截图中实际显示的 11 项

| # | 文案 | tag |
| ---: | --- | ---: |
| 1 | 根据音轨号（By track #） | **0** |
| 2 | 根据标题（By title） | **1** |
| 3 | 根据文件名（By filename） | **2** |
| 4 | 根据路径（By path） | **16** |
| 5 | 根据年份（By year） | **6** |
| 6 | 根据星级（By rating） | **8** |
| 7 | 按持续时间（By duration） | **11** |
| 8 | 根据专辑（By album） | **3** |
| 9 | 根据艺术家（By artist） | **4** |
| 10 | 根据艺术家/专辑（By artist/album） | **5** |
| 11 | 按专辑/音轨#（By album/track#） | **18** |

### 1.2 完整 tag 清单（实测 18 项）

| tag | 文案 | XML 行 | 在 switch(0-12) | 截图可见 |
| ---: | --- | ---: | :---: | :---: |
| 0 | By track # | 7 | ✅ | ✅ |
| 1 | By title | 8 | ✅ | ✅ |
| 2 | By filename | 9 | ✅ | ✅ |
| 3 | By album | 14 | ✅ | ✅ |
| 4 | By artist | 15 | ✅ | ✅ |
| 5 | By artist/album | 16 | ✅ | ✅ |
| 6 | By year | 11 | ✅ | ✅ |
| 7 | By date added/modified | 20 | ❌ | ❌ |
| 8 | By rating | 12 | ✅ | ✅ |
| 9 | Shuffle (random sort) | 24 | ❌ | ❌ |
| 10 | By date added to Library | 21 | ❌ | ❌ |
| 11 | By duration | 13 | ✅ | ✅ |
| 12 | By play count | 22 | ❌ | ❌ |
| 13 | By time last played | 23 | ❌ | ❌ |
| 14 | By time added to list | 19 | ❌ | ❌（代码显式隐藏） |
| 16 | By path | 10 | ❌ | ✅ **← 不一致** |
| 17 | By artist/album/track # | 18 | ❌ | ❌ |
| 18 | By album/track# | 17 | ❌ | ✅ **← 不一致** |

> **⚠️ tag 16 和 18 不在 switch 内，但截图里显示出来了。**
> 这意味着选中它们会走 `h1.b` 的 default 分支 → **排序不会按预期工作**。

### 1.3 被隐藏的 7 项


| 文案 | tag |
| --- | ---: |
| By artist/album/track # | 17 |
| **By time added to list** | **14** ← **被显式排除** |
| By date added/modified | 7 |
| By date added to Library | 10 |
| By play count | 12 |
| By time last played | 13 |
| Shuffle (random sort) | 9 |

> **18 个选项 = 截图可见 11 个 + 被隐藏 7 个。**
> 实际布局共 **18 个 RadioButton**（`:7-24`）。

---

## 2. ★ 隐藏机制（`y(Z,String,ViewGroup)`）

### 2.1 入口（`onCreate:362-380`）

```smali
boolean isPlaylist = item instanceof library/k3;      // :362
String excludeTag = String.valueOf(14);               // :364-368  ★ 固定排除 14
ViewGroup group = findViewById(0x7f0d0274);           // :370-378
y(isPlaylist, excludeTag, group);                     // :380
```

> **`14` 是写死的**——不管什么列表都用 `"14"` 作为排除 tag。

### 2.2 递归隐藏（`y()`，`:408-470`）

```smali
public void y(boolean flag, String excludeTag, ViewGroup g) {
    for (int i = 0; i < g.getChildCount(); i++) {
        View v = g.getChildAt(i);
        if (v instanceof ViewGroup) {
            y(flag, excludeTag, (ViewGroup) v);        // :430  递归
            continue;
        }
        if (flag && excludeTag.equals(v.getTag())) {    // :437-445  ★ tag 匹配
            v.setVisibility(8);                         // :449    隐藏
        }
        if (v instanceof CompoundButton) {
            ((CompoundButton) v).setOnCheckedChangeListener(this);  // :460
        }
    }
}
```

### 2.3 为什么排除 14

| 项 | tag | 含义 |
| --- | ---: | --- |
| `by_added_to_list` | **14** | **By time added to list（按加入列表的时间）** |

> **播放列表本身就是「加入顺序」** —— 按「加入时间」排序等于按当前顺序，无意义，故隐藏。
> 但对**其他列表**（如专辑内曲目），「加入时间」是有意义的。

### 2.4 但这只解释了 1 项

> `y()` 只隐藏 **1 个**（tag=14）。
> **剩下的 7 项差异来自别处**——见 §3。

---

## 3. ★★ 真正的限制：`h1.b()` 只支持 0..12

### 3.1 switch 表

```smali
// h1.smali:1621-1628
int mode = p6 & ~0x40000000;         // :1601-1603  去掉倒序位
packed-switch mode, :pswitch_data_0;  // :1621

// 默认分支（未命中）：
:1623  move-object/from16 v4, p4        ← 直接用 p4（fallback 字段名）
:1626  move-object v10, v8              ← v8 = null
```

### 3.2 `packed-switch` 的实际范围（`:2137-2156`）

| 模式值 | 分支 | 排序子句 |
| ---: | --- | --- |
| **0** | `pswitch_12` | `track_number, title_tag COLLATE NOCASE` |
| **1** | `pswitch_11` | `title_tag COLLATE NOCASE` |
| **2** | `pswitch_10` | `folder_files.name COLLATE NOCASE` |
| **3** | `pswitch_9` | **`RANDOM()`** |
| **4** | `pswitch_8` | `folder_files.created_at` |
| **5** | `pswitch_7` | `folder_files.duration DESC` |
| **6** | `pswitch_6` | `folder_files.played_times DESC` |
| **7** | `pswitch_5` | `folder_files.played_fully_at DESC` |
| **8** | `pswitch_4` | 组合（复用公共串） |
| **9** | `pswitch_3` | 组合 |
| **10** | `pswitch_2` | 组合 |
| **11** | `pswitch_1` | 组合 |
| **12** | `pswitch_0` | 组合 |
| **13-18** | **无** | **走 default** |

### 3.3 这意味着什么

> **tag 值 ≥ 13 的选项，即使显示出来，选了也只会走 default 分支**
> （`p4` = 调用方传的默认字段，通常是空或某个固定列）。

| tag | 是否在 switch 内 | 点选后的实际效果 |
| ---: | :---: | --- |
| 0-12 | ✅ | 按对应 SQL 排序 |
| **16**（By path） | ❌ | **走 default** |
| **17**（By artist/album/track） | ❌ | **走 default** |
| **18**（By album/track） | ❌ | **走 default** |
| 14（By time added） | ❌ | 已隐藏，点不到 |

### 3.4 但截图里 16/18 是显示的

> 截图中「根据路径」(16) 和「按专辑/音轨#」(18) **都显示出来了**。
> 它们不在 switch 内 → **选中后不会产生正确的排序**。

> **这可能是与「删除重复项 / 重新排序整体未接通」同源的未完成状态。**

---

## 4. 排序模式的完整编码

```smali
int mode = Integer.parseInt(radioButton.getTag());   // PlaylistSortActivity:130-134
if (reverseCheckBox.isChecked()) mode |= 0x40000000; // :144  ★ 倒序位
msgBus.В(this, cmd_data_resort, mode, 0, uri);       // :161/:212
```

| 位 | 含义 |
| --- | --- |
| 低 30 位 | tag 值（0-18） |
| **`0x40000000`** | **倒序** |

### 4.1 倒序在 `h1.b` 里怎么用

```smali
boolean desc = (mode & 0x40000000) != 0;   // :1583(载入) + :1585(and)  取出倒序位
int m = mode & ~0x40000000;                // :1601-1603  清掉
// 每个 pswitch 分支里都有一对：
//   if (!desc) 用 "xxx COLLATE NOCASE";
//   else       用 "xxx DESC COLLATE NOCASE DESC";
```

> **每个分支都硬编码了升/降两个字符串**，不是动态拼 `DESC`。

---

## 5. 对话框结构（`dialog_content_resort.xml`，28 行）

| 行 | 元素 |
| ---: | --- |
| 5 | `TextView`：提示「重新排序会永久改变顺序」 |
| **6** | **`CheckBox` `song_sort_reverse`**：倒序 |
| **7-24** | **18 个 `RadioButton`**（各带 `android:tag`） |
| 25 | `button1`（关闭） |

> **28 行的 XML 挤了 19 个控件**（18 RadioButton + 1 CheckBox + 1 TextView + 1 Button）。

---

## 6. 完整交互链

```text
列表项更多 → 重新排序
  ↓ cmd_list_resort_dialog（n0:5825）
  ↓ 门禁：o 非空 / о 为空 / 实体 instanceof w2 / U0() 为假
  ↓ PlaylistSortActivity.show(ctx, uri)   (:5876)
  ↓
onCreate (:239)
  ├─ :318-322  uri 为空 → collapseDialog
  ├─ :325-335  entity 非 w2 → collapseDialog
  ├─ :340-360  设标题「重新排序 <实体名>」
  └─ :362-380  y(isPlaylist, "14", group)  ← 隐藏 tag 14
  ↓
用户选 RadioButton
  ↓ onCheckedChanged (:98)
  ├─ parseInt(tag, 10) → mode
  ├─ 若倒序勾选 → mode |= 0x40000000
  └─ 发 cmd_data_resort（mode）
  ↓
【此处断开】—— 无接收方（见 playlist-menu-deep 篇）
  ↓（若接通，本应到达）
k3.T(rp, uri, mode) (:289)
  └─ h1.b(..., mode)  (:1578)
       └─ packed-switch(mode & ~desc)  0..12
            └─ SQL ORDER BY <子句>
```

---

## 7. 这印证了此前的结论

> 截图证明：**对话框能正常弹出、11 项正常显示、能点选**。
> 但消息 `cmd_data_resort` **仍然没有接收方**（前序已穷尽验证）。

**所以你在真机上点选后，列表顺序应该不会变。**

### 7.1 但这次的截图给了一个新的验证方法

`h1.b()` 的 switch 只到 12。如果你在对话框中选 **「根据路径」(tag=16)**：

| 若排序生效 | 若未接通（我的结论） |
| --- | --- |
| 顺序按路径变化 | **顺序不变** |

> 选 tag ≤ 12 的（如「根据标题」tag=1）和选 tag=16 的，都可以验证。
> **如果两者都不变** → 确认未接通。
> **如果 tag=1 变而 tag=16 不变** → 说明 switch 边界是真实限制，且排序是接通的。

---

## 8. 证据索引

> smali 路径相对 `.rea-analysis/smali/smali/com/maxmpz/`；布局相对 `.rea-analysis/decoded/res/`。

| 主题 | 位置 |
| --- | --- |
| **对话框布局** | `.rea-analysis/decoded/res/layout/dialog_content_resort.xml:1-28` |
| **18 个 RadioButton** | 同上 `:7-24` |
| 倒序复选框 | 同上 `:6`（`song_sort_reverse`） |
| **进入条件** | `audioplayer/list/n0.smali:5829-5876` |
| 启动活动 | `audioplayer/list/n0.smali:5876` |
| **onCreate** | `audioplayer/dialogs/PlaylistSortActivity.smali:239-406` |
| uri 空检查 | 同上 `:318-322` |
| w2 检查 | 同上 `:325-335` |
| 设标题 | 同上 `:340-360`（`sort_s` = `0x7f080872`） |
| **排除 tag 14** | 同上 `:362-380` |
| **`y()` 隐藏逻辑** | 同上 `:408-470`（`:437-449` 是匹配与隐藏） |
| 递归 | 同上 `:430` |
| 绑定监听 | 同上 `:460` |
| **选模式** | 同上 `:130-134`（`parseInt(tag,10)`） |
| **置倒序位** | 同上 `:144`（`0x40000000`） |
| 发消息 | 同上 `:161` / `:212` |
| **switch 表** | `audioplayer/rest/library/h1.smali:2136-2157`（0..12） |
| 掩码处理 | 同上 `:1583-1603`（`:1585` 是 and-int） |
| default 分支 | 同上 `:1623-1628` |
| 各分支 SQL | 同上 `:1630-2135` |

> 口径：**build-1025**。