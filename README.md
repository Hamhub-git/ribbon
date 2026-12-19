# Ribbon · 丝带社区

> **在线体验 (GitHub Pages)**：https://hamhub-git.github.io/ribbon/ ｜ **隐私政策**：https://hamhub-git.github.io/ribbon/?page=privacy

面向 **X (Twitter)** 与 **Telegram** 社交推广打造的极速伪娘穿搭、妆教、Cosplay 与日常交流社区及加密即时通讯应用（严格 SFW）。

采用 **Rust + WebAssembly + Canvas 2D + IndexedDB**（Web / PWA / Telegram Mini App）与 **Rust + Tauri 2**（桌面端，**零 Electron**），浏览器运行时 **0 个第三方 UI 框架**。

---

## 核心特性

- **极速冷启动 & 零重排渲染**
  - **双 Wasm 拆分**：主线程仅流式加载零加密、零 `serde`、无 JS 导入的 `physics_wasm.wasm`（布局与 RK4 弹簧物理），`engine_wasm.wasm`（MTProto 2.0 + 密码学）完全隔离在后台 Web Worker 中；
  - 首屏内联关键 CSS、零阻塞外部字体/脚本 `@import`、`esbuild` 动态 `import()` 代码分割（推广卡与隐私中心按需懒加载）、Service Worker 对内容哈希资源 `cache-first` 秒开；
  - `ribbon-server` 支持预压缩 `.gz` 静态直出与 `ETag` / `304 Not Modified`；
  - 发现广场瀑布流（离屏卡片 LRU 缓存 + 换行文本缓存）、聊天气泡列表（增量测量缓存 + 零滚动 `shadowBlur`）、Telegram 式 4 色流动渐变壁纸（版本号跳过静止期 `putImageData`）全部在 **Canvas 2D** 上渲染。
- **Telegram 级隐私政策、Cookie/埋点告知与数据最小化**
  - **0 追踪 Cookie · 0 第三方埋点 SDK**：`document.cookie` 默认为空，全站启用 `Referrer-Policy: no-referrer` 与 `Permissions-Policy`；
  - 首次访问弹出非阻塞式底部告知条（「仅保留必要」一键可达，无暗黑模式诱导），内置实时本机存储审计（`document.cookie` / `localStorage` / `IndexedDB`）；
  - 可选本地性能诊断（`FCP` / `INP` / `Canvas 绘制耗时`）默认关闭，开启后仅留存内存、绝不上报；
  - 数据最小化开关：无痕隐私模式（RAM-Only 不落盘）、隐藏 1v1 列表预览、关闭页面自动清空 1v1 缓存、上传图片强制经 Canvas 重编码剥离 EXIF/GPS、默认 1v1 阅后即焚 TTL、本机历史自动保留期限（默认 30 天）、一键导出个人数据 JSON（不含密钥）与一键彻底抹除全部本地数据；
  - **纯匿名登录与注册（零实名）**：仅通过本地生成的 152-bit 随机熵 + SHA-256 校验位 Crockford Base32 恢复密钥（`RB-XXXX-…`）创建与登录账号，不收集手机号、邮箱或任何实名信息；支持随机昵称、密钥复制/下载备份、一次性会话（`sessionStorage`）与双模式退出（仅退出 / 退出并清除本机记录）；
  - **高定画报美学与多样化可调背景**：8 套杂志画报级 Canvas 2D 艺术封面（丝绸缎带、哥特玫瑰窗、高定百褶、水彩茶花、天体星轨、珍珠工艺、法式光栅与棱镜折射 + 纸质微噪点）、本地高对比衬线/无衬线混排刊头、双层有序发现顶栏与丝绒高光按钮体系；内置 **6 套氛围主题**（丝绒暗夜 / 奶油宣纸 / 樱雾晨光 / 月影鸢尾 / 青瓷薄荷 / 玫瑰香槟）+ **6 种可调 Canvas 背景样式**（微光极光 / 流光渐变 / 丝绸格纹 / 星屑微尘 / 蕾丝暗纹 / 纯色留白）+ 纹理强度与柔和压暗滑块 + 本地自定义背景图上传（自动剥离 EXIF/GPS），支持全局或仅聊天应用。
  - **独立设置页**：支持头像上传（离屏 Canvas `256×256` 居中裁剪并剥离 EXIF/GPS）与 8 种渐变底色、匿名昵称/Handle/简介（0/120 计数）、背景与视觉氛围工作室、恢复密钥显隐与备份、聊天设置（实时预览、字号 `13/14.5/16px`、气泡圆角 `12/18/22px`、动态渐变壁纸开关、Enter/Ctrl+Enter 发送、双击气泡点赞、紧凑间距）；
  - **截屏保护（「是否允许对方截图」）**：默认关闭（保护开启），支持全局默认与 1v1 单聊 E2EE 控制消息同步（`decryptedMessageActionSetScreenshot` / `decryptedMessageActionScreenshotTaken`）。**Tauri 2 桌面端**调用操作系统级窗口防截屏（`WDA_EXCLUDEFROMCAPTURE` / `NSWindowSharingNone`）；**Web 浏览器**受限于沙盒无法彻底拦截外部系统截屏或实体设备翻拍，提供禁右键/拖拽、打印隐藏、截屏快捷键闪隐告警、失焦遮罩与仅本机绘制的微水印；
  - 支持 `?page=privacy` 与服务端无 JS 可读 `/privacy` 路由（登录前亦可访问）。
