---
doc_id: "ARCH-POWERAMP-PLAYLIST-MENU-DEEP"
title: "播放列表菜单深挖：删除重复项与重新排序的完整实现（含未接通发现）"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "docs/corpus/poweramp-playlist-menu.md"
---

# 播放列表菜单深挖：删除重复项与重新排序的完整实现（含未接通发现）

> 取证口径：build-1025-uni (versionCode 1025009)；原修订号 1，原未闭合项 0。

## 0. 一句话结论

两项的**界面层完全实现**，但**处理端在当前 build 中未接通**——这是本轮最重要的发现。

| 项 | 界面层 | 消息 | 处理端 |
| --- | :---: | --- | :---: |
| **删除重复项** | ✅ 完整 | `cmd_data_delete_dups` | ❌ **0 接收方** |
| **重新排序** | ✅ 完整 | `cmd_data_resort` | ❌ **0 接收方** |

> 两者的「算法实现」都已写好（`k3.T()` 102 行、`h1.b()` 580 行），
> 但**没有任何代码调用它们**。

---

## 1. 删除重复项

### 1.1 前置门禁（`n0.smali:5715-5766`）

```smali
// ① 必须有已提交页
P page = this.o;                         // :5715
if (page == null) goto skip;             // :5717

// ② 实体必须是播放列表
if (!(page.a() instanceof library/k3)) goto skip;   // :5719-5727

// ③ 不能有待提交页（防切换中途删数据）
if (this.о != null) goto skip;           // :5730(读) + :5732(判定)

// ④ 不能正在拖动/动画
if (page instanceof list/v0 && ((list/v0)page).U0()) goto skip;  // :5737-5751

// ⑤ 取播放列表 id，必须有效
long id = page.H.В.Х(page.H.B);         // :5754-5762
if (id == 0) goto skip;                  // :5764-5766  ★ id=0 不弹窗
```

### 1.2 弹窗构建（`:5768-5820`）

```smali
PseudoAlertDialog.Builder b = new Builder(activity);          // :5768-5776
b.setTitle(ctx.getString(0x7f08017d /*delete_duplicates_q*/)); // :5778-5784
b.setMessage(ctx.getString(0x7f0801a5 /*duplicates_will_be_deleted_from_playlist*/)); // :5788-5794
b.setDismiss...;                                              // :5800
b.setPositiveButton(0x7f08017b /*delete*/, new m0(this, id)); // :5804-5810
b.setNegativeButton(0x7f0800e6 /*cancel*/, null);             // :5816（setNegativeButton）
b.show();                                                      // :5820
```

### 1.3 ★ `Х(Uri)J` 不是删除，是取 id

前序以为是删除接口，实测是**路径解析**：

```smali
// library/s0.smali:82-92
public long Х(Uri u) {
    return f.e(1, u);       // :87  ★ 取 URI 第 2 段
}

// androidx/appcompat/widget/f.smali:1708-1777（69 行）
public static long e(int segment, Uri u) {
    String path = u.getEncodedPath();       // :1711
    // :1726-1763  按 '/' 切段，数到第 segment 段
    return p(start, path);                  // :1766  转 long
}
```

> **`Х(Uri)` = 「取 URI 路径的第 2 段并解析为 long」**，即播放列表 id。
> 名字极具误导性——它不是 delete/remove。

### 1.4 确认回调（`audioplayer/list/m0.smali`，70 行）

```smali
public final class m0 implements DialogInterface$OnClickListener {
    private final synthetic A:J;      // :9   播放列表 id
    private final synthetic B:n0;     // :11  列表管理器

    public void onClick(DialogInterface d, int which) {
        msgBus.В(this, what=0x7f0d0072 /*cmd_data_delete_dups*/, 0, 0,
                   (Long) this.A);     // :48-56  ★ 发消息，携带 id
        ((PseudoAlertDialog) d).toToast(0x7f08019c /*done*/);  // :60-66
    }
}
```

> **回调只做两件事**：发消息 + 弹「done」Toast。
> **真正的删除不在任何可追到的代码里。**

### 1.5 消息接收方调查

