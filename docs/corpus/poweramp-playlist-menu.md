---
doc_id: "ARCH-POWERAMP-PLAYLIST-MENU"
title: "播放列表「更多选项」弹窗：6 项的完整实现链"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "user screenshot: 播放列表更多选项弹窗"
---

# 播放列表「更多选项」弹窗：6 项的完整实现链

> 取证口径：build-1025-uni (versionCode 1025009)；原修订号 1，原未闭合项 0。

## 0. 一句话结论

这 6 项**不是硬编码在布局里的**，而是「**页类提供布局 id → 菜单行为类反射式装配 → 每项发一条 MsgBus 消息 → 各页处理器接**」的四段式结构。

| 段 | 角色 | 位置 |
| --- | --- | --- |
| ① | **页类声明菜单布局** | `list/o0.t()` → `0x7f040094` |
| ② | **菜单装配与状态注入** | `widget/player/SelectionMenuBehavior.smali`（936 行） |
| ③ | **每项发消息** | 按钮自带 `w:msgId` 属性 |
| ④ | **业务处理** | `list/n0.onBusMsg`（3319 行） |

---

## 1. ★ 六个菜单项的 id 映射

| 截图项 | 字符串 key | 消息 id | `n0.onBusMsg` 行 |
| --- | --- | --- | ---: |
| **重新扫描/解析播放列表** | `rescan_resolve_playlists` | `cmd_list_rescan` = `0x7f0d03f1` | **7145** |
| **专辑封面** | `album_art` | `cmd_list_album_art` = `0x7f0d030d` | **5331** |
| **删除重复项** | `delete_dups` | `cmd_list_delete_dups_dialog` = `0x7f0d0071` | **5709** |
| **重新排序** | `resort` | `cmd_list_resort_dialog` = `0x7f0d0073` | **5825** |
| **添加地址** | `add_url` | `cmd_list_add_url` = `0x7f0d03cd` | **7008** |
| **加入桌面** | `add_to_launcher` | `cmd_list_add_to_launcher` = `0x7f0d050a` | **5921** |

---

## 2. 布局层（①）

### 2.1 播放列表专用骨架

`res/layout-sw2dp/merge_selection_menu_playlist_items.xml`（**7 行**）

```xml
<merge>
  <include layout="@layout/merge_selection_menu_list_items_w_aa" />
  <BusStateEnabledActionButton
      android:text="@string/rename"
      android:drawable="?rename_24dp"
      w:msgId="..." />        <!-- 播放列表特有：重命名 -->
</merge>
```

> **它只做两件事**：include 一个「通用列表项基线」，再加一个播放列表独有的「重命名」。
> 截图里的 6 项**都不在这个文件里**。

### 2.2 真正的 6 项在基线里

`merge_selection_menu_list_items_w_aa.xml` 是「带封面的列表通用项」基线，
由 `merge_selection_menu_list_base_items.xml` 提供无封面的那部分。

调用链：

```text
merge_selection_menu_playlist_items.xml
  └─ include merge_selection_menu_list_items_w_aa.xml
       └─ include merge_selection_menu_list_base_items.xml
            └─ 6 个 BusStateEnabledActionButton（msgId 各异）
```

### 2.3 页类只是「声明用哪个布局」

```smali
// audioplayer/list/o0.smali:207-213
public final int t() {
    return 0x7f040094;      // :210  ★ = merge_selection_menu_playlist_items
}
```

> **`t()` 是 23 个抽象钩子之一**（`list/P` 定义）。
> 每种列表页返回自己的菜单布局 id：播放列表返回 `0x7f040094`。

---

## 3. ★ 装配层（②）—— `SelectionMenuBehavior`

### 3.1 类身份

