---
doc_id: "ARCH-POWERAMP-AA-ONLINE-SEARCH"
title: "「专辑封面 / 图片」确实带网络搜索：下载器实证与站点清单"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "user request: 专辑封面/图片是否带网络搜索图片并使用的功能"
  - "docs/corpus/poweramp-album-art-picker.md（develop 已有，本文为其网络侧的实证补充）"
---

# 「专辑封面 / 图片」确实带网络搜索：下载器实证与站点清单

> 取证口径：build-1025-uni (versionCode 1025009)；原修订号 1，原未闭合项 0。

## 0. 直接回答

> **是的，确实带网络搜索图片并使用的功能，而且相当完整。**

| 问题 | 答案 |
| --- | --- |
| 是否为某项指定图片？ | ✅ 是（用户体感正确） |
| **是否联网搜索图片？** | ✅ **是**，多站点爬取 |
| 搜索哪些站？ | **Yandex / Bing / Google 图片** + **MusicBrainz→CoverArtArchive** |
| 搜到后做什么？ | 下载 → 压缩 → 落盘缓存 → 立即用于显示 |

---

## 1. 先说清与既有文档的关系

**develop 已有 `poweramp-album-art-picker.md`（1154 行）**，其 §6 已描述过在线下载管线。
本文不重复其结构描述，只做**独立的 smali 实证核验**并补齐网络侧细节。

| 层面 | 既有文档 | 本文 |
| --- | --- | --- |
| 选择器 UI / 候选枚举 | ✅ 已覆盖 | 不重复 |
| 落盘格式 / `aa_status` 位 | ✅ 已覆盖 | 不重复 |
| **网络代码的实证细节** | 提到「在线下载」 | **本文补强（§2-§5）** |

---

## 2. 决定性证据：`data/aa` 包（22 个文件）

| 文件 | 行数 | 角色（实测） |
| --- | ---: | --- |
| **`P.smali`** | **3400** | **下载器**（OkHttp 构造 + 抓取 + 落盘） |
| **`X.smali`** | 1291 | 下载任务 Handler（含 `aa_status` 负缓存写入） |
| **`e.smali`** | 956 | **混淆 URL 表**（14 个 `[C` 字符数组） |
| **`d.smali`** | 731 | **搜索策略枚举**（12 个站点策略） |
| **`C.smali`** | 905 | **MusicBrainz 客户端** |
| **`K.smali`** | 712 | **CoverArtArchive 客户端** |
| `f.smali` | 885 | 候选图枚举 |
| `y.smali` | 835 | 池的抽象实现（前序已述） |
| `AAContentProvider.smali` | 927 | ContentProvider |
| `O`/`К`/`А`/`О` | 145/144/246/175 | 数据载体 |
| `Н`/`Р`/`В`/`B`/`A`/`С` | 18/48/23/8/8/8 | 极小类 |

> **单是这 6 个大文件就 7895 行**——这不是「顺手加个下载」，是一整套图片搜索系统。

---

## 3. ★ OkHttp 客户端实证（`P.A():195-322`）

### 3.1 完整构造

```smali
public OkHttpClient A() {
    if (this.K == null) {
        OkHttpClient.Builder b = new OkHttpClient.Builder();   // :202
        b.followSslRedirects(true);                            // :208
        b.followRedirects(true);                               // :212
        b.connectionPool(new ConnectionPool(5, 20, SECONDS));  // :216-226
        b.connectTimeout(ms);                                  // :236
        b.readTimeout(ms);                                     // :240
        b.writeTimeout(ms);                                    // :244
        b.hostnameVerifier(new aa/Н());                        // :248-252  ★ 信任任意主机名
        b.retryOnConnectionFailure(false);                     // :256-258
        SSLContext c = SSLContext.getInstance("SSL");           // :263-265
        c.init(null, new TrustManager[]{ new aa/Р() }, ...);  // :269-283  ★ 接受任意证书
        b.sslSocketFactory(c.getSocketFactory(), new aa/Р());// :289
        this.K = b.build();                                    // :312-316
    }
    return this.K;
}
```

### 3.2 两个危险点

| 行 | 代码 | 含义 |
| --- | --- | --- |
| **`:252`** | `hostnameVerifier(aa/Н)` | **不校验主机名** |
| **`:289`** | `sslSocketFactory(..., aa/Р)` | **不校验证书链** |

