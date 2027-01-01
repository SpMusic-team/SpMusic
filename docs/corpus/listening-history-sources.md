---
doc_id: "CORPUS-LISTENING-HISTORY-SOURCES"
title: "跨应用听歌历史的数据来源与限制"
doc_type: "decision"
status: "draft"
owner_agent: "lead"
version_scope: "corpus"
created: "2027-01-01"
updated: "2027-01-01"
source_documents:
  - "user request"
  - "https://www.last.fm/api/show/user.getRecentTracks"
  - "https://www.last.fm/api/tos"
  - "https://kawaiidango.github.io/pano-scrobbler/"
  - "https://listenbrainz.readthedocs.io/en/latest/users/api/export.html"
  - "https://listenbrainz.org/settings/music-services/details/"
  - "https://listenbrainz.org/settings/export/"
  - "https://github.com/metabrainz/listenbrainz-server/tree/22b3b0e3fe303571d284ab74fac890670b400e08"
  - "https://support.spotify.com/cd-sw/article/understanding-your-data/"
---

# 跨应用听歌历史的数据来源与限制

调查目标是让个人在离线状态下回顾跨应用的全年播放。依据公开接口文档、使用条款和客户端源码。没有读取私人账户、下载个人记录或验证服务端实际返回。下表「可用」指有文档支持的路径，发布前还要核对服务版本、使用范围和样本。

## 来源选择