| 项 | 值 |
| --- | --- |
| 文件 | `widget/player/SelectionMenuBehavior.smali`（**936 行**） |
| 实现接口 | **5 个**：`base/m`、`OnAttachStateChangeListener`、`MsgBusSubscriber`、`base/s3`、`base/Р` |
| 关键字段 | `K:FastLayout`（菜单容器）、`P:SceneFastLayout`（场景层）、`X:I`（当前菜单类型）、`x:I`/`y:I`（上次位置） |

### 3.2 触发入口

```smali
// widget/player/c1.smali:1049（V(Z) 方法）
int layoutId = curPage.t();         // :1049  ★ 问当前页要菜单布局
this.j0 = layoutId;                 // :1063
msgBus.В(this, id, 0x7f0d017e /* cmd_selection_menu_open */, layoutId, ...);  // :1075
```

> **`:1049` 是「哪个菜单」的唯一决策点。**

### 3.3 打开流程（`onBusMsg:398-780`，431 行）

```smali
case cmd_selection_menu_open (0x7f0d017e):        // :398
    int[] states = (msg.payload instanceof int[])    // :404-418  ★ 状态数组
                       ? (int[]) payload : null;

    if (this.P == null) goto done;                    // :420-424  场景层未就绪

    // :427-484  计算「是否需要重建菜单」的三个标志
    boolean rebuild, <other>, <other>;

    this.x = msg.arg1;  this.y = msg.arg2;            // :485-487  记住位置

    // :489-556  装配
    LoadableBehavior lb = r4.X(LoadableBehavior.class,  // :493-497
                               this.K, 0x7f0d02dd /*behavior_selection_menu*/);
    lb.A(0x7f0d0148 /*scene_selection_menu*/);        // :503   切换场景

    FastLayout items = K.h1(0x7f0d02e0 /*selection_menu_items*/);  // :505-511
    inflater.х(layoutId, items, -1, false);           // :529   ★ 用页给的 id inflate
```

### 3.4 ★★ 状态注入（`:531-596`）—— 这就是「哪项可点」的实现

```smali
// 先给「顶行布局」注入
FastLayout top = K.h1(0x7f0d02de /*selection_menu_top_line_layout*/);   // :531-537
for (i = 0; i < top.getChildCount(); i++) {                // :539-596
    View c = top.getChildAt(i);
    if (c instanceof base/s4 && ((s4)c).getStateBusId() == 0x7f0d0208 /*list*/)
        ((s4)c).M(state);                                  // :570   ★ 注入状态
    if (c instanceof base/v1 && ((v1)c).F() == 0x7f0d0208)
        ((v1)c).P0(state);                                 // :585   ★ 注入状态
}

// 再给 items 整体注入（:601-640，同样的双重接口模式）
```

### 3.5 两个状态注入接口

| 接口 | 方法 | 语义 |
| --- | --- | --- |
| **`base/s4`** | `M(I)` + `getStateBusId()` | **单向注入**（只有 set） |
| **`base/v1`** | `F()` + `P0(I)` | **双向**（get + set） |

> 两者都是 11 行的小接口。菜单项按钮按需实现其一。
> **`0x7f0d0208` = `list`**，表示「与该列表状态绑定」。

---

## 4. 按钮层 —— `BusStateEnabledActionButton`

菜单项不是普通 `Button`，而是 `base/BusStateEnabledActionButton`。

| 特性 | 说明 |
| --- | --- |
| 自带 `w:msgId` 属性 | **点一下发一条消息**，不写 Java 回调 |
| 自带 `w:stateBusId` | 绑定到某个 StateBus 状态 |
| 「Enabled」 | **状态为假时自动禁用**，无需手写 `setEnabled` |

> **这是整个菜单最省代码的设计**：6 个按钮没有一行点击回调代码，
> 全靠 XML 里的 `msgId` 属性驱动。

---

## 5. 业务层（④）—— 六项各自的处理

### 5.1 共同模式

六项**全部遵循同一套三段式**：

