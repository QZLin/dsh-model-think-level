# 0015 — 移除插件内置重试/恢复机制并适配 DSH 0.3 模型页 DOM

状态：已接受

## 背景

一方面，插件过去在请求层和会话层积累了三套重试/恢复逻辑：**自动继续**（回合中断后自动发送「继续」）、**旧话题恢复**（跨资源 Responses 历史句柄剥离重放）以及**多密钥失败自动换密钥重试与冷却**。随着 DSH 0.3 官方供应商配置已原生提供完善的 `retryPolicy`（模式、次数、退避参数、错误码白名单）且生态中已有专门的重试插件，本插件继续叠加热路径重试不仅与官方重试策略耦合、放大排障复杂度，也偏离了「模型思考等级、多模态与多密钥按模型分流」的核心职责。

另一方面，DSH 从 0.2.x 升级到 0.3.x 后，`@deepseek-ai/dsh-client-ui-settings-models` 重构了供应商编辑卡与模型列表的组件结构：

1. **折叠容器由 `<details class="...customized">` 改为 `FoldSection`（`<section class="...fold"> > .foldHead + .foldBody[hidden]`）**：模型目录与高级设置各自独立为 `FoldSection`，且高级设置默认 `hidden = true`，导致旧版 `editor-tabs` 无法识别模型分区、无法展开被隐藏的供应商字段（显示名称、API 地址、API 协议、重试策略），「自动获取思考等级」按钮也因找不到 `modelCatalog` / `modelListHead` 而消失。
2. **已保存密钥的 `ApiKeyInput` 默认渲染只读 `<div class="...keyDisplay">`**（点击「更换」前不存在 `<input type="password">`）：`key-manager` 与 `editor-tabs` 仅凭 `input[type="password"]` 识别密钥字段，导致已配置供应商打开编辑卡时多密钥列表完全不挂载，只读掩码块亦未被 `.bre-key-managed` 收起。
3. **模型行默认折叠为摘要按钮 `ModelRow`**（模型 ID 与显示名称渲染在 `.modelSummaryId` / `.modelSummaryName`，展开后才挂载 `<input aria-label="模型 ID 1">`）：`models-page-editor` 仅从 `input[aria-label]` 读取模型 ID，导致折叠状态下无法识别模型行，「自动获取思考等级」在未展开模型行时失效。
4. **多处选择器与角色升级**：CSS Modules 类名带哈希（`jrmgQW_field` 而非裸 `.field`）、供应商显示名称键改为 `customDisplayName`（「显示名称」，而 `modelName` 变为「模型名称」）、新建供应商模式切换器改用 `SegmentedControl`（`role="radiogroup"` / `role="radio"` + `aria-checked`）、模型行原生拖拽手柄类名改为 `modelGrip`。

## 决策

1. **全面移除三类重试与恢复功能**：
   - 移除**自动继续**：删除 `AutoContinueController`、`auto-continue-pref`、`auto-continue-rules`、`injection/auto-continue-*`，从「高级设置」浮层移除自动继续卡片，清理对应样式与中英文文案。
   - 移除**旧话题恢复**：删除 `history-compat.ts`、`history-compat-store.ts`、`HistoryCompatEditor.tsx` 及宿主 `/dsh-model-think-level/history-compat` 路由，从 `package.json` 的 `dsh.webdavSync.configFiles` 移除 `topic-recovery.json`，高级配置页签收敛为「请求头 + 请求伪装」。
   - 移除**多密钥失败换密钥重试与冷却**：删除 `key-route-core.ts` 中的 `shouldFailover`、`classifyFailure`、`cooldownFor`、`createRestStore` / `keyRest` 及 `headers-pi-ai.ts` 中的协议失败记忆（`servedWire` / `failedWire`）。保留多密钥管理、按模型范围与目录证据选密钥、按密钥钉选/自动匹配协议与多端点单次路由——每次请求选定排名第一的可用密钥后仅签名发送一次。
   - 先前关于旧话题恢复与自动继续的 ADR（0002 中 `topic-recovery.json` 部分、0005、0006、0008、0009、0011、0012）随功能移除归于废弃。

2. **适配 DSH 0.3 模型配置页 DOM 并保持向后兼容**：
   - `editor-tabs.ts`：识别含模型列表控件的 `section[class*="fold"]` 为 `models` 分区；深入高级设置 `section[class*="fold"] > [class*="foldBody"]` 逐项标记供应商字段；`forceGroupsOpen` / `restoreGroups` 同步展开并记忆 `.foldBody[hidden]`，同时跳过 `RetryPolicyEditor` 内部的 `details[class*="retryFold"]` 以保留其独立折叠交互。
   - `key-manager.ts` & `editor-tabs.ts` & `styles.ts`：将 `[class*="keyDisplay"]` 纳入密钥字段判定，并在 `.bre-key-managed` 下隐藏只读 `keyDisplay`，确保已配置供应商打开即展示多密钥管理面板。
   - `models-page-editor.ts` & `models-page.ts`：新增 `rowModelIdOf` / `rowModelNameOf`，在折叠行无 `<input>` 时回退读取 `[class*="modelSummaryId"]:not([data-unnamed])` 与 `[class*="modelSummaryName"]`；优先从卡片 `[data-bre-provider]` / `data-bre-row-provider` 解析路由；新增 `providerName`（`customDisplayName`）标签锚点供供应商卡片重排使用。
   - `auto-effort-seat.ts`：支持在 0.3 `section[class*="fold"]` 的 `[class*="foldActions"]` 末尾挂载「自动获取思考等级」按钮。
   - `add-card.ts`、`model-order-drag.ts`、`styles.ts`：支持 `SegmentedControl`（`radiogroup` / `radio`）、`[class*="_field"]` 双栏表单网格（含 `.bre-protocol-cards` 与 `keyDisplay` 对齐）以及原生 `[class*="modelGrip"]` 退让。

3. **宿主版本基线收敛至 DSH 0.3.x**：
   - 将 `package.json` 的 `engines.dsh` 与 `@deepseek-ai/dsh-*` `peerDependencies` 统一收窄为 `^0.3.0-0`（涵盖 `0.3.0-alpha/rc` 及全部 `0.3.x` 正式版），`cordis` 与 `schemastery` peer 同步提升至 `^4.2.1` / `^3.20.0`，取代 0014 中保留旧版 0.1/0.2 宿主范围的声明。

## 影响

- 插件不再拦截错误响应重放请求，也不再在回合结束后自动注入「继续」消息；所有请求级重试统一由 DSH 官方供应商重试策略或独立重试插件接管。
- 在 DSH 0.3.x 上打开供应商编辑卡时，四页签切换、多密钥列表、API 协议卡片与多端点/余额输入、折叠模型行的批量「自动获取思考等级」、新建供应商卡片与官方重试策略折叠区均恢复正常显示与交互；`engines.dsh` 明确面向 DSH 0.3.x 宿主。
