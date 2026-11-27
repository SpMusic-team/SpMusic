---
doc_id: "ARCH-POWERAMP-BUS-SELECTABLE-BTN"
title: "BusSelectablePopupButtonLayout：一个按钮承载「操作 + 位置三选一」"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "docs/corpus/poweramp-list-menus-all.md §8 Q1"
---

# BusSelectablePopupButtonLayout：一个按钮承载「操作 + 位置三选一」

> 取证口径：build-1025-uni (versionCode 1025009)；原修订号 1，原未闭合项 0。

## 0. 一句话结论

它是菜单里的**三态按钮**：单击执行主操作，长按弹出「插入位置」选择器。
三个位置（开头/末尾/洗牌）不是三个按钮，而是**同一个按钮的三个状态**。

| 属性 | 作用 |
| --- | --- |
| `w:clickMsgId` / `w:clickBusId` | **单击**发哪个消息 |
| `w:buttonsMsgId` / `w:buttonsArg1` | **长按**发哪个消息（带位置值） |
| `w:stateId` / `w:stateBusId` | 当前**位置状态**存哪 |
| `w:buttonsLabels` / `w:buttonsDrawables` | 三个位置的**文案与图标** |
| `w:enableForStateId` / `w:disableForStateMsgId` | **启用条件** |

---

## 1. 类身份

| 项 | 值 |
| --- | --- |
| 文件 | `widget/base/BusSelectablePopupButtonLayout.smali`（**1782 行**） |
| 继承 | `base/m4` |
| 字段 | **88 个** |
| 实现接口 | `base/s4`（`M(I)` + `getStateBusId()`）、`base/v1`（`F()` + `P0(I)`） |

> **同时实现两个状态注入接口** —— 这正是菜单装配时能被注入状态的原因
> （见 `poweramp-playlist-menu.md` §3.4）。

---

## 2. ★ 三个核心字段

| 字段 | 含义 | 读 | 写 |
| --- | --- | --- | --- |
| **`D0:I`** | **状态总线上的「位置状态」id**（来自 `w:stateId`） | `:1526`、`:1551` | 构造器 `:172` |
| **`S0:I`** | **当前选中的位置值**（0/1/2） | `:1296`、`:1133`、`:1371` | `:1371`、`:1137` |
| **`U0:I`** | **长按时要发的消息 id**（来自 `w:buttonsMsgId`） | `:1635`、`:1711` | 构造器 |

### 2.1 两个注入接口的实现

```smali
// base/v1 接口（双向）
public int  F()   { return this.O0; }        // :835-841   getStateBusId 的兄弟
public void P0(int v) { this.O0 = v; }        // :1147-1153

// base/s4 接口（单向）
public void M(int stateId) { ... }            // :924-968
public int  getStateBusId() { return ...; }   // :1457
```

> **`M(I)` 做的事**（`:927-951`）：换订阅目标 → 退订旧 bus → 通知 `BusDisabledForStateBehavior` → 存新 id。
> **这是「按状态切换启用/禁用」的接线点。**

---

## 3. 单击：普通转发（`performClick:1612-1726`）

### 3.1 长按判定条件（`:1615-1625`）

```smali
if (!this.R0) goto normal;                    // :1615  是否允许长按
if (base/j.e0) goto normal;                   // :1619  已禁用？
if (base/j.J != 0) goto normal;               // :1623  已有弹窗？
// → 进入长按分支
```

### 3.2 长按分支（`:1627-1717`）

```smali
int what = this.T0;                           // :1629
if (what == -1) goto normal;                  // :1633  未配置
if (this.U0 == -1) goto normal;               // :1637  未配置

MsgBus bus = MsgBusHelper.fromContext(ctx);   // :1639-1645

// 找当前可见的子项（位置按钮之一）
View sel = null;
for (int i = 0; i < getChildCount(); i++) {    // :1649-1681
    View c = getChildAt(i);
    if (super.K1(c) && c.getVisibility() == 0) { sel = c; break; }
}

// 取它的位置值
int pos = 0;
if (sel instanceof base/a0) {                 // :1687-1699
    pos = ((a0)sel).n().H;                    // BusActionBehavior.H = 位置值
}

// 发消息：what = U0（buttonsMsgId），arg1 = pos
bus.В(this, this.U0, pos, 0, null);           // :1715  ★
```

> **长按 = 把「当前子项的位置值」发给 `buttonsMsgId` 指定的消息。**
> 所以长按不是「弹菜单」，而是「确认当前选中的位置」。

### 3.3 普通点击（`:1720-1725`）

```smali
return super.performClick();   // :1721  交给父类 m4
```

> 父类 `m4` 按 `w:clickMsgId` 发主操作消息。

---

## 4. ★★ 位置状态机（`V1(I):1266-1375`，110 行）

这是整个控件最核心的方法。

### 4.1 完整逻辑

```smali
public void V1(int pos) {
    CharSequence[] labels = super.j0;          // :1269  三个位置的文案
    int[] argMap = this.P0;                    // :1271  w:buttonsArg1 映射

    // ① 未配置 argMap：直接按 index 校验
    if (argMap == null) {                      // :1273
        if (labels == null) return;             // :1275
        if (pos < 0 || pos >= labels.length) return;  // :1277-1281  越界保护
        goto apply;
    }

    // ② 已配置：把 pos 映射成 index
    if (pos == this.S0) return;                // :1295(读) + :1297(判定) 同值短路
    int idx = -1;
    for (int i = 0; i < argMap.length; i++) {   // :1314-1330
        if (argMap[i] == pos) { idx = i; break; }
    }
    if (idx == -1) goto store;                 // :1336  映射不到 → 只存值

    // ③ 应用：只激活第 idx 个子项
    View v = super.J1(null, idx);               // :1347  取第 idx 个子项
    if (v != null) {
        boolean first = (idx == 0);             // :1340
        super.N1(v, false, false, !first, ...); // :1363  设置「选中」样式
    }

store:
    this.S0 = pos;                             // :1371  ★ 记住当前位置
}
```