```text
① 取当前页    this.o (已提交) / this.о (待提交)
② 取实体      page.a()   → rest/library/*
③ 类型门禁    instance-of 检查实体类型
④ 通过 → 弹窗/发消息    (不通过就静默 return)
```

> **`instance-of` 门禁是这 6 项的核心**——同一份菜单在不同列表上显示不同可用项。

### 5.2 逐项分析

#### ① 重新扫描/解析播放列表（`:7145`）

```smali
if (page instanceof list/О) {                    // :7151
    Uri u = ((list/О)page).H.B;                  // :7155-7159  ★ 取播放列表 Uri
} else { u = null; }                             // :7167
msgId = 0x7f0d0037 /*bus_data_cmd*/;            // :7162-7164
```

> **门禁：`list/О`**（书签页类）。发 `bus_data_cmd` 二级消息触发重扫。

#### ② 专辑封面（`:5331`）

```smali
if (this.o == null)          ids = {<array_0>};  // :5339-5345
else if (this.о != null)     ids = {<array_1>};  // :5348-5356
```

> **门禁很轻**：只判断有无当前页，然后按 id 数组取封面。
> 这里出现两次 `fill-array-data` —— 两套预置 id 数组。

#### ③ 删除重复项（`:5709`）

```smali
if (this.o == null) goto skip;                   // :5715-5717
if (!(this.o.a() instanceof rest/library/k3)) goto skip;   // :5719-5727  ★ 门禁
if (this.о != null) goto skip;                   // :5730-5734
// → 弹确认框
```

> **门禁：`rest/library/k3`**。且要求「没有待提交页」（避免切换中途操作）。

#### ④ 重新排序（`:5825`）

```smali
if (this.o == null) goto skip;                   // :5829-5831
if (!(this.o.a() instanceof rest/library/w2)) goto skip;   // :5833-5841  ★ 门禁
if (this.о != null) goto skip;                   // :5844-5848
if (this.o instanceof list/v0) ... U0();        // :5851-5859  额外判断
```

> **门禁：`rest/library/w2`**（可排序实体），另加 `list/v0` 的 `U0()` 检查。

#### ⑤ 添加地址（`:7008`）

```smali
if (!(this.o instanceof list/v)) goto skip;      // :7014-7016  ★ 门禁（接口）
if (!(((list/z0)this.o).H.В instanceof rest/library/k1)) goto skip;  // :7020-7028
Bundle b = new Bundle();                         // :7030-7032
String s = ctx.getString(0x7f080041);            // :7034-7036
// → 弹输入框
```

> **门禁最严**：要求页实现 `list/v` 接口 **且** 实体是 `rest/library/k1`。

#### ⑥ 加入桌面（`:5921`）

```smali
if (this.o == null) goto skip;                   // :5927-5931
String name = this.o.i();                        // :5938-5940  取显示名
if (name == null) goto skip;                     // :5942
if (name.length() == 0) goto skip;               // :5944-5950  ★ 空名不允许
// → 创建桌面快捷方式
```

> **门禁：非空显示名**。这是唯一一个不做 `instance-of` 检查的——任何列表都能加到桌面。

---

## 6. 额外发现：首次使用引导

`SelectionMenuBehavior.E(IZZ)`（`:200-309`）里有一段**「首次进入时显示教学」**逻辑：

```smali
// :217-227
prefs = h0.I;                                  // 全局位标志
if ((prefs.А & 0x40) == 0 || (q0.В & 0x40) == 0) {
    long delta = System.currentTimeMillis() - prefs.В.G1.B;  // :235-243
    if (delta < 0) ...                                       // :247-249
    // :252-274  置位并弹提示
    prefs.А |= 0x40;
    q0.В |= 0x40;
    msgBus.post(0x7f0d022d, 0x7f0400cd /*layout*/, ...);    // :274  弹提示
}
```

> **`0x40` 位 = 「已展示过菜单首次提示」**。
> 两个地方都要检查（持久化 prefs + 内存态 q0），任一未置位就再弹一次。