- **自研 MTProto 2.0 + TL 二进制协议栈（纯 Rust）**
  - `mtproto-tl`：兼容 Telegram TL 规范的二进制序列化（小端序、IEEE CRC32 32-bit 构造器 ID、4 字节对齐 `bytes`/`string`、`Vector`）。
  - `mtproto-core`：PQ 质因数分解 + **2048-bit MODP Group 14 (RFC 3526)** DH 握手、SHA-256 `msg_key` / `aes_key` / `aes_iv` KDF v2、**AES-256-IGE** 加密、单调 64-bit `msg_id` / `seq_no`、Abridged / Intermediate 帧协议。
  - 全部加密与网络 I/O 隔离在独立 **Web Worker** 中（无后端时自动回退至 Worker 内嵌的同一份 Rust 环回中继，开箱即刻运行真实加解密）。
  - **制作者专属 MTProto 2.0 协议监视器**：普通用户端默认完全移除且在构建期由 `esbuild` 死代码剔除（0 字节下发）；仅在构建时注入 `RIBBON_CREATOR_KEY_HASH` 后，制作者可通过 `Ctrl+Shift+Alt+M` 或连续点击设置页底部版本号 7 次并输入口令解锁查看。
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
│   ├── physics-wasm/          # 主线程超轻量 Wasm（仅 layout-physics，零加密/serde/导入）
│   ├── engine-wasm/           # Worker 专用 Wasm（MTProto 2.0 + TL，裸 extern "C" FFI）
│   └── server/                # 原生 Rust 单端口 WebSocket MTProto 2.0 盲中继 + gzip/ETag + OG/privacy HTTP 服务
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

> **启用制作者专属协议监视器**（默认公开构建中已完全剔除，0 字节）：
> ```bash
> # 生成口令的 SHA-256 哈希（切勿将明文口令提交至仓库）
> node web/gen-creator-hash.mjs "你的高强度口令"
>
> # 本地构建（PowerShell）
> $env:RIBBON_CREATOR_KEY_HASH="<64位十六进制哈希>"; npm run build:web
>
> # GitHub Pages：在仓库 Settings -> Secrets and variables -> Actions 中新增
> # 名为 RIBBON_CREATOR_KEY_HASH 的 Secret 即可；自建服务端也可设置同名环境变量启用 POST /api/creator/verify。
> ```
> 解锁方式：在页面按 `Ctrl+Shift+Alt+M`，或在「设置」页底部连续点击版本号 7 次后输入口令（解锁状态仅存于内存，可随时点击「锁定并隐藏」）。
>
> **双标签页真实 E2EE 验证**：启动 `npm run dev:server` 后打开两个浏览器标签页访问 `http://127.0.0.1:8787`，在制作者协议监视器切换至 `Live WebSocket`，即可通过盲中继服务端完成两台客户端之间的实时 1v1 E2EE 通信。

---

## 安全说明

`mtproto-core` 是依据 Telegram MTProto 2.0 公开规范编写的**洁净室（clean-room）自研 Rust 实现**，连接的是本项目自有服务端（并非 Telegram 官方生产服务器），目前尚未经过第三方独立密码学审计。用于真实生产环境的敏感通信前，请先部署 TLS/WSS、轮换 `RIBBON_CLOUD_KEY` 环境变量并完成专业安全审计。

## License

MIT
