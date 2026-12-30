---
doc_id: "ARCH-SYSTEM-TRAY-CLOSE-BEHAVIOR"
title: "系统托盘常驻、关闭行为与单实例契约"
doc_type: "architecture"
status: "active"
owner_agent: "lead"
version_scope: "project"
created: "2026-12-22"
updated: "2026-12-29"
source_documents:
  - "user request: 关闭窗口后常驻系统托盘（类似 QQ/微信），带设置项、基础播放控制菜单与单实例唤起"
  - "src-tauri/src/system_tray.rs"
  - "src-tauri/src/lib.rs"
  - "src/features/player/components/WindowCloseBehaviorSettingsField.tsx"
  - "src/features/player/hooks/useSystemTrayActions.ts"
---

# 系统托盘常驻、关闭行为与单实例契约

桌面端支持关闭主窗口后最小化到系统托盘并在后台继续播放音频，同时通过单实例机制避免重复启动多份进程。系统托盘、窗口关闭拦截与单实例所有权留在 Rust 后端；播放队列与切歌逻辑继续由前端音频状态机负责。

## 持久化配置

关闭行为配置保存在应用配置目录 `AppPaths::config_dir` 下的 `window-close-behavior.json`，与 `window-state.json`、`global-shortcuts.json` 同级。写入采用临时文件同步落盘后原子替换。

```json
{
  "closeBehavior": "minimizeToTray"
}
```

| 字段 | 取值 | 默认值与回退 |
| --- | --- | --- |
| `closeBehavior` | `"minimizeToTray"` \| `"exit"` | 文件不存在、不可读或内容非法时回退为 `"minimizeToTray"`，不阻塞应用启动。 |

## Tauri 命令与事件

### 命令

| 命令 | 入参 | 返回值 | 说明 |
| --- | --- | --- | --- |
| `tray_icon_set` | `{ style: "default" \| "light" \| "dark" }` | 无 | 切换内置托盘图标，托盘不可用时返回错误。 |
| `window_close_behavior_get` | 无 | `WindowCloseBehaviorSettings` | 读取当前持久化的关闭行为与系统托盘可用状态。 |
| `window_close_behavior_set` | `{ closeBehavior: "minimizeToTray" \| "exit" }` | `WindowCloseBehaviorSettings` | 原子保存关闭行为并立即作用于后续关闭事件。 |

`WindowCloseBehaviorSettings` 契约：

```ts
type WindowCloseBehavior = 'minimizeToTray' | 'exit'

type WindowCloseBehaviorSettings = {
  closeBehavior: WindowCloseBehavior
  trayAvailable: boolean
}
```

### 事件

托盘右键菜单触发播放控制时，后端向 `main` 窗口发送事件 `spmusic://tray-action`，负载为：

```ts
type SystemTrayAction = 'togglePlayback' | 'previous' | 'next' | 'restored'
// payload: { action: SystemTrayAction }
```

前端在 `PlayerShell` 中监听该事件并复用现有播放器控制：

- `restored`：由托盘重新显示隐藏或最小化的窗口时发送。启用托盘续播时只继续已暂停的当前歌曲。
- `togglePlayback`：仅在已有当前曲目时调用 `togglePlayback()`，避免无曲目时在隐藏窗口状态下弹出系统文件选择框。
- `previous` / `next`：调用与播放器一致的上一首 / 下一首逻辑，遵守当前队列、循环与随机播放状态。

## 窗口关闭与退出边界

1. **普通关闭（`WindowEvent::CloseRequested`）**：
   - 总是先在主窗口可见时保存窗口几何状态（`WindowStateTracker::save`）。
   - 当未处于显式退出流程、`trayAvailable == true` 且 `closeBehavior == "minimizeToTray"` 时，先隐藏主窗口（`window.hide()`）；隐藏成功后调用 `api.prevent_close()` 并更新托盘主窗口菜单项文案为「显示主窗口」。
   - 若系统托盘不可用（`trayAvailable == false`）或 `window.hide()` 失败，不拦截关闭，直接正常退出，防止产生无法唤回的后台残留进程。
2. **托盘退出**：
   - 点击托盘菜单「退出 SpMusic」时标记显式退出状态，仅在主窗口可见时保存几何状态，随后调用 `app.exit(0)`，触发 `RunEvent::Exit` 完成全局快捷键与封面缓存清理。

## 托盘交互与状态同步

- **托盘菜单项顺序**：
  1. `显示主窗口` / `隐藏主窗口`（随主窗口可见状态切换）
  2. 分隔线
  3. `播放` / `暂停`（后端在 `emit_state_changed` 时按 `AudioPlaybackPhase::Playing` 自动同步）
  4. `上一首`
  5. `下一首`
  6. 分隔线
  7. `退出 SpMusic`
- **托盘图标点击**：`show_menu_on_left_click(false)`。在支持左键点击回调的平台（Windows / macOS）左键单击托盘图标直接唤起并聚焦主窗口（若最小化则先还原）；在 Linux AppIndicator 环境下点击托盘图标由桌面环境弹出菜单，通过首项「显示主窗口 / 隐藏主窗口」操作。

## 单实例行为

- 桌面端通过 `tauri-plugin-single-instance` 作为首个插件注册单实例锁。
- 当已有实例运行（包括主窗口隐藏在系统托盘中）且用户再次启动 SpMusic 时，二次启动进程退出，已有实例在主线程唤起、取消最小化并聚焦 `main` 窗口，同时同步托盘菜单状态。