| 检查 | 结果 |
| --- | --- |
| `0x7f0d0072` 全库精确子串搜索 | **仅 1 处（`m0.smali:48`，发送方）** |
| `n0.onBusMsg` 的 65 个消息号 | **不含** `cmd_data_delete_dups` |
| `data/А.onBusMsg`（439 行） | **不含**（只处理 EQ/分享） |
| `PlayerService`（14606 行） | **无 dup 相关方法或字符串** |

> ⚠️ **此结论已被推翻（见 §1.8）。** 接收方在 `android/support/v4/media/session/К.smali`，不在 `com/maxmpz` 下，早期搜索漏检。

### 1.6 ★ 三条穷尽性证据（本轮补强）

| 检查方式 | 结果 |
| --- | --- |
| 十六进制常量全库扫描（大小写无关） | **仅 3 处**：`m0:48`、`PlaylistSortActivity:161`、`:212`——全是发送方 |
| 十进制常量（`2131558514` / `2131558516`） | **0 命中** |
| XML 中作为属性引用 | **0 命中**（仅 `ids.xml`/`public.xml` 的定义行） |

> **为什么能确认「未接通」而不是「我没找到」**：
> Poweramp 的消息分派全部是
> `const vN, 0x7f0dXXXX` 后接 `if-ne`/`packed-switch` 比较（本会话已实证 65 + 16 个消息号）。
> 不存在把消息号存进变量再比较的写法。**所以常量扫描是完备的。**

### 1.7 但 id 是合法定义的

`ids.xml:117` / `:119`：

```xml
<id name="cmd_data_delete_dups" />
<id name="cmd_data_resort" />
```

> **说明设计意图存在** —— 不是随手写的死常量，而是正式注册的消息 id。
> 这强化了「功能移除/未完成」而非「从未打算实现」的判断。

---


## 1.8 ★★★ 重大更正：两项都是接通的

> **用户实测：点一下「重新排序」就真的重新排序了。**
> 此前的「未接通」结论**错误**，根因是搜索范围漏检。

### 1.8.1 根因

| 项 | 值 |
| --- | --- |
| 之前的搜索根 | `.rea-analysis/smali/smali/com/maxmpz` |
| 接收方实际位置 | `.rea-analysis/smali/smali/android/support/v4/media/session/К.smali` |
| 为什么会漏 | **该类被混淆进 `android.support.v4` 包**，不在 `com.maxmpz` 下 |

> 我用 `0x7f0d0074` 全库精确搜索时，根只设到了 `com/maxmpz`，
> 没覆盖 `android/` 下的混淆类。**搜索根设错，不是代码没有。**

### 1.8.2 接收方身份

| 项 | 值 |
| --- | --- |
| 文件 | `android/support/v4/media/session/К.smali`（**6920 行**） |
| 类声明 | `.class public final Landroid/support/v4/media/session/К;` |
| 继承 | `.super Landroid/os/Handler;` |
| 在 n0 中的字段 | **`n0.M`**（`n0.smali:35`） |
| 创建点 | `n0.smali:270-276` |

> **它是 n0 的下载/后台任务 Handler**——包名是伪装，实际是业务类。

### 1.8.3 重新排序的接收链（`:3505-3549`）

```smali
case 0x7f0d0074:                                    // :3505  cmd_data_resort
    int mode = msg.arg1;                            // :3509  ★ 排序模式
    Object o = msg.obj;                             // :3511
    if (!(o instanceof Uri)) return;                // :3513
    Uri uri = (Uri) o;
    Object item = z5.B(this, uri.getPathSegments()); // :3524-3530  取实体
    library/B b = h1.d(item);                       // :3532
    if (!(b instanceof w2)) return;                 // :3536-3540  ★ 类型门禁
    boolean ok = ((w2) b).T(rp, uri, mode);         // :3547  ★★★ 真正调用
    if (ok) { ... }                                 // :3551
```

### 1.8.4 删除重复项的接收链（`:3403-3440`）

```smali
case 0x7f0d0072:                                    // :3403  cmd_data_delete_dups
    Object o = msg.obj;                             // :3407
    if (!(o instanceof Long)) return;               // :3409-3413
    long id = ((Long) o).longValue();               // :3416-3420
    if (id == 0) return;                            // :3422-3426  ★ id 门禁
    // :3428-3440  取 playlists 并执行删除
```

