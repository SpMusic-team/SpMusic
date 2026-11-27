---
doc_id: "ARCH-POWERAMP-AA-URL-DECODED"
title: "XOR URL 表全解：14 个字段 → 11 段明文 + 封禁域名清单"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "docs/corpus/poweramp-aa-internals.md（本文为其 URL 混淆层）"
---

# XOR URL 表全解：14 个字段 → 11 段明文 + 封禁域名清单

> 取证口径：build-1025-uni (versionCode 1025009)；原修订号 1，原未闭合项 0。

## 0. 解码算法

`aa/e.В([C)String`（`:887-955`）：

```smali
static String В(char[] src) {
    char[] key = { 0x01, 0x35, 0x78, 0x2B, 0x05, 0x7B, 0x29, 0x5B };  // :894-954  8 字节密钥
    char[] out = new char[src.length];
    int ki = 0;
    for (int i = 0; i < src.length; i++) {
        out[i] = (char)(src[i] ^ key[ki]);      // :911-921
        ki = (ki + 1 >= 8) ? 0 : ki + 1;         // :923-931  循环
    }
    return new String(out);
}
```

> **8 字节密钥循环 XOR**，对称运算，可直接还原。

---

## 1. ★ 全部 11 段明文（已解码）

### 1.1 字段 → 数组 → 明文 完整映射

| 字段 | 数组 | 长度 | **解码后明文** |
| --- | --- | ---: | --- |
| `В` | `array_0` | 8 | （密钥副本，非 URL） |
| **`B`** | `array_1` | 28 | **`&isize=medium&iorient=square`** |
| **`А`** | `array_2` | 27 | **`&isize=large&iorient=square`** |
| **`A`** | `array_3` | 37 | **`https://www.bing.com/images/search?q=`** |
| **`х`** | `array_4` | 42 | **`&qs=n&form=QBIR&sp=-1&lq=0&sc=0-51&first=1`** |
| **`Х`** | `array_5` | 74 | **`&sp=-1&lq=0&&qft=+filterui:imagesize-wallpaper&sc=0-51&form=IRFLTR&first=1`** |
| **`X`** | `array_6` | 36 | **`&udm=2&sa=X&biw=392&bih=735&dpr=2.75`** |
| **`y`** | `array_7` | 32 | **`https://www.google.com/search?q=`** |
| **`у`** | `array_8` | 100 | **`&newwindow=1&hl=en&site=webhp&tbm=isch&prmd=vin&source=lnms&sa=X&biw=400&bih=437&dpr=2&gws_rd=cr,ssl`** |
| **`Н`** | `array_9` | 93 | **`&newwindow=1&safe=active&source=lnms&sa=X&biw=1398&bih=766&sout=0&tbs=islt:xga,isz:m&tbm=isch`** |
| **`H`** | `array_a` | 94 | **`&newwindow=1&safe=active&source=lnms&tbm=isch&sa=X&biw=1398&bih=766&sout=0&tbs=isz:lt,islt:xga`** |

### 1.2 三个 `[C` 之外的非数组字段

| 字段 | 类型 | 内容 |
| --- | --- | --- |
| **`x`** | `String` | **User-Agent**（`:134-140`） |
| **`Р`** | `[String` | **被封禁域名清单**（`:200-210`） |
| `К` / `K` | `Matcher` | 两个正则（`\\x(..)` / `\\u(..)`） |

---

## 2. ★★ 三个真实图片搜索端点

### 2.1 Bing Images

```text
https://www.bing.com/images/search?q=<query>
  &qs=n&form=QBIR&sp=-1&lq=0&sc=0-51&first=1        ← х (普通)
  或
  &sp=-1&lq=0&&qft=+filterui:imagesize-wallpaper&sc=0-51&form=IRFLTR&first=1   ← Х (高清)
```

> **高清版的差异**：加了 `qft=+filterui:imagesize-wallpaper` 过滤器。

### 2.2 Google Images

```text
https://www.google.com/search?q=<query>
  &newwindow=1&hl=en&site=webhp&tbm=isch&prmd=vin         ← у (基础)
  &source=lnms&sa=X&biw=400&bih=437&dpr=2&gws_rd=cr,ssl
  或
  &newwindow=1&safe=active&source=lnms&sa=X&biw=1398&bih=766&sout=0
  &tbs=islt:xga,isz:m&tbm=isch                              ← Н (HD v1)
  或
  &newwindow=1&safe=active&source=lnms&tbm=isch&sa=X
  &biw=1398&bih=766&sout=0&tbs=isz:lt,islt:xga             ← H (HD v2)
```

### 2.3 Yandex

```text
<yandex-host>/images/touch/search?text=<query>
  &isize=medium&iorient=square                              ← B (普通)
  或
  &isize=large&iorient=square                               ← А (高清)
```

> **Yandex 的 host 部分不在 `e` 里**——存在 `d.smali` 的 `A` 字段（URL 模板）。
> `e` 只提供**查询参数后缀**。

### 2.4 三者对比

