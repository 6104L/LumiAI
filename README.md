<div align="center">

<img src="packages/web/public/icon-192.png" width="88" height="88" style="border-radius: 22px;" alt="LumiAI Logo" />

# LumiAI · 流光 AI 看板

**Privacy-First Multi-Platform AI Usage, Cost, Quota & Family/Team Dashboard**  
**隐私优先 · 18 大国内外 AI 全平台用量 / 花费 / 配额 / 共享组监控看板**

[![License: MIT](https://img.shields.io/badge/License-MIT-689f4e.svg)](LICENSE)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers%20%2B%20D1-F38020.svg)](https://workers.cloudflare.com/)
[![Docker Ready](https://img.shields.io/badge/Docker-Self--Hosted-2496ED.svg)](Dockerfile)
[![Vue 3 PWA](https://img.shields.io/badge/Frontend-Vue%203%20Liquid%20Glass%20PWA-42b883.svg)](packages/web)

</div>

---

## ✨ 核心特性 (Features)

- **18 大 AI 平台一站式监控**：覆盖 `Antigravity`、`Claude Code`、`Claude`、`Codex`、`ChatGPT`、`DeepSeek`、`Gemini`、`AI Studio`、`通义千问 (Qwen)`、`Kimi`、`智谱 GLM`、`豆包 (Seed)`、`MiniMax`、`腾讯混元`、`Grok`、`小米 MiMo`、`Mistral`、`文心一言`，并支持在面板内 **`+ 新模型`** 实时同步云端，厂家发新模型无需改代码。
- **Liquid Glass 液态玻璃双端 PWA**：日间 / 夜间自适应极光毛玻璃、全站自定义液态玻璃下拉组件（告别移动端原生弹窗）、手机可「添加到主屏幕」作为独立 App 使用。
- **自定义平台标签排序 & 智能整理**：支持拖拽 / `↑↓` 自由排序、一键置顶主栏或折叠到「更多 ▾」，内置 **✨ 按用量智能排序**，同步云端多设备一致。
- **零隐私泄露设计**：本地采集器与浏览器扩展**只读取纯数值 Token 与时间戳**，绝不上传任何对话正文、提示词、代码或官方登录凭据；文件导入（Google Takeout / ChatGPT / Claude / CSV）100% 在浏览器本地解析脱敏。
- **通用 API 余额自动托管池**：内置云端定时任务（Cron），支持 **DeepSeek / Kimi / 智谱 / OpenRouter / One-API 中转站** 每 30 分钟自动同步余额并将消耗差值记入对应成员统计。
- **严格管理员隔离的家庭 / 团队共享组**：普通成员（`Viewer Key`）仅能看全组汇总；只有管理员（`Admin Key`）可切换独立成员视角、查看多色 AI 占比柱状图与成本分摊，支持一行命令快速接入新设备。
- **双窗口配额 & 微信 / QQ 阈值预警**：支持 Antigravity **5 小时 + 本周双窗口**官方配额同步与消耗速率预测；内置 **PushPlus（微信）、Server酱（微信）、企业微信、Qmsg 酱（QQ）、飞书、钉钉、Telegram** 预警推送。
- **可选二次元主题背景**：支持为不同 AI 平台配置专属透明立绘与「全部平台」全员合照背景，右上角 `🎨` 一键开关。
- **按日回溯 & 每日用量明细**：顶部时间维度支持「按日」自由切换任意日期，右侧热力图卡片可一键切换「每日用量」柱状明细与日均统计，点击单日可下钻模型消耗并一键联动全局看板。

---

## 🚀 三种部署方式（国内免 VPN 友好 / Deployment）

| 部署方式 | 是否需要 VPN | 成本 | 推荐场景 |
| :--- | :--- | :--- | :--- |
| **1. Docker / NAS 一键自托管** | ❌ **无需 VPN** | ¥0（自有机/NAS/国内轻量云） | 国内用户、群晖/飞牛 NAS、无任何数据库读取限额 |
| **2. Cloudflare 免费云 + 自定义域名** | ❌ **无需 VPN**（免备案） | ¥0 服务器 + 便宜域名 | 24h 云端在线、手机外网随时打开 |
| **3. Cloudflare 免费云（默认域名）** | 仅国内需要 | ¥0 | 海外用户或常开代理的开发者 |

### 方式一：Docker 一键部署（推荐国内用户，0 VPN）

```bash
git clone https://github.com/6104L/LumiAI.git
cd LumiAI
# 编辑 docker-compose.yml 修改你的 ADMIN_KEY / VIEWER_KEY / AGY_DEFAULT_DEVICE_TOKEN
docker compose up -d
```
启动后浏览器访问 `http://127.0.0.1:3845`（或你的服务器/NAS 局域网 IP）。数据持久化在 `./data/agy-monitor.db`。

### 方式二：Cloudflare Workers + D1 免费云部署

```bash
npm install
cp wrangler.example.toml wrangler.toml

# 1. 创建免费 D1 数据库，并将返回的 database_id 填入 wrangler.toml
npx wrangler d1 create lumiai-db

# 2. 按顺序初始化表结构与性能索引
for f in migrations/*.sql; do
  npx wrangler d1 execute lumiai-db --remote --file="$f"
done

# 3. 设置生产密钥（强烈建议）
npx wrangler secret put ADMIN_KEY
npx wrangler secret put VIEWER_KEY
npx wrangler secret put DEFAULT_DEVICE_TOKEN

# 4. 构建并部署
npm run build
npx wrangler deploy
```

> **国内免 VPN 技巧**：在 Cloudflare 控制台进入 `Workers & Pages -> 你的项目 -> Settings -> Domains & Routes -> Add Custom Domain`，绑定任意托管在 Cloudflare 的自有域名（免备案），即可在国内 4G/5G/Wi-Fi 免 VPN 直连秒开。

### 方式三：本机 Node.js 直接启动

```bash
npm install
npm run build
ADMIN_KEY=your_admin_key npm run start:local
```

---

## 📡 数据采集接入方式 (Data Collection)

1. **编程 CLI 本地全自动后台采集（零凭据只读）**：
   - 自动扫描本机 **Antigravity** (`~/.gemini/antigravity/conversations/*.db` + `agy /usage` 双窗口)、**Claude Code** (`~/.claude/projects/*.jsonl`)、**Codex** (`~/.codex/sessions/*.jsonl`)、**DeepSeek Harness** (`~/.dsh/sessions/*.zstd`)。
   - 在网页「共享组中心 → 成员与设备」生成 Device Token 后，一键复制 PowerShell 配置命令即可写入 `~/.agy-monitor/config.json`，运行 `npm run collect` 即可后台静默增量同步。
2. **五合一网页端自动上报（Edge/Chrome 扩展 & 油猴脚本）**：
   - 加载 `packages/browser-extension/`（MV3 原生扩展）或安装 `packages/browser-reporter/agy-web-reporter.user.js`，点击右下角浮标填入你的 LumiAI 地址与 Device Token，自动统计 Gemini / AI Studio / Claude / ChatGPT / DeepSeek 网页端用量。
3. **万能智能拖放导入**：
   - 支持直接拖入 Google Takeout `.zip`、ChatGPT `conversations.json`、Claude 导出包及各平台 `.csv` 账单，纯本地计算字数并自动去重入库。
4. **云端 API 余额自动托管池**：
   - 在导入弹窗「🔑 API Key 自动同步」或「共享组中心 → API 余额池」填入只读 API Key，支持 DeepSeek、Kimi、智谱、OpenRouter 及任意 One-API 中转站每 30 分钟自动扣减记账。

---

## 🎨 自定义二创主题说明 & 版权声明 (Custom Mascot Themes)

- 你可以将自己的透明背景角色立绘（`.webp`）放入 `packages/web/public/themes/`（如 `gemini-girl.webp`、`gpt-dragon.webp`、`claude-girl.webp`、`deepseek-whale.webp`、`all-mascots-group.webp` 等），即可在「模型消耗」卡片自动按平台切换显示。
- **版权声明**：公开分发或开源二次发布时，请确保 `packages/web/public/themes/` 中仅包含你有权分发的原创图片或开源授权素材；若使用社区画师的二创作品（如 Bilibili 等社区同人立绘），请仅限个人非商业自用或先获得原作者授权。

---

## 📝 更新日志 (Changelog)

- **v1.1.0 (2026-11-28)**：新增顶部「按日」任意日期切换、右侧「热力图 / 每日用量」柱状明细列表与日均统计、单日明细一键跳转当日看板；修复「今日」精确匹配 `local_date = today`。
- **v1.0.0 (2026-11-27)**：LumiAI 首个开源版本发布（18 大 AI 平台、Liquid Glass PWA、通用 API 余额池、家庭共享组与微信/QQ 预警、Docker 免 VPN 自托管）。

完整变更记录请查看 [CHANGELOG.md](CHANGELOG.md)。

---

## 📄 License

[MIT](LICENSE)

## Mobile usage dashboard

The standalone mobile view uses Home, Statistics, Platforms and More. Tap a day for per-model details. Cache reads can be included or excluded. Price estimates are not payments. Missing provider quota and balance data stays unknown.

The Node server enables detailed metering. The optional Grok reporting adapter only reads existing local billing tables. No personal data, browser automation or provider credentials are required to build this version. Set AGY_WIND_STATE_DIR explicitly when using a custom state location. See [third-party notices](NOTICE.md).