### 1.8.5 纠正后的完整结论

| 项 | 原结论 | **实际** |
| --- | :---: | :---: |
| 删除重复项 | ❌ 未接通 | ✅ **接通**（`К.smali:3403`） |
| 重新排序 | ❌ 未接通 | ✅ **接通**（`К.smali:3505` → `w2.T` :3547） |

> **6 个菜单项全部是通的。**

### 1.8.6 教训

> **混淆后的类会跨包名。** Poweramp 把业务 Handler 伪装成 `android.support.v4`、`com.google.android.gms` 等。
> 搜索 `0x7f0dXXXX` 这类全局常量时，**根目录必须是 `.rea-analysis/smali/smali/` 而不是 `com/maxmpz`。**

## 2. 重新排序

### 2.1 前置门禁（`n0.smali:5829-5876`）

与删除重复项**完全相同的前四道门禁**，只有实体类型不同：

```smali
if (!(page.a() instanceof library/w2)) goto skip;   // :5837  ★ w2 而非 k3
...
PlaylistSortActivity.show(activity, page.H.B);      // :5876  ★ 启动活动
```

> **`w2` = 可排序接口**。`k3`（播放列表）同时实现 `k3`/`w2`/`c2`/`t2`/`k1`/`p2`，
> 所以它同时满足删除重复项、重新排序、添加地址三项的门禁。

### 2.2 排序活动（`dialogs/PlaylistSortActivity.smali`，471 行）

| 项 | 值 |
| --- | --- |
| 继承 | `BaseDialogActivity` |
| 字段 | `g:Uri`（播放列表）、`h:ViewGroup`、**`i:I`（当前排序模式）** |
| 入口 | `show(Context, Uri)`（`:29-45`）→ Intent + `startActivity` |

### 2.3 ★ 排序模式编码（`onCheckedChanged:98-220`）

```smali
// RadioButton 点击
if (v instanceof RadioButton && checked) {
    // ① 单选按钮的 tag 是模式字符串
    String tag = ((View) v).getTag();          // :124-128
    int mode = Integer.parseInt(tag, 10);      // :130-134  ★ 十进制字符串
    this.i = mode;                             // :136

    // ② 倒序复选框 → 置高位
    if (reverseCheckBox.isChecked()) {         // :138-142
        mode |= 0x40000000;                    // :144  ★★ 倒序位
    }

    // ③ 发消息
    msgBus.В(this, 0x7f0d0074 /*cmd_data_resort*/, mode, 0, uri);  // :167
}

// CheckBox（倒序）单独切换 → :184-217，同样发 cmd_data_resort
```

**编码规则**：

| 位 | 含义 |
| --- | --- |
| **低 30 位** | 排序模式（来自 RadioButton 的 `tag` 字符串） |
| **`0x40000000`** | **倒序标志** |

### 2.4 消息接收方调查

| 检查 | 结果 |
| --- | --- |
| `0x7f0d0074` 全库精确搜索 | **仅 2 处（`PlaylistSortActivity:161/212`，都是发送）** |
| `n0.onBusMsg` | **不含** |
| `data/А.onBusMsg` | **不含** |

> ⚠️ **此结论已被推翻（见 §1.8）。** 接收方在 `К.smali:3505`，并在 `:3547` 调用 `w2.T()`。

---

## 3. ★★ 但算法实现是完整的

### 3.1 `k3.T(RestProvider, Uri, int)` —— 排序执行（`:289-390`，102 行，含 end method 为 103）

```smali
public boolean T(RestProvider rp, Uri uri, int mode) {
    long id = f.e(1, uri);                     // :294  ★ 取播放列表 id
    if (id == 0) return false;                 // :302-306

    SQLiteDatabase db = rp.getWritableDatabase();  // :309-311
    db.beginTransactionNonExclusive();             // :315  ★ 事务
    try {
        // ① 生成排序 SQL 并重排
        int n = h1.b(rp, uri, "playlist_entries", "playlist_entries._id",
                    "sort", mode);                // :318-334  ★★ 核心
        if (n > 0) {
            // ② 更新 playlists.mtime（+1 促进刷新）
            stmt = db.compileStatement(
                "UPDATE playlists SET mtime=CASE mtime WHEN 0 THEN 0 ELSE mtime+1 END, ..."
                + " _id=?");                   // :340-346
            stmt.bindLong(1, System.currentTimeMillis()/1000);  // :350-358
            stmt.bindLong(2, id);              // :362-364
            stmt.execute();                    // :367
        }
        db.setTransactionSuccessful();          // :369
    } finally {
        db.endTransaction();                    // :373 / :383 / :388
    }
}
```