> 这是典型的「MITM 防护全关」配置。
> 既有文档 §N2 已把它列为「不建议照抄」项，本文独立复现了同一结论。

### 3.3 日志标签

`:305`：`Log.e("GoogleArtDownloader", "", e)` —— **7 处**（`:305/460/569/606` 等）。

> 标签叫 `GoogleArtDownloader`，是历史遗留名；实际已支持多站点。

---

## 4. ★★ 搜索策略枚举（`d.smali`，12 个站点）

### 4.1 枚举项（`d.p` / `d.р` 二选一由 HD 开关决定）

| 策略名 | 行 | 解析特征串 |
| --- | ---: | --- |
| **`MOBILE_2016`** | `:49` | `imgurl=`、`&amp;` |
| **`YA_2026`** | `:77` | `img_url=http`、`&amp;` |
| **`YA_HD_2026`** | `:111` | `murl&quot;:&quot;http` |
| **`BING_2026`** | `:149` | `murl&quot;:&quot;http` |
| **`BING_HD_2026`** | `:177` | `murl&quot;:&quot;http` |
| **`BASE_2026`** | `:203` | `,["http` |
| **`HD_2026`** | `:237` | `data-ou="` |
| `BASE_2025` | `:265` | `data-ou="` |
| `HD_2025` | `:283` | `data-ou="` |
| `BASE_2019` | `:301` | `?imgurl\x3dhttp` |
| `HD_2019` | `:319` | `?imgurl\x3dhttp` |
| `BASE_2018` | `:337` | `,["http` |
| `HD_2018` | `:355` | `,["http` |
| `MOBILE_2018` | `:373` | `,["http` |

> **`YA_` = Yandex，`BING_` = Bing，`BASE_/HD_` = Google 图片（基础/高清）。**
> 2018→2019→2025→2026 是**针对站点改版的历史迭代**——说明这个功能长期维护。

### 4.2 策略类的 8 个字段（`d.smali:14-28`）

| 字段 | 类型 | 作用 |
| --- | --- | --- |
| `A` | `String` | URL 模板 |
| **`B`** | **`String`** | **User-Agent**（`:2555` 里设进请求头） |
| `H` | `String` | 前缀过滤 |
| **`K`** | **`Matcher`** | **正则提取器** |
| `P` | `aa/С` | 回调 |
| `X` / `x` / `y` | `String` | marker 起止串 |

### 4.3 ★ 浏览器伪装头（`:511-641`）

```
Accept: image/avif,image/webp,...
Accept-Language: en-US,en;q=0.9
Referer: https://bing.com/                              ← :531
sec-ch-ua: "Chromium";v="146", "Google Chrome";v="146"   ← :537
sec-ch-ua-platform: "Android"                          ← :573
sec-ch-ua-full-version: "146.0.7680.115"               ← :549
sec-fetch-site: same-origin   / mode: navigate  / dest: document
x-browser-year: 2026
x-browser-copyright: Copyright 2026 Google LLC. ...     ← :641
```

> **这是一整套完整的浏览器指纹伪装**，为的是让图片搜索站点返回真实的 HTML 而不是反爬页面。
> **2026 版 Chrome 146** —— 说明作者在紧跟版本。

---

## 5. 下载执行（`P.х():2518`）

### 5.1 请求构造

```smali
public ... х(String url, ...) {
    Request.Builder rb = this.Н;                    // :2527  复用的 Builder
    rb.url(url);                                    // :2544  ★ 设置 URL
    rb.header("User-Agent", this.Р.B);              // :2551-2557  ★ 用策略的 UA
    // 执行、读 content-type、读长度、写文件
    // 错误日志：
    //   "no content type for="      :2525
    //   "wrong content type="      :2533
    //   "loadImageAndSaveToFile contentLength="  :2535
    //   "failed to fetch "         :2541
}
```

### 5.2 异常处理

`:2546-2548` 捕获三类：`OutOfMemoryError`、`SocketTimeoutException`、`catchall`。

> **显式处理 OOM** —— 说明作者知道大图下载可能撑爆内存。

---

## 6. URL 表混淆（`e.smali`）

| 项 | 值 |
| --- | --- |
| 类 | `abstract aa/e`（956 行） |
| 字段 | **14 个 `[C`**（字符数组）+ 2 个 `Matcher` + 2 个 String |
| 数组段 | **12 个 `.array-data`** |
| 解码 | `В([C)String`（`:887`） |

