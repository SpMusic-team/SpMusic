---
doc_id: "TEST-OPT-0018-CHROMIUM-SWITCHES-2026-11-20"
title: "Chromium 子系统开关的实测（第 29 轮）"
doc_type: "test"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-11-20"
updated: "2026-11-27"
source_documents:
  - "user request: 拉取并语义合并远程文档规范与本地研究和性能记录"
---
# Chromium 子系统开关的实测（第 29 轮）

## 动机

browser 进程约 33-40 MiB、utility 进程约 11-12 MiB 属于 WebView2 基础设施。
此前从未验证过应用侧参数能否压缩它们。

## 尝试

在 `additionalBrowserArgs` 中追加一组禁用后台子系统的开关：

```
--disable-features=...,CalculateNativeWinOcclusion,HardwareMediaKeyHandling
--disable-background-networking --disable-component-update --disable-domain-reliability
```

## 结果

| 角色 | 基线峰值 | 加开关后 | 变化 |
| --- | ---: | ---: | ---: |
| app | 92e6 | 104.2e6 | +12 |
| renderer | 99e6 | 109.1e6 | +10 |
| browser | 33e6 | 35.2e6 | +2 |
| gpu | 78e6 | 81.3e6 | +3 |
| 总峰 | 305.6e6 | 340.3e6 | **+35** |

**没有任何进程变小，app 和 renderer 各涨了 10-12e6。** 已回退。

## 注意的一个读数陷阱

单看某一次采样时 browser 进程读到 2.2e6，曾让我误以为该进程被大幅缩减。
但那是某一时刻的值；按峰值统计，browser 实际是 35.2e6，没有下降。
**判断任何进程的内存必须看峰值或统计量，不能看单点。**

## 结论

禁用后台网络与组件更新会让应用行为改变（同步替代异步），
反而增加主进程与渲染进程的负担。WebView2 基础设施的这几十 MiB 不可通过参数压缩。