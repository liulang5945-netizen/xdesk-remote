<div align="center">

<img src="docs/assets/social-preview.png" alt="xdesk-remote" width="100%" />

**在电脑上实时查看并操控另一台电脑 —— WorkBuddy PC 端远控插件 & 独立控制台**

通过 xDesk 协议（云端会话分配 → 拉流签名 → WebRTC 视频 → DataChannel 键鼠协议）把「远程控制」的控制端从手机扩展到电脑。
两台电脑**不需要在同一局域网**，走云端加密中继；运行时**零 npm 第三方依赖**。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![CI](https://github.com/liulang5945-netizen/xdesk-remote/actions/workflows/ci.yml/badge.svg)](https://github.com/liulang5945-netizen/xdesk-remote/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/liulang5945-netizen/xdesk-remote?color=2b6aff)](https://github.com/liulang5945-netizen/xdesk-remote/releases)
![Node](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)
![Deps](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen)

[English README](README_EN.md) · [Releases 下载](https://github.com/liulang5945-netizen/xdesk-remote/releases) · [问题反馈](https://github.com/liulang5945-netizen/xdesk-remote/issues)

</div>

---

## 界面预览

| 设备主页（管理视图） | 远控会话（实时画面 + 顶部悬浮胶囊） | 控制中心抽屉 |
|---|---|---|
| ![设备主页](docs/assets/screenshot-home.png) | ![远控会话](docs/assets/screenshot-session.png) | ![控制中心](docs/assets/screenshot-drawer.png) |

> 截图来自内置演示模式（`?demo=1`，合成桌面画布与模拟设备，不含任何真实个人数据）。你也可以直接运行后在浏览器打开 `http://127.0.0.1:18790/?demo=1` 体验界面。

---

## 核心特性

- **PC → PC 实时远控**：选择目标电脑 → 「进入桌面」一键连接，WebRTC 拉取实时画面，`DataChannel(protobuf)` 下发 `windows_input.InputMessage` 鼠标/键盘指令。
- **一键自动配置，社区用户零手动填参**：
  - 自动读取本机 WorkBuddy 桌面端设备身份（`device-report`）并从已登录桌面端提取账号令牌（JWT）。
  - **JWT 过期预检 + 接口返回 401 自动重提并重试一次**，令牌过期无感续期。
  - 令牌只保存在本机配置文件（自动加 `0600` 权限），**永不返回给浏览器页面、永不写入项目仓库目录**。
  - 媒体网关留空时**自动 DNS 解析** `wbrtc.liveplay.myqcloud.com` 全部 IPv4 边缘节点，并以默认节点兜底；同时校验 `wbrtc.liveplay.myqcloud.com` 的 TLS SNI 证书。
  - 非 Windows 平台（或希望手动指定）可在面板「控制中心 → 设置」里一键粘贴 token 或配置网关 IP。
- **画质可调**：`流畅 720p30` / `均衡 1080p30` / `高清 1080p60` / `原画 2K60` 四档预设，分辨率与帧率直接写入 `urlsign` 签名拉流参数（服务端真实下发）；支持码率上限（SDP `b=AS`）与弱网快捷模式（自动持久化）。会话中切换画质可一键重连生效。
- **实时延迟与链路指标**：每秒 `getStats()` 采集 **RTT**、**链路延迟估算**、FPS、实时码率、实际分辨率、抖动、丢包率，悬浮窗与顶部胶囊同步显示。
- **全屏与缩放自由**：
  - 原生 Fullscreen API 不可用时（如内置预览 iframe 拦截 `requestFullscreen`）自动降级为沉浸全屏。
  - 支持「沉浸无栏」模式（隐藏 HUD 与提示条，鼠标移至顶部边缘唤出工具栏）。
  - 支持 50%–200% 缩放、适应窗口 / 铺满裁切 / 原始像素三种适配、`Ctrl+滚轮` 缩放（自动持久化）、鼠标中键拖拽平移。
  - 鼠标坐标按**实际渲染画面矩形**换算，消除黑边偏移，支持侧键（X1/X2）映射。
- **远控效率与稳定性增强（v1.3.0）**：
  - **系统组合键菜单**：顶部胶囊一键发送 `Win`、`Win+D`、`Alt+Tab`、`Ctrl+Shift+Esc`、`Win+R`、`Win+L`、`Alt+F4`、`PrintScreen`。
  - **快捷文本发送**：一键发送 ASCII 文本或命令到远端（自动跳过非 ASCII 并提示）。
  - **断线自动切换边缘节点重连**：媒体通道失败或持续中断时自动排除失败网关 IP 并重试（最多 2 次），也提供「立即重试」按钮。
  - **IME 与按键优化**：自动忽略中文输入法组合态（`isComposing` / `229`），修复标点 VK 映射；支持按需开启非修饰键长按连发（`Backspace` / 方向键等）。
- **防窥开关与声音开关**：支持发送 `controlSettingsMsg.privacyScreenEnabled`（防窥效果取决于被控端版本支持）以及远端声音开关。
- **三种运行形态**：
  1. **WorkBuddy 本地插件**（MCP 连接器 `xdesk` + 技能 `pc-remote`），助手可直接调 `xdesk_open_panel`。
  2. **独立控制台**（`node server/standalone.mjs`），不依赖插件机制即可在浏览器使用。
  3. **纯前端界面演示**（`?demo=1`），无需账号即可预览界面。

---

## 快速开始

### 前置条件

- **控制端电脑**：Node.js **18+**（Windows 自动提取令牌还需要本机 Python 3，`python` 在 PATH 中）。
- **两端账号与授权**：控制端与被控端都安装 WorkBuddy 桌面端并登录**同一账号**；被控端在「设置 → 设备连接」开启 **允许远程连接**（设备列表中 `xdeskViewFlag=1`）。同一台被控电脑同一时间只允许一路远控会话。

### 方式 A：一键安装为 WorkBuddy 插件（推荐）

1. 从 [Releases](https://github.com/liulang5945-netizen/xdesk-remote/releases) 下载 `xdesk-remote-x.y.z.zip` 并解压（或直接 `git clone` 本仓库）。
2. **Windows 用户直接双击 `install.cmd`**，或在终端运行：

   ```bash
   node scripts/setup.mjs --start
   ```

   脚本会自动完成三件事：
   - 把插件复制到 `~/.workbuddy/plugins/marketplaces/workbuddy-plugins-local/xdesk-remote`（**不会覆盖或复制任何已有 `config.json`**）；
   - 自动写入本地市场清单 `workbuddy-plugins-local/.codebuddy-plugin/marketplace.json`；
   - 从本机已登录的 WorkBuddy 桌面端提取令牌与设备 ID，写入插件数据目录 `~/.workbuddy/plugins/data/xdesk-remote-workbuddy-plugins-local/config.json`，并打开浏览器控制台。
3. 若想在 WorkBuddy 对话里直接由助手调用：重启 WorkBuddy 或刷新插件页 → 在插件市场找到 **XDesk 电脑远控** 安装/启用 → 让助手调用 `xdesk_open_panel`。

### 方式 B：独立运行控制台（不装插件）

```bash
git clone https://github.com/liulang5945-netizen/xdesk-remote.git
cd xdesk-remote
npm start
# 等价于：node server/standalone.mjs --open
```

打开终端输出的地址（默认 `http://127.0.0.1:18790/`）即可使用。独立运行时的配置文件写入 `~/.xdesk-remote/config.json`（在仓库目录之外，`git status` 永远干净）。

### 非 Windows 平台（macOS / Linux）如何配置令牌

自动进程内存提取目前仅支持 Windows。其他系统任选一种方式：

1. **面板手动粘贴**：打开面板 → 右上角齿轮「设置」→ 粘贴 Bearer Token → 「保存手动 Token」。
2. **环境变量**：`XDESK_TOKEN="<你的 token>" npm start`。
3. **配置文件**：在 `~/.xdesk-remote/config.json` 写入：

   ```json
   { "apiBase": "https://www.codebuddy.cn", "token": "<Bearer 令牌>" }
   ```

> 配置优先级：显式 `--config` / `XDESK_CONFIG`（完全独立文件）> 环境变量 `XDESK_TOKEN` > 插件数据目录 `config.json` > `~/.xdesk-remote/config.json` > 插件目录遗留 `config.json`（兼容旧版）。

---

## 使用与快捷键

| 快捷键 / 操作 | 作用 |
|---|---|
| 点击「进入桌面」 | 建立会话并拉取实时画面 |
| `Ctrl + Alt + F` | 全屏 / 退出全屏（不支持原生全屏的环境自动走沉浸全屏） |
| `Esc`（全屏时） | 退出全屏（非全屏时转发给被控端） |
| `Ctrl + Esc` / 顶部「暂停输入」 | 急停键鼠发送：立即释放远端所有按住的键和鼠标键后再暂停（防粘键） |
| `Shift + Esc` 或顶部「断开」 | 结束远控会话并返回主页 |
| `Ctrl + 滚轮` / 中键拖拽 | 缩放画面（50%–200%）/ 平移画面 |

**关于延迟数值的诚实口径**：
- **RTT**：本机到媒体边缘节点的真实往返时延（`candidate-pair.currentRoundTripTime`）。
- **链路延迟估算** = `RTT / 2 + 视频解码耗时 + 抖动缓冲延迟`，**不包含**被控端屏幕采集与编码时间（远端协议未回传采集时间戳，因此不冒充严格端到端延迟）。

---

## 常见问题排查（FAQ）

| 现象 | 原因与处理 |
|---|---|
| `no ready streamer` / `CONV_SYNC_4092` | 目标机被控组件未就绪。到目标电脑 WorkBuddy 桌面端「设置 → 设备连接」**关闭再开启**一次「允许远程连接」，不要高频重试。 |
| `pull URL parameter not owned` / `CONV_SYNC_4031` | 拉流签名 `deviceid` 不等于 `alloc` 的 `peerDeviceId`。本工具已自动取本机设备身份，**不要在设置里乱填 `defaultPeerDeviceId` 覆盖项**。 |
| 画面黑屏或 WebRTC `failed` | 当前网络出口到默认媒体边缘节点不可达。默认已开启 DNS 自动选路与断线自动切换边缘节点重连；如仍失败，到「控制中心 → 设置 → 媒体网关 IP」填入可达边缘节点 IP（多个用英文逗号分隔），保存后重连。 |
| 自动提取令牌失败 | 1) 确认本机 WorkBuddy 桌面端**已打开并登录**；2) 确认 `python --version` 可用（自动提取依赖 Python 3，零第三方库）；3) 使用「设置 → 手动粘贴 Token」。 |
| 黑屏、`0 fps` 但码率有值 | 拉流编码必须是浏览器可解的 H.264。本工具默认 `codec=1`（H.264）；若误改为 `codec=2` 会拉到非 H.264 流导致浏览器无法解码。 |
| `原画 2K60` 卡顿 | 对目标机编码性能和上行带宽要求高。切到「高清 1080p60」并把码率上限设为 15 Mbps，或弱网用 720p30 + 4 Mbps。 |

