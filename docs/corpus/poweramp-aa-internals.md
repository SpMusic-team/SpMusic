---
doc_id: "ARCH-POWERAMP-AA-INTERNALS"
title: "图片搜索内部机制：评分 / 限流 / 缩略图选择 / 负缓存"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "corpus"
created: "2026-11-27"
updated: "2026-11-27"
source_documents:
  - "docs/corpus/poweramp-aa-online-search.md（本文为其内部算法层）"
---

# 图片搜索内部机制：评分 / 限流 / 缩略图选择 / 负缓存

> 取证口径：build-1025-uni (versionCode 1025009)；原修订号 1，原未闭合项 0。

## 0. 四层算法

| 层 | 类 | 做什么 |
| --- | --- | --- |
| **评分** | `aa/К`（144 行） | 候选图打分 `(url, score, index)` |
| **限流** | `aa/C.х()`（`:851`） | MusicBrainz 每秒 1 次 |
| **缩略图选择** | `aa/K.B()`（`:80`） | 按尺寸优先级挑 URL |
| **负缓存** | `aa/X`（`:1001-1042`） | 全部失败才写 `aa_status` bit1 |

---

## 1. 候选评分（`aa/К`，144 行）

### 1.1 数据载体

| 字段 | 类型 | 语义 |
| --- | --- | --- |
| **`В`** | `String` | **URL** |
| **`B`** | `int` | **score** |
| **`А`** | `int` | **index** |

> `toString()` 直接输出 `"ImageCandidate(url=..., score=..., index=...)"`（`:114-142`）。
> `equals`/`hashCode` 三字段全参与（`:30-107`）——是 Kotlin `data class`。

### 1.2 打分规则（`K.B():225-290`）

```smali
int score = obj.optBoolean("approved", true) ? 1000 : 0;   // :227-244  ★ 已批准 = 1000

boolean front = obj.optBoolean("front", false);             // :245-249
if (!front) {
    JSONArray types = obj.optJSONArray("types");            // :251-257
    for (String t : types) {
        if (t.equalsIgnoreCase("Front")) { front = true; break; }   // :277-285
    }
}
```

| 条件 | 得分贡献 |
| --- | --- |
| `approved: true` | **+1000** |
| `front: true` 或 `types` 含 `"Front"` | 加分（与 score 组合排序） |

> **官方批准是压倒性权重**——1000 分远超其它因素。

### 1.3 完整筛选链

```text
CoverArtArchive JSON
  └─ images[]（:89-104 遍历）
       ├─ 取 thumbnails（:124-128）
       │    └─ 按尺寸数组顺序找第一个 http(s):// URL（:136-184）
       │         └─ 找不到 → 回退 image 原图（:187-199）
       ├─ 无 URL → 跳过（:220-222）
       └─ 打分（approved/front）→ new aa/К（:225）
```

---

## 2. ★ 限流（`aa/C.х():851-904`）

### 2.1 完整实现

```smali
public final void х() {
    synchronized (this.А) {                       // :854-856  全局锁
        long now = SystemClock.elapsedRealtime();  // :859
        long wait = this.A + 1000 - now;           // :863-869  ★ 上次 + 1s
        if (wait > 0) Thread.sleep(wait);          // :873-877  不足则睡
        this.A = SystemClock.elapsedRealtime();    // :888-892  更新
    }
}
```

### 2.2 三个设计要点

| 点 | 说明 |
| --- | --- |
| **`synchronized`** | **全局串行**——不是每线程各自计时 |
| **`elapsedRealtime`** | 不受系统时间调整影响（优于 `currentTimeMillis`） |
| **`1000ms`**（`0x3e8`） | 正好是 MusicBrainz API 要求的 1 req/s |

> **这是对 MusicBrainz 使用条款的遵守**——他们明确要求 ≤1 req/s。
> 违反会被封 IP，所以 Poweramp 做了硬性限流。

### 2.3 代价

> 串行 + 1s 间隔意味着**批量搜图会很慢**。
> 但如果 CoverArtArchive 直接命中（不需要 MusicBrainz 查询），则不受此限。

---

## 3. ★ 缩略图尺寸选择（`aa/K.<clinit>:22-48`）

### 3.1 两个尺寸数组

```smali
// :35-39  普通模式
х = { "500", "large", "250", "small", "1200" };

// :41-45  高清模式
Х = { "1200", "500", "large", "250", "small" };
```

| 模式 | 优先级顺序 |
| --- | --- |
| **普通** | `500 → large → 250 → small → 1200`（中尺寸优先，省流量） |
| **高清** | `1200 → 500 → large → 250 → small`（大图优先） |

> **注意两者的顺序完全相反**——不是同一数组的翻转，是两个独立定义。

### 3.2 选择算法（`K.B():136-184`）

```smali
String[] sizes = hiRes ? Х : х;              // :136-145  ★ 按 HD 开关选数组
for (String s : sizes) {                      // :150-184
    String url = thumbnails.optString(s).trim();
    if (url.startsWith("https://") || url.startsWith("http://"))
        return url;                           // :167-179  ★ 首个合法即返回
}
// 都不行 → 用 image 原图（:187-199）
```