---

## 7. 完整调用链总览

```text
用户点「⋮」
  ↓
ListWidget (c1) 触发 V(Z)
  ↓  :1049
curPage.t()  →  0x7f040094（播放列表菜单布局）
  ↓  :1075
MsgBus post cmd_selection_menu_open(layoutId)
  ↓
SelectionMenuBehavior.onBusMsg :398
  ├─ :493-503  载入 behavior_selection_menu，切 scene_selection_menu
  ├─ :505-529  inflate(0x7f040094) → selection_menu_items
  └─ :531-596  遍历子 View，按 s4/v1 接口注入状态（决定启用/禁用）
  ↓
用户点某一项
  ↓
BusStateEnabledActionButton 按 w:msgId 发消息
  ↓
n0.onBusMsg 接（见 §5 六行）
  ├─ :7145  cmd_list_rescan
  ├─ :5331  cmd_list_album_art
  ├─ :5709  cmd_list_delete_dups_dialog
  ├─ :5825  cmd_list_resort_dialog
  ├─ :7008  cmd_list_add_url
  └─ :5921  cmd_list_add_to_launcher
       ↓
     各自弹窗 / 发二级 bus_data_cmd
```

---

## 8. 可借鉴点（给 SPMusic）

| # | 做法 | 价值 |
| --- | --- | --- |
| A1 | **页类声明菜单布局 id**（`t()` 钩子） | 一套菜单框架服务所有列表类型，差异只在布局文件 |
| A2 | **按钮自带 `msgId`，无回调代码** | 6 个菜单项零 JS 点击处理 |
| A3 | **`instance-of` 门禁** | 同一菜单在不同列表自动显示不同可用项 |
| A4 | **状态注入接口（`s4`/`v1`）** | 「哪项可点」由当前选择状态驱动，不在菜单里硬编码 |
| A5 | **有「待提交页」时禁用破坏性操作** | 防止切换动画中途删数据 |

### 8.1 不建议照抄

| # | 问题 |
| --- | --- |
| N1 | 菜单项靠 include 三层嵌套（playlist → list_w_aa → list_base），改一个基线影响所有列表 |
| N2 | 双击 `fill-array-data` 硬编码 id 数组（`:5341`/`:5352`） |
| N3 | 单字母字段名 `X`/`x`/`y` 区分三种位置状态 |

---

## 9. 证据索引

> 路径均相对 `.rea-analysis/smali/smali/com/maxmpz/`（build-1025）。

| 主题 | 位置 |
| --- | --- |
| 菜单布局 id | `audioplayer/list/o0.smali:210`（`0x7f040094`） |
| 菜单唯一骨架 | `.rea-analysis/decoded/res/layout-sw2dp/merge_selection_menu_playlist_items.xml`（7 行） |
| 页类钩子 | `audioplayer/list/o0.smali:207-213`（`t()`） |
| 触发点 | `widget/player/c1.smali:1049`（取布局 id）、`:1075`（发 open） |
| 菜单实现类 | `widget/player/SelectionMenuBehavior.smali:1-936` |
| 打开分派 | 同上 `:398` |
| 场景载入 | 同上 `:493-503` |
| **inflate** | 同上 `:529` |
| **状态注入** | 同上 `:531-596`（`s4.M` / `v1.P0`） |
| 状态接口 | `widget/base/s4.smali:6-9`、`widget/base/v1.smali:6-9` |
| 关闭 / 聚焦 | 关闭 `:742`（`cmd_selection_menu_close`）；聚焦 `:775`（id `0x7f0d03ba`）→ `:783`（`requestFocus`） |
| 首次引导位 | 同上 `:217-274`（`0x40`） |
| 六项处理 | `audioplayer/list/n0.smali:7145/5331/5709/5825/7008/5921` |

> 口径：**build-1025**。smali 路径相对于 `.rea-analysis/smali/smali/com/maxmpz/`。