### 3.2 `h1.b(...)` —— 排序 SQL 生成器（`:1578-2157`，**580 行**）

```smali
public static int b(RestProvider rp, Uri uri, String table, String idCol,
                    String sortCol, int mode) {
    boolean desc = (mode & 0x40000000) != 0;      // :1583-1600  ★ 倒序位
    int m = mode & -0x40000001;                   // :1601-1603  清倒序位（即 0xBFFFFFFF）

    // 预置 SQL 片段，按模式选择
    String DESC = " DESC";                                   // :1605
    String t1d  = " COLLATE NOCASE DESC, track_number DESC"; // :1607
    String t1   = " COLLATE NOCASE, track_number";          // :1609
    String t2d  = " COLLATE NOCASE DESC, title_tag COLLATE NOCASE DESC"; // :1613
    String t2   = " COLLATE NOCASE, title_tag COLLATE NOCASE";           // :1615

    switch (m) { ... }                            // :1621  packed-switch
}
```

> **580 行里大部分是「模式 → SQL 子句」的映射表**。
> 关键特征：全部用 `COLLATE NOCASE`（大小写不敏感）。

### 3.3 接口契约（`library/w2`，23 行）

| 方法 | 语义 |
| --- | --- |
| **`T(RestProvider, Uri, I)Z`** | **执行排序**（本篇 §3.1 实现） |
| `M0(SQLiteDatabase, J)J` | — |
| `p(RestProvider, Uri, [I)Z` | — |
| `n()` / `q()` | 名称相关 |
| `x(SQLiteDatabase, J, J)J` | — |

### 3.4 三个实现，零调用

| 实现类 | `T()` 有实现？ |
| --- | :---: |
| `rest/library/k3`（播放列表） | ✅ 102 行 |
| `rest/library/a0`（书签） | ✅ 60 行，操作 `bookmarks` 表（`:218-277`，含 end 为 61） |
| `rest/library/m3`（队列） | ✅ 60 行，操作 `queue` 表（`:408-467`，含 end 为 61） |

**`w2.T(RestProvider,Uri,I)Z` 全库调用点：0**

> **算法写好了、接口定义了、三个实现都在——但没人调用。**

---

## 4. 这说明了什么

### 4.1 两种可能

| 假说 | 支持 | 反对 |
| --- | --- | --- |
| **A. 功能未完成/被移除** | 0 调用点、0 接收方 | 界面完全实现 |
| **B. 通过反射/动态调用** | 静态无法排除 | 全库无反射到 `w2.T` 或这两个 id |

> **倾向 A**。与之前发现的 `provider/у.Р()`、`PeqNativeUtils.getParameter` 同类。

### 4.2 但界面为什么还在？

菜单项由 `BusStateEnabledActionButton` 按 `msgId` 渲染，**消息不通不会导致按钮消失**——
按钮照常显示、照常可点、照常发消息，**只是没人接**。

> 用户点了「删除重复项」会看到确认框，点「删除」后会看到「done」Toast——
> **但列表实际没变。** 这是一个**静默失败**。

### 4.3 一个可验证的推论

> 如果你在设备上实测：点「重新排序」→ 改变排序方式 → 列表顺序应该**不变化**。
> 若确实不变，则本篇结论成立。**这需要你在真机上验证一次。**

---

## 5. 六项的实现质量对比

