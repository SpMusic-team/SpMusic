---
doc_id: "ARCH-SEARCH-PANEL"
title: "聚合搜索的焦点与本地记录"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-21"
updated: "2026-12-21"
source_documents:
  - "src/features/player/components/SearchPanel.tsx"
  - "src/features/player/model/searchKeyboardNavigation.ts"
  - "src/features/player/model/searchQueryStorage.ts"
  - "src/features/player/model/searchHistoryStorage.ts"
---

# 聚合搜索的焦点与本地记录

打开搜索或从首项向上返回时，输入框获得焦点并全选。上下键按搜索项目顺序移动，长按可连续移动。聚合搜索面板负责把目标滚入可见区，并在虚拟列表挂载目标后恢复焦点。输入法组词期间不把回车当成提交搜索词。

## 本地存储

搜索面板在当前 WebView 的 localStorage 中分别保存输入和历史。分类偏好沿用原键。读取失败或格式错误时使用空值，写入失败时仍可在当前面板中搜索。

|键|JSON 值|更新规则|
|---|---|---|
| `spmusic.search.query.v1` | 字符串 | 随输入更新，纯空白记为空串。再次打开时恢复。 |
| `spmusic.search.history.v1` | 字符串数组 | 最近使用的在前，去除首尾空白并忽略大小写去重，最多 50 条。 |

搜索面板打开时，非空输入停留一秒后加入历史。回车、使用搜索结果、关闭搜索或清空输入也可提交当前非空词。清空输入不删除历史，删除单条或清除历史不修改当前输入。若要同时清除两者，先清空输入，再清除搜索记录。
