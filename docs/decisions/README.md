# 决策记录

非平凡变更须新增或更新本目录中的 ADR，并与代码一起提交。文件名使用递增四位序号与 kebab-case 标题；记录包含背景、决策、影响，状态为已接受或已废弃。

## 索引

- [0001 — 模型显示状态的文件赢家与同步交接](0001-model-order-sync-handoff.md) — 已接受
- [0002 — 请求伪装与旧话题恢复跟着 dsh-webdav 走：文件改名与自声明](0002-syncable-request-camouflage-and-topic-recovery.md) — 部分已废弃（`camouflage.json` 同步继续有效；旧话题恢复与自动继续已由 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 移除）
- [0003 — 生图模型只从宿主实时设置派生，文件只保存偏好与诊断](0003-live-image-configuration-source.md) — 已接受；所有入口使用实时 descriptor，version 3 文件不再保存可执行模型目录
- [0004 — 发布正文从本地草稿改为随仓库提交](0004-release-notes-must-be-committed.md) — 已接受；移除 `.gitignore` 对 `.github/releases/` 的排除并提交既有正文，`release.yml` 发布前校验正文，去掉 `--generate-notes` 回退，补写历史走 `sync-release-notes.yml`
- [0005 — 旧话题恢复同时覆盖拆开的 `fc_`/`rs_` 项对](0005-history-recovery-covers-split-item-pairs.md) — 已废弃（随 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 移除旧话题恢复）
- [0006 — 自动继续的状态行改版与后台链条](0006-auto-continue-chip-and-background-chain.md) — 已废弃（随 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 移除自动继续）
- [0007 — 会话页两条轮询的「无事可做」快路径](0007-dom-poll-cost-guards.md) — 部分已废弃（失败详情 `decorate()` 快路径继续有效；自动继续 chip 部分随 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 移除）
- [0008 — 自动继续显式持有会话引用，后台巡检不依赖当前页面](0008-auto-continue-owns-session-references.md) — 已废弃（随 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 移除自动继续）
- [0009 — 自动继续与供应商重试分层、限额与隐藏入口](0009-auto-continue-retry-boundaries.md) — 已废弃（随 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 移除自动继续）
- [0010 — 切换 Wire 协议时协议专属 compat 随同一次写入自动清理](0010-protocol-switch-compat-cleanup-in-write.md) — 已接受；在 `ctx.remote.settings` 上加可拆卸写 seam，把 `stripForeignCompat` 并入卡片自己那次 mutate，避免内核 `resolveModelCompat` 在保存时拒绝整条路由
- [0011 — 自动继续的累计时限不跨会话恢复复活](0011-auto-continue-duration-restore.md) — 已废弃（随 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 移除自动继续）
- [0012 — 自动继续不观察、不改写官方重试](0012-auto-continue-ignores-official-retry.md) — 已废弃（随 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 移除自动继续）

- [0013 — 密钥启停、顺序与目录证据分离](0013-key-state-order-and-catalog-evidence.md) — 已接受；空池拒绝原签名、余额过滤启停、范围不插队、目录零交集不自动关闭、密钥拖动与键盘排序
- [0014 — DeepSeek Harness 0.3.0-rc.2 兼容性](0014-deepseek-harness-0-3-0-rc-2-compatibility.md) — 部分已取代（统一使用 pnpm 继续有效；旧版 0.1/0.2 宿主范围声明已由 [0015](0015-remove-retries-and-dsh-0-3-models-page-ui.md) 收敛为 `^0.3.0-0`）
- [0015 — 移除插件内置重试/恢复机制并适配 DSH 0.3 模型页 DOM](0015-remove-retries-and-dsh-0-3-models-page-ui.md) — 已接受；移除自动继续、旧话题恢复与多密钥失败换密钥重试/冷却；适配 DSH 0.3 `FoldSection`、只读 `ApiKeyInput`、折叠 `ModelRow`、`SegmentedControl` 与 `modelGrip`，并将 DSH 宿主版本要求收敛为 `^0.3.0-0`
- [0017 — 移除旧宿主会话选择兼容路径](0017-remove-legacy-session-selection.md) — 已接受；删除旧目录 current 分支，使用主视图绑定，保留启动期目录降级并精简重复集成测试
- [0016 — 移除指纹检测、隐藏官方重试策略并修复 DSH 0.3 暗色主题与排版](0016-remove-fingerprint-and-polish-dsh-0-3-ui.md) — 已接受；移除指纹检测全栈与页签；隐藏官方「重试策略」表单项；统一供应商/模型/密钥拖拽手柄为三条横线（高 < 长）；修复 DSH 0.3 暗色 token 与 API 密钥/自动探测、Gemini API 地址等排版错位
