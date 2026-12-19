# Ribbon · 丝带社区

> **在线体验 (GitHub Pages)**：https://hamhub-git.github.io/ribbon/

面向 **X (Twitter)** 与 **Telegram** 社交推广打造的极速伪娘穿搭、妆教、Cosplay 与日常交流社区及加密即时通讯应用（严格 SFW）。

采用 **Rust + WebAssembly + Canvas 2D + IndexedDB**（Web / PWA / Telegram Mini App）与 **Rust + Tauri 2**（桌面端，**零 Electron**），浏览器运行时 **0 个第三方 UI 框架**。

---

## 核心特性

- **极速冷启动 & 零重排渲染**
  - 首屏内联关键 CSS、零阻塞外部字体/脚本 `@import`、Service Worker 缓存秒开；
  - 发现广场瀑布流、聊天气泡列表、Telegram 式 4 色流动渐变壁纸、粒子特效与 E2EE 视觉指纹全部在 **Canvas 2D** 上渲染，布局与 **RK4 弹簧物理** 由零依赖 Rust `layout-physics` 编译为 Wasm 驱动，通过 `Float32Array` 零拷贝共享线性内存实现 60/120Hz 零掉帧。
- **自研 MTProto 2.0 + TL 二进制协议栈（纯 Rust）**
  - `mtproto-tl`：兼容 Telegram TL 规范的二进制序列化（小端序、IEEE CRC32 32-bit 构造器 ID、4 字节对齐 `bytes`/`string`、`Vector`）。
  - `mtproto-core`：PQ 质因数分解 + **2048-bit MODP Group 14 (RFC 3526)** DH 握手、SHA-256 `msg_key` / `aes_key` / `aes_iv` KDF v2、**AES-256-IGE** 加密、单调 64-bit `msg_id` / `seq_no`、Abridged / Intermediate 帧协议。
  - 全部加密与网络 I/O 隔离在独立 **Web Worker** 中（无后端时自动回退至 Worker 内嵌的同一份 Rust 环回中继，开箱即刻运行真实加解密）。
  - 内置 **MTProto 2.0 协议监视器**，实时查看 `OUT/IN` TL 报文、构造器 ID、`seq_no`、密文 Hex 与启动耗时。
- **云端加密 vs. 仅 1v1 私密聊天默认 E2EE**
  - **频道 / 群组 / 广场帖子**：外层 MTProto 2.0 传输加密 + 服务端 **AES-256-IGE + HMAC-SHA256** 云端静态加密（WAL 持久化），支持多端同步。
  - **1v1 私密聊天（默认端到端加密）**：独立内层 2048-bit DH 密钥交换 + 双层 AES-256-IGE 加密，服务端严格盲中继密文、明文绝不落云端；支持 **12×12 (288-bit) 视觉指纹核对**、**PFS 前向保密密钥轮换**（每 100 条自动或手动触发）与 **阅后即焚（TTL）**。
- **X / Telegram 社交裂变推广**
  - 一键导出 **1200×630 横版**（X / Telegram 卡片）与 **900×1125 竖版** 高清海报 PNG（含邀请矩阵与品牌标识）；
  - 个人推广名片编辑器、邀请码链接（`?invite=...` / `?post=...`）、一键 X Intent 与 Telegram 分享；
  - 内置 **Telegram Mini App (WebApp)** 轻量桥接（主题同步、触觉反馈、`start_param`）；
  - 原生 Rust 服务端提供 `/p/:id` 与 `/invite/:code` 动态 Open Graph / Twitter Card 预览页面。
- **Local-First & 乐观更新**
  - 主线程直接读写 **IndexedDB**，发消息与发帖零延迟乐观上屏（时钟 → 单勾 → 双勾），配合手写极简 FSM 状态机与 Outbox 队列自动同步。

---

## 目录结构

```text
├── schema/ribbon.tl           # TL Schema 声明
├── crates/
│   ├── mtproto-tl/            # TL 二进制编解码 + CRC32 构造器 ID
│   ├── mtproto-core/          # MTProto 2.0、AES-256-IGE、DH、云端加密、1v1 E2EE 与环回中继
│   ├── layout-physics/        # 0 依赖 Rust RK4 弹簧物理、惯性滚动、瀑布流/气泡布局与渐变壁纸
│   ├── engine-wasm/           # 裸 extern "C" FFI（无 wasm-bindgen 胶水）的 Wasm 桥接
│   └── server/                # 原生 Rust 单端口 WebSocket MTProto 2.0 盲中继 + OG/静态 HTTP 服务
├── src-tauri/                 # Rust + Tauri 2 桌面端壳层（兼容 Tauri Mobile）
└── web/                       # 0 运行时 npm 依赖的极速 Web / PWA / TMA 前端
```

---

## 快速开始

### 前置要求
- Rust（含 `wasm32-unknown-unknown` target：`rustup target add wasm32-unknown-unknown`）
- Node.js 20+（仅用于构建期 `esbuild` 与图标生成）
- （可选）桌面端打包：`cargo install tauri-cli --version "^2"`

### 构建与运行

```bash
# 1. 安装构建期 devDependencies（esbuild、typescript）
npm install

# 2. 编译 Rust/Wasm 引擎并打包极速 Web 产物（web/dist）
npm run build

# 3. 运行原生 Rust MTProto 2.0 中继 + Web 服务（默认 http://127.0.0.1:8787）
npm run dev:server

# 4. 运行 Rust 单元测试
npm run test:rust

# 5. 启动 Tauri 2 桌面端开发（可选）
cargo tauri dev
```

> **双标签页真实 E2EE 验证**：启动 `npm run dev:server` 后打开两个浏览器标签页访问 `http://127.0.0.1:8787`，在协议监视器切换至 `Live WebSocket`，即可通过盲中继服务端完成两台客户端之间的实时 1v1 E2EE 通信。

---

## 安全说明

`mtproto-core` 是依据 Telegram MTProto 2.0 公开规范编写的**洁净室（clean-room）自研 Rust 实现**，连接的是本项目自有服务端（并非 Telegram 官方生产服务器），目前尚未经过第三方独立密码学审计。用于真实生产环境的敏感通信前，请先部署 TLS/WSS、轮换 `RIBBON_CLOUD_KEY` 环境变量并完成专业安全审计。

## License

MIT
