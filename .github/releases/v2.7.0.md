# v2.7.0 — 移除内置重试/恢复功能，完整适配 DSH 0.3 模型配置页并收敛宿主版本基线至 0.3.x

本版本面向 DeepSeek Harness 0.3.x 用户：移除插件内叠加的三类重试与恢复机制（交由 DSH 0.3 原生供应商重试策略或独立重试插件处理），并修复 DSH 0.2.x 升级到 0.3.x 后模型配置页的 UI 与功能缺失。

## 破坏性变更与迁移

### 宿主版本要求调整为 DSH `^0.3.0-0` `package.json`

`engines.dsh` 与 `@deepseek-ai/dsh-*` peer 依赖统一收敛为 `^0.3.0-0`（覆盖 `0.3.0-alpha/rc` 及全部 `0.3.x` 正式版），不再声明支持 0.1.x / 0.2.x 旧版宿主；仍在使用 DSH 0.2.x 的用户请保持在 `v2.6.7` 或先升级 DSH。

### 移除自动继续、旧话题恢复与多密钥失败换密钥重试 `src/key-route-core.ts`、`src/headers-fetch.ts`、`src/headers-pi-ai.ts`、`src/client/ConfigPane.tsx`、`src/client/AdvancedPane.tsx`

- **自动继续（Auto-Continue）**：移除会话状态栏倒计时胶囊、「高级设置」浮层中的自动继续卡片及后台巡检发「继续」逻辑。需要跨轮次自动续跑的场景请改用专职重试插件（如 `dsh-auto-retry`）。
- **旧话题恢复（Topic Recovery）**：移除 `/dsh-model-think-level/history-compat` 路由、「高级配置」页签中的旧话题恢复开关以及 `dsh.webdavSync.configFiles` 中的 `topic-recovery.json`；高级配置页签收敛为「请求头 + 请求伪装」。
- **多密钥失败自动换密钥重试与冷却（Failover & Cooldown）**：移除请求 401/403/408/429/5xx 时的换密钥重放循环、密钥冷却池与协议失败记忆。**多密钥管理与按模型分流完整保留**：密钥启停、拖拽排序、模型范围、目录证据、按密钥指定/自动匹配协议及多端点地址保持不变，每次请求选定排名第一的可用密钥后仅签名发送一次；请求级重试统一遵循 DSH 官方供应商「重试策略」（`retryPolicy`）。

## 修复

### 适配 DSH 0.3 `FoldSection` 与分栏接管 `src/client/injection/editor-tabs.ts`、`src/client/styles.ts`

DSH 0.3 将供应商编辑卡的模型目录与高级设置重构为独立的 `<section class="...fold">`（`FoldSection`），且高级设置 `.foldBody` 默认 `hidden = true`，导致旧版基于 `<details class="...customized">` 的分栏器无法识别「模型配置」页签，也无法在「供应商配置」页签展示显示名称、API 地址、API 协议与官方重试策略。现在分栏器直接识别含模型列表的 `FoldSection` 为 `models` 分区，步入高级设置 `.foldBody` 逐项标记供应商字段并自动展开（退出时还原），同时保留 `RetryPolicyEditor` 内部退避参数 `details.retryFold` 的独立折叠状态。

### 适配已配置供应商的只读 `ApiKeyInput`（`keyDisplay`） `src/client/injection/key-manager.ts`、`src/client/injection/editor-tabs.ts`、`src/client/styles.ts`

DSH 0.3 对已保存凭据的供应商默认渲染只读 `<div class="...keyDisplay">`，在点击「更换」前不存在 `<input type="password">`，导致多密钥管理列表无法挂载。现在将 `keyDisplay` 纳入密钥字段识别并在接管后隐藏官方单密钥只读块，打开已配置供应商即可直接管理多把密钥。

### 修复「自动获取思考等级」按钮挂载与折叠模型行识别 `src/client/injection/auto-effort-seat.ts`、`src/client/injection/models-page-editor.ts`、`src/client/injection/models-page.ts`

DSH 0.3 模型目录头部动作区改为 `.foldHead > .foldActions`，且每个模型行默认折叠为 `ModelRow` 摘要按钮（`.modelSummaryId` / `.modelSummaryName`，未展开时不挂载 `<input aria-label="模型 ID">`）。现在「自动获取思考等级」按钮正确挂载至 `.foldActions` 内「获取可用模型」旁，并通过 `rowModelIdOf` / `rowModelNameOf` 从折叠摘要读取模型 ID 与名称（跳过 `data-unnamed` 空草稿），无需逐行展开即可一键批量适配思考等级与模态。

### 修复字段重排、新建供应商模式切换器与模型原生拖拽共存 `src/client/injection/add-card.ts`、`src/client/injection/model-order-drag.ts`、`src/client/styles.ts`

新增 `customDisplayName` 标签锚点恢复供应商字段顺序与双栏网格对齐（含 `.bre-protocol-cards`）；兼容 0.3 新建供应商的 `SegmentedControl`（`role="radiogroup"` / `role="radio"`）；识别 0.3 模型列表原生 `modelGrip` 拖拽手柄并主动退让，避免重复插入手柄。

## 回归测试

清理自动继续与旧话题恢复测试套件，更新 `tests/key-route-core.spec.ts`、`tests/key-route.spec.ts`、`tests/headers.spec.ts`、`tests/headers-pi-ai.spec.ts`、`tests/config-pane.spec.tsx` 为单次选密钥无重放契约；在 `tests/editor-tabs.spec.ts`、`tests/key-manager-field.spec.ts`、`tests/auto-effort-seat.spec.ts`、`tests/add-card.spec.ts`、`tests/model-order.spec.tsx`、`tests/injector.spec.ts` 新增 6 组 DSH 0.3 DOM 回归测试。全量 108 个测试文件 / 2169 条用例、`typecheck`、`build` 与 `check:package` 全部通过。

**Full Changelog**: https://github.com/GaoHu1997/dsh-model-think-level/compare/v2.6.7...v2.7.0