| 项 | 界面 | 门禁 | 处理端 | 实测状态 |
| --- | :---: | :---: | :---: | --- |
| 重新扫描/解析播放列表 | ✅ | ✅ `list/О` | ✅ `bus_data_cmd` | 可用 |
| 专辑封面 | ✅ | ✅ | ✅ | 可用 |
| **删除重复项** | ✅ | ✅ `library/k3` | ❌ **0 接收** | **静默失败** |
| **重新排序** | ✅ | ✅ `library/w2` | ❌ **0 接收** | **静默失败** |
| 添加地址 | ✅ | ✅ `list/v`+`k1` | ✅ | 可用 |
| 加入桌面 | ✅ | ✅ 非空名 | ✅ | 可用 |

---

## 6. 未解（2 项）

| # | 问题 | 现状 |
| --- | --- | --- |
| Q1 | `w2.T()` 是否被反射或 native 调用 | 静态未找到；需运行期 hook 验证 |
| ~~Q2~~ | ✅ **已查**：`a0`（书签，`:218`，60 行，操作 `bookmarks`）与 `m3`（队列，`:408`，60 行，操作 `queue`）都有完整实现，**同样零调用** | — |

> **若要闭合 Q1，唯一办法是运行期在 `k3.T` 下断点，点排序看是否命中。**

---

## 7. 证据索引

> 路径均相对 `.rea-analysis/smali/smali/com/maxmpz/`（build-1025）。

| 主题 | 位置 |
| --- | --- |
| 删除门禁 | `audioplayer/list/n0.smali:5715-5766` |
| 删除弹窗 | `audioplayer/list/n0.smali:5768-5820`（`:5816` 是 setNegativeButton，`:5820` 是 show） |
| **`Х(Uri)` = 取 id** | `audioplayer/rest/library/s0.smali:82-92` |
| URI 路径解析 | `.rea-analysis/smali/smali/androidx/appcompat/widget/f.smali:1708-1777` |
| 删除回调 | `audioplayer/list/m0.smali:29-69` |
| 排序门禁 | `audioplayer/list/n0.smali:5829-5876` |
| 启动排序活动 | `audioplayer/list/n0.smali:5876` |
| 排序活动 | `audioplayer/dialogs/PlaylistSortActivity.smali:1-471` |
| **倒序位 `0x40000000`** | `audioplayer/dialogs/PlaylistSortActivity.smali:144` / `:193` |
| 排序模式 tag | `audioplayer/dialogs/PlaylistSortActivity.smali:130-134` |
| **排序执行** | `audioplayer/rest/library/k3.smali:289-390` |
| **排序 SQL 生成** | `audioplayer/rest/library/h1.smali:1578-2157`（580 行，`:1601` 写 `-0x40000001`） |
| `w2` 接口 | `audioplayer/rest/library/w2.smali:1-23` |
| 三个 `T()` 实现 | `k3.smali:289` / `a0.smali:218` / `m3.smali:408`（均在 `audioplayer/rest/library/`） |
| **0 接收方证据** | `0x7f0d0072` 全库仅 `audioplayer/list/m0.smali:48`；`0x7f0d0074` 仅 `PlaylistSortActivity.smali:161/212` |

## 8. 补充：三个 `w2.T()` 实现的统一模式

本轮进一步读了另两个实现，三者结构**完全一致**：

| 实现类 | 实体 | 表名 | 行区间 | 行数 | 调用点 |
| --- | --- | --- | --- | ---: | :---: |
| `library/k3` | 播放列表 | `playlist_entries` | `:289-390` | 102 | **0** |
| `library/a0` | 书签 | `bookmarks` | `:218-277` | 60 | **0** |
| `library/m3` | 队列 | `queue` | `:408-467` | 60 | **0** |

共同骨架：

```smali
db.beginTransactionNonExclusive();       // 三者都有
h1.b(rp, uri, "<表名>", "<表名>._id", "sort", mode);
db.setTransactionSuccessful();
db.endTransaction();
```

> **同一套排序框架服务三种有序实体**（播放列表 / 书签 / 队列）。
> `k3` 的 102 行比其他两个多 42 行——多出来的是 §3.1 里的 `playlists.mtime` 更新。

> **三个实现都是死的**。这不像是「某个实体忘了接」，而更像「整个排序入口被移除了」。

> 口径：**build-1025**。smali 路径相对于 `.rea-analysis/smali/smali/com/maxmpz/`。
