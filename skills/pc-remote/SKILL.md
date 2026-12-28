---
name: pc-remote
description: 使用 XDesk 控制端插件（连接器 xdesk）用一台电脑实时查看并操作另一台电脑：打开本地控制台一键连接（WebRTC 画面 + 鼠标键盘直控）、查看 xDesk/windows_input 协议、调试 remotedesk 云端会话接口。典型说法：“远程控制另一台电脑”“连我工位那台电脑”“看一下 xdesk 插件状态”“把画面投到这台电脑上”。
---

# PC 远程控制（XDesk 控制端）

本技能依赖本地连接器 **xdesk**（MCP 服务 `xdesk-remote.xdesk`，随插件自带，无需额外授权）。

## 能力（v1.3.0）

- **看画面 + 直接操控**：`xdesk_open_panel` 打开本地控制台 → 选被控设备 → 一键连接。控制台用标准 WebRTC 拉官方媒体流（alloc → urlsign → 网关 `/webrtc/v1/pullstream`），并在 DataChannel(`protobuf`) 上完成 CONN_ID 握手后下发 `windows_input.InputMessage`（鼠标绝对坐标 / 键盘 VK / 滚轮），被控端 VHid 注入生效。
- **控制端身份全自动**：拉流签名的 `deviceid` 必须等于 `alloc` 的 `peerDeviceId`（控制端自己的设备 ID）。插件自动取本机桌面端身份（`~/.workbuddy/auth/workbuddy-desktop.device-report`），控制台「控制端设备 ID」留空即可，无需手填；只有伪装其他设备身份时才用 `config.defaultPeerDeviceId` 覆盖。用别的设备 ID 拉流会返回 `CONV_SYNC_4031 not owned`。
- 会话接口字段已实测：`pushtoken {deviceId}` → `alloc {deviceId, peerDeviceId, pushToken}` → `urlsign {deviceType:"local", streamUrl, connId}` → `stop {connId}`；`start {connId}` 为可选步骤。
- 已知约束：
  - 目标机被控端未运行时 alloc 返回 `no ready streamer`：请用户在目标电脑桌面端开关一次「允许远程连接」，不要重试。
  - 媒体边缘默认通过 DNS 自动解析全部 IPv4 节点（支持断线自动切换边缘节点重连）；pull 失败/ICE 不通时可在 `config.gatewayIps` 指定节点（如 `["223.95.57.197"]`）。
  - 面板内置系统组合键菜单（`Win`、`Win+D`、`Alt+Tab`、`Ctrl+Shift+Esc` 等）、快捷 ASCII 文本发送、沉浸无栏模式与可选非修饰键长按连发。
  - 链路是云端中继，两台 PC 不需要在同一网络。
- **令牌零配置自动获取**：连接器与面板会自动调用 `scripts/get_token.py` 从本机已登录的 WorkBuddy 桌面端提取账号 JWT 并写入插件数据目录（token 不返回给浏览器、不落项目目录）；JWT 过期或接口返回 401 时会自动重提并重试一次。
- 若自动配置失败（返回 `autoConfigError` 或“缺少会话令牌”）：先提示用户打开并登录本机 WorkBuddy 桌面端，再运行 `node scripts/setup.mjs`（或在面板「设置」点「一键自动配置」），不要反复重试。
- 面板仅监听 `127.0.0.1`，启用 `Host`/`Origin`/`Sec-Fetch-Site`/`Content-Type: application/json` 跨站防护，响应绝不泄露原始 token、`signedStreamUrl` 或 `pushToken`。

## 工具

| 工具 | 用途 |
|---|---|
| `xdesk_open_panel` | **首选**：启动并在浏览器打开本地控制台（127.0.0.1）：设备列表、一键连接、实时画面、鼠标键盘直控、全屏、结束会话 |
| `xdesk_status` | 查看版本、配置文件路径/是否存在、API 基址、是否已有令牌 |
| `xdesk_protocol_info` | 查看 InputMessage 字段号、鼠标/键盘/Jp 动作枚举 |
| `xdesk_encode_input` | 输入 `{"keyboardMsg":{...}}` 等结构，返回 InputMessage 的 base64/hex |
| `xdesk_session_action` | remotedesk 云端会话调试：pushtoken/alloc/start/urlsign/stop |
| `xdesk_cloud_request` | 带 `Authorization: Bearer <token>` 调 `/console/as/...`（GET/POST/PUT/DELETE） |

## 常用步骤

1. `xdesk_status` 确认令牌已就绪（工具内部已自动尝试提取）；若 `hasToken` 为 false，按上面指引请用户登录桌面端后一键重配。
2. **远控任务一律走 `xdesk_open_panel`**：让用户在页面里选设备、点「连接并显示画面」。不要用 `xdesk_session_action` 手工拼会话再自己发输入——控制台已经把流程与输入映射做完了。
3. 查在线设备：控制台页面「查询在线设备」，或 `xdesk_cloud_request` `GET /console/as/conversation-sync/devices/online`。
4. 发起远控/向另一台电脑发送输入前，先向用户确认目标设备。会话报错时把错误原文告诉用户并停止重试。