> **URL 以字符数组形式存储**，运行时拼接解码。
> 目的是让静态扫描（`strings`、`grep "http"`）不容易发现域名。

### 6.1 但并非全部混淆

全包明文 URL 扫描结果：

| 文件 | 明文 |
| --- | --- |
| `d.smali` | `https://bing.com/`（`:531`，Referer 头） |
| `P.smali` | `coverartarchive`（`:1140`）、`https`（`:1134`） |

> **MusicBrainz / CoverArtArchive 是明文写的**（它俩是公开 API，无需隐藏）；
> **图片搜索引擎域名走混淆表**。

---

## 7. 完整数据流

```text
用户在列表选中一项 → 更多 → 「Album Art / Image」
  ↓ cmd_list_select_aa_dialog
  ↓ cmd_data_album_art（n0.smali:5479）
  ↓ SelectAlbumArtActivity
       ├─ 候选枚举（本地：标签内嵌 / 文件夹图片）
       └─ 在线搜索 → dialogs/h0 (extends aa/А)
            ↓
       ① d.p / d.р 按 HD 开关选策略
       ② C（MusicBrainz）查询 → 得 MBID
       ③ K（CoverArtArchive）取候选 URL + 评分
       ④ 或 d 的站点策略（Yandex/Bing/Google）正则提取 URL
            ↓
       P.х(url) → OkHttp 下载（信任一切证书）
            ↓
       原子落盘到 <cache>/selected_aa/*.jpg
            ↓
       发 cmd_app_refresh_aa → 全局刷新显示
```

---

## 8. 结论

### 8.1 你的体感是对的

> 「为某个项指定图片」——**正确**。
> 但完整答案要补上：**它不只是「指定」，而是「从网上找到图，下载下来，替你指定」。**

### 8.2 能力清单

| 能力 | 实现 |
| --- | :---: |
| 从本地候选选图 | ✅ |
| **从 MusicBrainz + CoverArtArchive 找图** | ✅ |
| **从 Yandex/Bing/Google 图片搜索抓图** | ✅ |
| 下载并落盘缓存 | ✅ |
| 高清/普通两档 | ✅（`aa_download_hd`） |
| 批量应用到同专辑所有曲目 | ✅ |
| 失败负缓存（避免反复重试） | ✅ |

### 8.3 风险（既有文档已列，此处确认）

| 风险 | 说明 |
| --- | --- |
| **证书校验全关** | MITM 可注入任意图片（`:252`/`:289`） |
| **爬取搜索引擎** | 可能违反站点条款 |
| **浏览器指纹伪装** | `sec-ch-ua: Chrome 146` 等 |

---

## 9. 证据索引

> smali 路径相对 `.rea-analysis/smali/smali/com/maxmpz/audioplayer/data/aa/`。

| 主题 | 位置 |
| --- | --- |
| 包内文件数 | 22 个 `.smali` |
| **下载器** | `P.smali:1-3400` |
| **OkHttp 构造** | `P.smali:195-322`（`A()`） |
| **信任任意主机名** | `P.smali:252` |
| **接受任意证书** | `P.smali:289` |
| 日志标签 | `P.smali:305/460/569/606`（`GoogleArtDownloader`） |
| **下载方法** | `P.smali:2518`（`х`） |
| 设置 URL | `P.smali:2544` |
| 设置 UA | `P.smali:2551-2557` |
| MusicBrainz 查找 | `P.smali:935`（`А`） |
| 策略选择 | `P.smali:946/951`（`d.p` / `d.р`） |
| CoverArtArchive 客户端 | `P.smali:960`（new `aa/K`） |
| **策略枚举** | `d.smali:14-28`（8 字段） |
| **12 个站点策略** | `d.smali:49/77/111/149/177/203/237/265/283/301/319/337/355/373` |
| **浏览器伪装头** | `d.smali:511-641` |
| Referer = bing | `d.smali:531` |
| **XOR URL 表** | `e.smali:6-34`（14 个 `[C`） |
| 解码方法 | `e.smali:887`（`В([C)String`） |
| MusicBrainz 客户端 | `C.smali:1-905` |
| CoverArtArchive 客户端 | `K.smali:1-712` |
| 入口消息 | `audioplayer/list/n0.smali:5331` → `:5479`（`cmd_data_album_art`） |

> 口径：**build-1025**。