| 站点 | URL 前缀来源 | 参数后缀 | 高清差异 |
| --- | --- | --- | --- |
| **Bing** | `e.A`（明文） | `e.х` / `e.Х` | `imagesize-wallpaper` 过滤 |
| **Google** | `e.y`（明文） | `e.у` / `e.Н` / `e.H` | `tbs=islt:xga`（超大图） |
| **Yandex** | `d.A`（策略内） | `e.B` / `e.А` | `isize=large` vs `medium` |

> **`e.H` 和 `e.Н` 是两个不同的 Google 高清参数集**（历史迭代残留）。

---

## 3. ★ User-Agent（`:132-140`）

```smali
// :132-136
String ua = "... " + Build.MODEL
          + ") AppleWebKit/537.36 (KHTML, like Gecko) Chrome/80.0.3987.119 Mobile Safari/537.36";
e.x = ua;                                    // :140
```

| 项 | 值 |
| --- | --- |
| **Chrome 版本** | **80.0.3987.119** |
| 内核 | AppleWebKit/537.36 |
| 类型 | Mobile Safari |
| **设备型号** | **动态插入 `Build.MODEL`** |

> **注意：这里 UA 说 Chrome 80，而 `d.smali` 的指纹头说 Chrome 146。**
> 两处不一致——可能是 `d` 后加的指纹头覆盖了 UA 的版本声明。

---

## 4. ★★ 封禁域名清单（`:200-210`）

```smali
String[] blocked = {
    "lumendatabase.org/",       // :204  Lumen 版权投诉数据库
    "google.com/",             // :202
    "www.google.com/"          // :200
};
e.Р = blocked;                   // :210
```

### 4.1 为什么要封禁这三个

| 域名 | 原因 |
| --- | --- |
| **`lumendatabase.org/`** | Lumen 是**版权下架通知数据库**——收录被投诉的 URL |
| `google.com/` | Google 搜索结果页本身，不是图片 |
| `www.google.com/` | 同上 |

> **提取候选 URL 时会过滤掉这些**——避免：
> ① 把 Google 页面本身当成图片；
> ② 抓到已被版权投诉的域名。

### 4.2 这透露了什么

> **作者知道这个功能会碰到版权内容**——所以显式排除 Lumen 数据库域名。
> 这是「爬取搜索引擎图片」这一行为的自然后果。

---

## 5. 两个 URL 解码正则（`:170-194`）

| 正则 | 用途 |
| --- | --- |
| `\\x([\dabcdef]{2,4})` | 解 JS 风格的 `\xNN` 转义（Bing/Google 返回的 HTML 里常见） |
| `\\u([\dabcdef]{2,4})` | 解 `\uNNNN` 转义 |

> **搜索结果 HTML 里的图片 URL 常被转义**，所以需要先解码再提取。

---

## 6. 完整的 URL 组装流程

```text
查询词 query
  ↓
① 选站点（d 的 12 个策略之一）
  ↓
② URL = d.A（模板，含 host）
      + query（URL 编码）
      + e.В(xxx)（解码参数后缀）
  ↓
③ P.х(url) 下载 HTML
      ↓
④ d.K（Matcher）按 markerStart/markerEnd 正则提取图片 URL
      ↓
⑤ 过滤 e.Р（封禁域名）
      ↓
⑥ 得到 aa/К 候选 → 下载
```

---

## 7. 与既有文档的交叉核对

develop 的 `poweramp-album-art-picker.md` §6.5 列出的端点清单：

| 文档记录 | 本文解码验证 |
| --- | --- |
| `yandex.com/images/touch/search?...&isize=medium&iorient=square` | ✅ **完全一致**（`e.B`） |
| `bing.com/images/search?q=<q>&qs=n&form=QBIR…` | ✅ **完全一致**（`e.A` + `e.х`） |
| `google.com/search?...&tbm=isch&prmd=vin…` | ✅ **完全一致**（`e.y` + `e.у`） |
| `musicbrainz.org/ws/2/recording?query=…` | 明文（不在 XOR 表） |
| `coverartarchive.org/release/<mbid>` | 明文（`P.smali:1140`） |

> **既有文档的推断全部正确**。本文提供了 XOR 解码后的确切实证。

---

## 8. 证据索引

> smali 路径相对 `.rea-analysis/smali/smali/com/maxmpz/audioplayer/data/aa/`。

| 主题 | 位置 |
| --- | --- |
| **解码算法** | `e.smali:887-955`（`В([C)String`） |
| **8 字节密钥** | `e.smali:894-954`（`01 35 78 2B 05 7B 29 5B`） |
| 循环 XOR | `e.smali:911-931` |
| **11 个数组** | `e.smali` 各处 `:array_0` ~ `:array_a` |
| 字段映射 | `e.smali:45-210`（`fill-array-data` + `sput`） |
| **Bing URL** | `e.smali` `array_3`（字段 `A`） |
| **Google URL** | `e.smali` `array_7`（字段 `y`） |
| Yandex 后缀 | `e.smali` `array_1`/`array_2`（字段 `B`/`А`） |
| **UA 构造** | `e.smali:132-140`（Chrome 80） |
| **封禁清单** | `e.smali:200-210`（字段 `Р`） |
| Lumendatabase | `e.smali:204` |
| 转义正则 | `e.smali:170-194` |
| 策略引用关系 | `d.smali:37-259` |
| 解码调用点 | `d.smali:455/461` |

> 口径：**build-1025**。