---

## 架构与目录

```mermaid
flowchart LR
  U["控制端浏览器<br/>web/index.html"] -- "HTTPS/JSON (127.0.0.1)" --> P["本地控制台服务<br/>server/panel.mjs"]
  A["autoconfig.mjs"] -- "本机只读提取 JWT/deviceId" --> P
  A --> G["scripts/get_token.py"]
  P -- "Bearer JWT" --> C["WorkBuddy Cloud<br/>pushtoken/alloc/urlsign/stop"]
  C -- "signedStreamUrl" --> U
  U -- "SDP offer (HTTP POST)" --> M["媒体网关<br/>/webrtc/v1/pullstream"]
  M -- "WebRTC SRTP 视频" --> U
  U <-- "DataChannel (protobuf)<br/>windows_input.InputMessage" --> H["被控端 WorkBuddy 桌面"]
```

```text
xdesk-remote/
├── .codebuddy-plugin/plugin.json   # WorkBuddy 插件清单（Agent Plugins 1.0.0 + ai.workbuddy 扩展）
├── mcp.json                        # 本地 stdio MCP 服务声明（node server/mcp.mjs）
├── server/
│   ├── version.mjs                 # 统一版本号来源（读取 package.json）
│   ├── protocol.mjs                # windows_input.InputMessage 编解码（Node / 浏览器同构）
│   ├── session.mjs                 # remotedesk 云端会话客户端 + DNS 选路/TLS 校验 + 401 自动刷新
│   ├── autoconfig.mjs              # 异步零配置令牌提取、按路径隔离的冷却锁与脱敏状态
│   ├── panel.mjs                   # 仅监听 127.0.0.1 的本地 HTTP 面板服务（含 CSRF/Host/Origin 防护）
│   ├── mcp.mjs                     # MCP stdio 服务（6 个 xdesk_* 工具，含路径校验与优雅退出）
│   └── standalone.mjs              # 独立面板启动器
├── web/
│   ├── index.html                  # 页面骨架（零构建、零外部 CDN 资源）
│   ├── styles.css                  # 界面与悬浮胶囊样式
│   ├── app.mjs                     # 主界面状态、自动重连、组合键与快捷文本交互
│   ├── input.mjs                   # VK/IME/坐标换算/组合键/ASCII 文本编码（同构纯函数）
│   ├── input-tracker.mjs           # 防粘键跟踪器（支持可选非修饰键连发）
│   ├── settings-store.mjs          # 持久化用户设置校验
│   ├── webrtc.mjs                  # SDP 码率上限与 getStats 指标计算
│   └── demo.mjs                    # 免账号演示模式合成桌面与数据
├── scripts/
│   ├── get_token.py                # Windows 只读提取桌面端身份与 JWT（双阶段私有堆扫描 + 分块重叠）
│   ├── setup.mjs                   # 一键安装到本地插件市场 + 自动配令牌
│   └── pack.mjs                    # 零依赖 ZIP 打包 + 通用密钥泄漏自检
├── skills/pc-remote/SKILL.md       # 插件配套技能说明
└── test/                           # node:test 单元测试（全合成数据）
```

