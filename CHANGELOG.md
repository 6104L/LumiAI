# 更新日志 (Changelog)

本项目所有重要变更均记录于此文档。

## [v1.1.0] - 2026-11-28

### ✨ 新增 (Added)
- **顶部时间维度新增「按日」选项**：
  - 时间切换条扩展为 `今日` / `按日` / `近 7 天` / `近 30 天` / `全部`。
  - 选到「按日」时自动展开 Liquid Glass 日期选择栏，支持 `‹ 前一天` / `后一天 ›`、日历 `<input type="date">` 任意选日、`昨天` / `回今天` 快捷切换与星期提示。
  - 整个看板（总消耗、跨平台分布、模型明细、家庭组成员统计）均精准同步至选定日期全天数据。
- **右侧卡片新增「热力图 / 每日用量」双视图切换**：
  - 新增「每日用量」柱状明细列表，按日期倒序展示每天的 Token 与美金消耗，自动统计有记录天数与日均用量（跟随顶部 `Tokens / 美金` 指标）。
  - 支持「仅看有记录日期 / 显示近 30 天全部日期」一键切换。
  - 热力图与每日列表展开单日模型明细时，新增 **「看当日看板 →」** 快捷按钮，一键联动顶部全局看板。
- **后端单日精准查询接口**：
  - `/api/dashboard` 新增 `range=day&date=YYYY-MM-DD` 参数与独立缓存 Key，精确命中 `local_date` 复合索引，零额外 D1 读取负担。

### 🐛 修复 (Fixed)
- 修复「今日」维度查询条件由 `local_date >= today` 改为精确匹配 `local_date = today`，避免库中若存在异常未来时间戳记录被误计入当日统计。

---

## [v1.0.0] - 2026-11-27

### 🎉 首个开源版本 (Initial Open-Source Release)
- **18 大国内外 AI 平台监控**：覆盖 Antigravity、Claude Code、Claude、Codex、ChatGPT、DeepSeek、Gemini、AI Studio、Qwen、Kimi、智谱 GLM、豆包、MiniMax、腾讯混元、Grok、小米 MiMo、Mistral、文心一言。
- **Liquid Glass 液态玻璃双端 PWA**：日间/夜间自适应极光毛玻璃与自定义液态玻璃下拉组件。
- **自定义平台标签排序 & 智能整理**：拖拽排序、置顶/折叠、✨ 按用量智能排序并云端同步。
- **万能导入 & API 余额自动托管池**：支持本地文件零隐私解析导入与 DeepSeek / Kimi / 智谱 / OpenRouter / One-API 每 30 分钟 Cron 自动扣减记账。
- **家庭 / 团队共享组 & 微信/QQ 预警**：严格管理员隔离视角、成员多 AI 占比分段条、PushPlus / Server酱 / 企微 / Qmsg 酱 / 飞书 / 钉钉 / Telegram 阈值告警。
- **双窗口配额 & 性能优化**：Antigravity 5 小时 + 本周双窗口配额、D1 复合索引 + 30 秒内存缓存，提供 Docker / NAS 免 VPN 自托管与 Cloudflare Workers 部署方案。