### 4.2 关键点

| 点 | 说明 |
| --- | --- |
| **`argMap` 是「位置值 → 子项索引」的映射** | `w:buttonsArg1="@array/..."` |
| **同值短路**（`:1295`/`:1297`） | 位置没变就什么都不做 |
| **越界保护**（`:1277-1281`） | `pos` 必须落在文案数组范围内 |
| **一次只激活一个子项**（`:1347-1363`） | 三选一的视觉实现 |

### 4.3 为什么需要 `argMap`

```
数组顺序 ≠ 位置值顺序
  add_to_pl_modes[0] = "开头"   -> 位置值 0
  add_to_pl_modes[1] = "末尾"   -> 位置值 1
  add_to_pl_modes[2] = "洗牌"   -> 位置值 2
但实际映射可能不同（如洗牌=3），所以要查表
```

---

## 5. 状态同步的两条路径

### 5.1 主动拉（`onAttachedToWindow:1490-1536`）

```smali
X1();                                        // :1522  初始化子项
int cur = stateBus.getIntState(this.D0);     // :1526(取id) + :1528(调用)  ★ 读当前值
V1(cur);                                     // :1532      ★ 同步到 UI
```

> **挂载时主动读一次状态**，保证界面与数据一致。

### 5.2 被动推（`onBusMsg:1538-1566`）

```smali
public void onBusMsg(MsgBus b, int what, int arg1, int arg2, Object o) {
    if (what != this.C0) return;              // :1541   不是我关心的消息
    if (this.Q0) {
        int v = this.F0.getIntState(this.D0); // :1549-1555  重新读状态
        V1(v);                                // :1557
    } else {
        V1(arg1);                             // :1562  直接用消息参数
    }
}
```

> **`Q0` 决定「信消息参数」还是「回读状态总线」**——两种模式。

---

## 6. 完整交互时序

```text
用户操作
  ├─ 单击
  │   └─ performClick → :1721 super → m4 按 clickMsgId 发消息
  │        └─ 例如 cmd_list_add_to_pl_dialog
  │
  └─ 长按
      └─ performClick :1715
           ├─ 找当前可见子项，取其 BusActionBehavior.H（位置值）
           └─ 发 buttonsMsgId（如 cmd_set_playlist_insert_pos），arg1 = 位置值
                └─ 状态总线更新 state_playlist_insert_pos
                     └─ onBusMsg:1541 收到 → V1(newPos):1266
                          └─ 只激活对应子项，记住 S0
```

---

## 7. 为什么这样设计

| 问题 | 传统做法 | Poweramp 做法 |
| --- | --- | --- |
| 三种插入位置 | 3 个独立按钮 / 二级菜单 | **1 个按钮 3 个状态** |
| 菜单项数 | 3 项占位 | **1 项** |
| 用户认知 | 每次都要选 | **选一次记住** |
| 代码量 | 3 套点击处理 | **1 套 + 状态映射** |

> **省了 2 个菜单位置，且记住上次选择。**

### 7.1 对 SPMusic 的启示

| # | 可借鉴 |
| --- | --- |
| A1 | **主操作 + 修饰符**合并为一个控件（如「添加」+ 长按选位置） |
| A2 | **状态总线驱动选中态**，不手写 setEnabled/setSelected |
| A3 | **位置值 → 索引的显式映射表**（数组顺序与语义值解耦） |
| A4 | **挂载时主动拉一次状态**（防止初始不一致） |

---

## 8. 证据索引

> smali 路径相对 `.rea-analysis/smali/smali/com/maxmpz/`。

| 主题 | 位置 |
| --- | --- |
| 类声明 | `widget/base/BusSelectablePopupButtonLayout.smali:1` |
| 88 个字段 | 同上 `:13-90` |
| 构造器（属性解析） | 同上 `:103-520`（417 行） |
| **`F()` / `P0(I)`** | 同上 `:835-841` / `:1147-1153` |
| **`M(I)`** | 同上 `:924-968`（45 行） |
| `N1(View,ZZZZ)Z` | 同上 `:1116-1146` |
| **`V1(I)` 状态机** | 同上 `:1266-1375`（110 行） |
| 越界保护 | 同上 `:1277-1281` |
| 同值短路 | 同上 `:1295`（读）+ `:1297`（判定） |
| 映射查表 | 同上 `:1314-1330` |
| 记住位置 | 同上 `:1371` |
| `onAttachedToWindow` | 同上 `:1490-1535`（主动拉，`:1528` 读状态） |
| **`onBusMsg`** | 同上 `:1538-1566`（29 行） |
| **`performClick`** | 同上 `:1612-1726`（115 行） |
| 长按发消息 | 同上 `:1715` |
| 基线菜单用法 | `.rea-analysis/decoded/res/layout-sw2dp/merge_selection_menu_list_base_items.xml:4/6/8` |

> 口径：**build-1025**。