### MCP 工具

| 工具 | 说明 |
|---|---|
| `xdesk_open_panel` | 启动并返回本地控制台 URL（优先 18790 端口，冲突时自动选空闲端口） |
| `xdesk_status` | 版本、配置路径、令牌就绪状态（含自动提取）、脱敏账号标识 |
| `xdesk_protocol_info` | `InputMessage` 字段号与鼠标/键盘/Jp 动作枚举 |
| `xdesk_encode_input` | 把动作 JSON 编码为 `InputMessage` 的 base64/hex |
| `xdesk_session_action` | 云端会话调试：`alloc` / `start` / `urlsign` / `stop` |
| `xdesk_cloud_request` | 带鉴权调用 `/console/as/...` 接口调试 |

---

## 安全与隐私设计

- 面板 HTTP 服务只绑定 `127.0.0.1`，并强制校验环回 `Host`、`Origin`、`Sec-Fetch-Site` 与 `POST Content-Type: application/json`，拦截跨站 CSRF 与 `no-cors` 简单请求；`apiBase` 默认仅允许 `codebuddy.cn` / `workbuddy.ai` / `myqcloud.com`（或本地联调地址，自定义域名需显式设 `XDESK_ALLOW_CUSTOM_API_BASE=1`）。
- 令牌只通过 `Authorization: Bearer` 请求头在后端使用，**API 响应绝不序列化原始 token、完整签名流 URL（`signedStreamUrl`）或 `pushToken`**（`/api/status` 与 `/api/remote/prepare` 只返回 `signed: true/false`）。
- 媒体网关直连边缘 IP 时仍以 `wbrtc.liveplay.myqcloud.com` 作为 TLS SNI，**默认开启证书校验**（仅在排障时允许设 `XDESK_INSECURE_GATEWAY_TLS=1`）。
- 自动提取脚本对本机桌面端进程只调用 `OpenProcess(PROCESS_VM_READ)` 读取内存匹配当前账号 JWT（优先扫描私有读写堆，跨块 4KB 重叠防截断），**不修改任何进程状态**；`defaultPeerDeviceId` 默认等于本机身份，不伪装其他设备。
- 仓库与 Release 包默认排除 `config.json`、`.env*`；CI 每次提交自动执行通用密钥正则扫描（JWT / GitHub token / 私钥块）。
- 请在 **Windows PowerShell** 以外的脚本环境下也勿将令牌写进命令历史；优先使用面板「设置」粘贴或环境变量。

## 免责声明与许可

- 本项目是**社区开源项目**，与 WorkBuddy / CodeBuddy 及网易 UU 远程官方均无隶属或背书关系。界面交互参考了现代远控软件的通用设计模式，代码与协议编解码独立实现。
- xDesk 协议相关字段基于客户端公开接口行为与实测整理，云端策略变动可能导致接口字段调整。
- **请仅连接你本人拥有或已获得明确授权的设备**。使用本项目造成的任何直接或间接后果由使用者自行承担。
- 采用 [MIT License](LICENSE) 开源。

如果这个项目对你有帮助，欢迎点一个 **⭐ Star** 或提交 Issue / PR 一起完善！