| 来源 | 能取得什么 | 用于年度报告的判断 |
|---|---|---|
| [Last.fm 逐次记录](https://www.last.fm/api/show/user.getRecentTracks) | 按用户、时间段、页码查询，含歌名、艺人、时间及可能为空的专辑、MBID | 支持查询。按[现行条款](https://www.last.fm/api/tos)暂不做批量落盘，详见下文 |
| [Last.fm → ListenBrainz](https://listenbrainz.org/settings/music-services/details/) | 由 ListenBrainz 官方连接器回填旧记录、持续收取新记录，再导出本人历史 | 适合已有 Last.fm 历史且接受公开分享的用户。需检查同步状态及实际覆盖 |
| [Pano Scrobbler](https://kawaiidango.github.io/pano-scrobbler/) | 可提交给多个服务，也可在本地写 CSV 或 JSONL | 适合今后持续留存。核对本地文件是否已存在，无法由启用文件记录推断过去已有备份 |
| [ListenBrainz](https://listenbrainz.readthedocs.io/en/latest/users/api/export.html) | 本人授权导出全年或全量 ZIP，逐月 JSONL | 最适合在线回填和增量。只覆盖该账户实际收到的记录 |
| [Spotify 扩展收听历史](https://support.spotify.com/cd-sw/article/understanding-your-data/) | 账户全期记录，含 UTC 结束时间、播放毫秒数、曲目 URI，混有播客和视频 | 优先导入个人扩展包。普通历史范围有限，[近期接口](https://developer.spotify.com/documentation/web-api/reference/get-recently-played)的曲长不能当作实听量 |
| [Apple Music](https://developer.apple.com/documentation/applemusicapi/get-v1-me-recent-played-tracks) | 最近播放曲目。[Apple 数据与隐私](https://support.apple.com/en-gb/102283)可申请个人数据副本 | 未核实逐次历史覆盖、事件类型和实听字段，先验证个人导出样本 |
| [Libre.fm](https://codeberg.org/libre-fm/developer/wiki/Libre.fm-fundamentals) | 有开发者接口和密钥机制，[隐私说明](https://libre.fm/privacy)提到可联系支持协助导出 | 未核实全年读取、分页、留存条件及导出格式。不能由兼容提交推断兼容读取 |
| [Maloja](https://github.com/krateng/maloja) | 自托管记录库，项目明确支持从另一实例导出的数据导入 | 可作为自托管用户的文件来源，先核对不同版本的导出格式 |
| [stats.fm](https://support.stats.fm/docs/import/spotify-import/) | 有导入 Spotify 数据的指南 | 该指南只证明能导入。优先取原平台文件，避免同一份播放多次流转 |
| [YouTube Music](https://support.google.com/accounts/answer/14792019) | 官方提供歌单转移 | 歌单不包含逐次播放证据，本次未验证可区分音乐和普通视频的完整历史包 |

网易云音乐、QQ 音乐暂列待核实项。本轮未确认面向个人的完整逐次导出契约。排行、收藏、年度总结都不能据此反推每次播放时间。未将非公开接口列为产品依赖。

## Last.fm 已有历史的关键限制

- [方法文档](https://www.last.fm/api/show/user.getRecentTracks)中的 `from`、`to` 取 UTC 秒，默认每页 50，最多 200。方法需要 API key，方法级别不要求用户会话。排除 `nowplaying`，已提交记录取时间戳。响应没有保证提供原播放器、设备、实际播放时长或每次播放唯一 ID。Pano 发到 Last.fm 后，不能保证再从响应区分 Pano、Spotify 或 SpMusic。
- [API 条款](https://www.last.fm/api/tos)开头及第 2.8、3、4.1、4.3.4 条分别约束非提交用途的 Pro 资格、批量归档、许可范围及缓存。普通个人非商业许可要求临时存储和更新，默认总量上限 50 MB。即便低于上限，也不能据此建立永久档案。仅获得账号授权、只存聚合值或分多次下载都不能解决该问题。正式分发的应用还需确认许可覆盖范围。
- 对只存于 Last.fm 的过去记录，先核实平台能否向本人提供可长期离线使用的逐次副本，或申请明确覆盖批量读取、长期本机保存与离线汇总的许可。本次未确认通用官方导出文件格式或必然可取得副本。不要把第三方下载站当作授权依据。上线前重新核对条款。

## Last.fm → ListenBrainz → 本地的证据

对照 ListenBrainz 官方仓库同一版本的四个环节，结论是**技术路径成立，尚未用真实账户跑通**。

1. [文件导入页](https://github.com/metabrainz/listenbrainz-server/blob/22b3b0e3fe303571d284ab74fac890670b400e08/frontend/js/src/settings/import/ImportListens.tsx)把 Last.fm 用户指向连接服务。[连接组件](https://github.com/metabrainz/listenbrainz-server/blob/22b3b0e3fe303571d284ab74fac890670b400e08/frontend/js/src/settings/music-services/details/components/LFMMusicServicePermissions.tsx)提供用户名、可选起始时间、连接、同步状态和停用。要求账户有邮箱，Last.fm 最近收听信息可见。表单没有要求用户提交自己的 Last.fm API 密钥。
2. [后台导入器](https://github.com/metabrainz/listenbrainz-server/blob/22b3b0e3fe303571d284ab74fac890670b400e08/listenbrainz/listens_importer/lastfm.py)按上次时间或[系统最早日期](https://github.com/metabrainz/listenbrainz-server/blob/22b3b0e3fe303571d284ab74fac890670b400e08/listenbrainz/listenstore/__init__.py)（2002-10-01 UTC）请求，先处理旧页。将原始时间戳写入 `listened_at`，复制歌名、艺人、可用专辑及部分 MBID。缺歌名或艺人的条目可能跳过，正在播放单独处理。导入器标记说明迁移路径，无法识别原始播放器或恢复实听时长。
3. [导出实现](https://github.com/metabrainz/listenbrainz-server/blob/22b3b0e3fe303571d284ab74fac890670b400e08/listenbrainz/background/export.py)按用户和播放时间选取记录，没有排除 Last.fm 导入项。因此已成功入库的旧记录应出现在此后生成的对应年份 ZIP 中。此结论为源码推断，不能保证线上版本、上游授权、限流或个人记录完整性。
4. [MetaBrainz 数据集说明](https://metabrainz.org/datasets/postgres-dumps)列出了可下载的 ListenBrainz 数据集和 CC0 许可。迁移涉及向另一服务公开分享，用户需了解可见性及已发布副本难以收回的风险。官方连接器的存在不代表 SpMusic 取得独立批量抓取或再分发 Last.fm 数据的许可。

## 两条可验证的数据路径

**Pano 本地文件。** [固定版本的写入源码](https://github.com/kawaiiDango/pano-scrobbler/blob/b0da5df036fc1142c10d00b1586702f72ed5be67/composeApp/src/commonMain/kotlin/com/arn/scrobble/api/file/FileScrobblable.kt)显示，文件按事件追加，正在播放不写入，喜欢和取消喜欢也可入文件。只计 `event=scrobble`。时间用 `timeMs`，曲目取 `artist`、`track`、`album`。可选的 `mediaPlayerPackage`、`mediaPlayerName` 有助于识别来源应用，录音 MBID、ISRC 有助于匹配曲目。`durationMs` 来自曲目元数据，缺少实际收听分段。旧版 CSV 可能缺事件列，按明确版本识别，禁止按逗号简单切分。

**ListenBrainz。** [导出协议](https://listenbrainz.readthedocs.io/en/latest/users/api/export.html)使用本人的 Token。先查 `GET /1/export/list` 并复用合适任务，必要时 `POST /1/export/`，保存任务 ID，至少等 30 秒后开始退避轮询，完成后下载 ZIP。时间边界均包含，使用 UTC 整秒。只解析 `listens/<年>/<月>.jsonl` 的 `listened_at`、`track_metadata` 等必要字段，忽略反馈与置顶。按播放时间归年，不能用入库时间或文件名代替。[近期接口](https://listenbrainz.readthedocs.io/en/latest/users/api/core.html)适用于小区间和增量，单次只用一个时间游标，边界排除。整年使用导出任务，避免持续翻页遍历全库。