### 3.3 302 手动跟随（`K.В():529-600`）

`coverartarchive.org/release/<mbid>` 会 302 到实际 CDN。实现手动跟随：

| 行 | 动作 |
| --- | --- |
| `:540` | 设 `User-Agent` |
| `:548-550` | 设 `Accept: application/json` |
| **`:579`** | **读 `Location` 头** |

---

## 4. ★★ 负缓存（`aa/X.smali:1001-1042`）

### 4.1 SQL

```smali
// :995-1033
String table = ((library/х) item.H).n();      // :1011-1015  表名动态取
String sql = "UPDATE " + table
           + " SET aa_status=(aa_status&~2)|2 WHERE _id=" + id;
// :1036-1040
db.compileStatement(sql).executeUpdateDelete();
```

### 4.2 位运算含义

```
aa_status = (aa_status & ~2) | 2
             ↑ 清 bit1     ↑ 置 bit1
```

| 位 | 含义 |
| --- | --- |
| bit0 | 已有封面 |
| **bit1** | **已确认「无图」**（负缓存） |

### 4.3 为什么要 `&~2` 再 `|2`

> **等价于直接 `|2`**，但写成 `&~2` 再 `|2` 是**防御性写法**——
> 保证 bit1 一定是 1（即使之前有脏值）。

### 4.4 表名动态化

`item.H.х.n()` 返回表名，所以同一段代码适用于：

| 实体 | 表 |
| --- | --- |
| 专辑 | `albums` |
| 艺术家 | `artists` |
| 作曲 | `composers` |
| 流派 | `genres` |
| 播放列表 | `playlists` |

> 一个 `n()` 接口（`library/х`）统一了 5+ 种实体的表名。

### 4.5 触发时机

```smali
// :900
Log.e("GoogleArtDownloader", "failed to get image for url=" + url);
// 逐个尝试所有候选，全部失败后才执行 UPDATE
```

> **只在「所有候选都取不到」时写**，而非单次网络失败。
> 这避免把临时网络问题固化成「永久无封面」。

---

## 5. 四项机制如何协作

```text
1. C.х()          等 1 秒（MusicBrainz 限流）
      ↓
2. K.В(url)       请求 CoverArtArchive，手动跟 302
      ↓
3. K.B(json)      ├─ 按 HD 选尺寸数组
                  ├─ 找第一个 http(s) URL
                  └─ approved/front 打分 → aa/К 列表
      ↓
4. 取最高分候选 → P.х(url) 下载
      ↓
5. 全部失败 → X 写 aa_status bit1（负缓存）
      ↓
6. 发 cmd_app_refresh_aa → 列表刷新显示
```

---

## 6. 设计评价

### 6.1 做得好的

| 点 | 评价 |
| --- | --- |
| **遵守 MusicBrainz 限流** | 说明作者认真读过 API 文档 |
| **`elapsedRealtime`** 而非 `currentTimeMillis` | 不受用户改时间影响 |
| **approved 权重 1000** | 官方审过的图压倒性优先 |
| **尺寸数组双向**（普通/高清） | 省流量 vs 保质量可切换 |
| **负缓存** | 避免反复无效网络请求 |
| **表名动态化** | 一套代码服务 5+ 实体 |

### 6.2 有问题的

| 点 | 问题 |
| --- | --- |
| **证书校验全关** | `P.smali:252/289`，MITM 可注入图片 |
| **爬取搜索引擎** | Yandex/Bing/Google 图片，可能违反条款 |
| **浏览器指纹伪装** | 冒充 Chrome 146 |
| **串行限流** | 批量操作慢（1 张/秒） |
| **负缓存不可逆** | 一次全失败就永久标记，用户只能手动清 |

---

## 7. 证据索引

> smali 路径相对 `.rea-analysis/smali/smali/com/maxmpz/audioplayer/data/aa/`。

| 主题 | 位置 |
| --- | --- |
| **评分载体** | `К.smali:1-144`（`В`=url, `B`=score, `А`=index） |
| toString | `К.smali:109-143` |
| **approved = 1000** | `K.smali:227-244`（`0x3e8`） |
| front 判定 | `K.smali:245-290` |
| images 遍历 | `K.smali:89-104` |
| thumbnails 取值 | `K.smali:124-184` |
| 回退原图 | `K.smali:187-199` |
| **尺寸数组（普通）** | `K.smali:35-39`（`500,large,250,small,1200`） |
| **尺寸数组（高清）** | `K.smali:41-45`（`1200,500,large,250,small`） |
| **限流** | `C.smali:851-904`（`х()`） |
| 全局锁 | `C.smali:854-856` |
| `elapsedRealtime` | `C.smali:859` / `:888` |
| 1000ms | `C.smali:865`（`0x3e8`） |
| 302 跟随 | `K.smali:529-600`（`:579` 读 Location） |
| **负缓存 SQL** | `X.smali:1019-1033` |
| 位运算 | `X.smali:1025`（`&~2)|2`） |
| 表名动态 | `X.smali:1011-1015` |
| 失败日志 | `X.smali:900` |

> 口径：**build-1025**。