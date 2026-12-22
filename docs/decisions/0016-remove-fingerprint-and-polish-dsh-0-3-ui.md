# 0016 — 移除指纹检测、隐藏官方重试策略并修复 DSH 0.3 暗色主题与排版

状态：已接受

## 背景

1. **移除指纹检测**：模型指纹检测（ModelTrace）依赖包内 `assets/unified_bank.json` 与独立页签、宿主路由和运行队列，维护成本高且偏离插件核心定位。
2. **暗色主题回退亮色**：DSH 0.3 的 `design-platform.css` 不再定义 `--dsw-alias-bg-elevated`、`--dsw-alias-bg-tertiary`、`--dsw-alias-bg-quaternary`、`--dsw-alias-fill-tertiary`、`--dsw-alias-fill-quaternary`、`--dsw-alias-border-secondary` 等旧 token，导致浮层、开关轨道、余额胶囊与下拉框在暗色模式下落回亮色 fallback（`#ffffff` / `#eef0f4` / `#d7dae0`）。
3. **DSH 0.3 局部排版错位与重叠**：
   - `CustomProviderCard` 的 2 列 `.fieldPair` 与接管后的 2 列标签网格嵌套导致横向挤压重叠；
   - `.bre-key-managed` 网格被宿主 `.field` flex 规则覆盖，导致「API 密钥」标签与「自动探测」操作位错位；
   - 切换到非 OpenAI / Anthropic 协议（如 `Gemini API`）时，`API 地址` 失去 `data-bre-endpoint-field` 标记，而标题中仍嵌有「更多端点」按钮，退回 96px 左列网格后出现挤压换行与输入框错位；
   - 折叠模型行原生 `.modelGrip` 仍渲染六点图标，未与新的三条横线拖拽手柄统一；
   - 供应商编辑卡内官方 `RetryPolicyEditor`（「重试策略」）在剥离重试能力后仍占位显示。

## 决策

1. **移除指纹检测全栈**：删除 `src/fingerprint/*`、`src/client/FingerprintPane.tsx`、`fingerprint-client.ts`、`fingerprint-runner.ts`、`assets/unified_bank.json`、`assets/NOTICE.md`、宿主 `/dsh-model-think-level/fingerprint` 路由、相关样式/文案及测试；编辑器页签回归三个（供应商配置 / 模型配置 / 高级配置）。
2. **统一拖拽手柄为三条横线（宽 > 高）**：
   - 供应商行与密钥列表拖拽手柄（`row-drag.ts`、`KeyManager.tsx`）改为 `14×10` 三条圆角横线 SVG，容器为 `22×16`（移动端 `24×18`）。
   - 对 DSH 0.3 原生模型行 `.modelGrip` 通过纯 CSS 隐藏其六点 SVG，并用 `12×8` 三条横线 `::before` 伪元素替代，不干扰原生拖拽交互。
3. **修复暗色主题与 0.3 排版错位**：
   - 在 `styles.ts` 补齐 `--bre-ink-1`、`--bre-elevated`、`--bre-switch-knob` 及暗色变量覆盖，移除全部已失效的旧 `--dsw-alias-*` 引用。
   - 提升 `.bre-key-managed` 选择器优先级并固定 `grid-column: 1 / 2` 防止「API 密钥 / 自动探测」错位；为不含 `data-bre-endpoint-field` 但含 `[data-bre-endpoint-toggle]` 的地址字段（如 `Gemini API`）恢复纵向 flex 全宽排版；将 `.fieldPair` 改为单列、`.modelAdvanced` 改为 `grid-column: 1 / -1`、统一 `.editorFooterSticky` 背景。
4. **隐藏官方「重试策略」字段**：`editor-tabs.ts` 识别 `RetryPolicyEditor` 字段（`retryBody` / `retryFold` / `retry` aria-labelledby / `normal`+`always` 模式下拉）并标记 `data-bre-region="none"`（保留已有配置数据，插件退出时恢复原样）。

### 后续回归修正

- 字段选择器排除 `fieldLabel` 与 `fieldPair`：CSS 模块的 `_field` 前缀也匹配标签与字段组合，不能将它们误当成两列字段网格。
- 原生模型图标同时覆盖 `modelGrip` 与 `modelDragHandle`，不依赖它是否为 `modelEntry` 的直接子节点。
- 重试策略识别字段根节点，并在普通折叠分组分类前处理原生 retry 分组；即使折叠内容尚未渲染输入控件也能隐藏，卸载时恢复标记。

## 回归测试

全量 98 个测试文件、2000 条测试通过，TypeScript 无输出检查通过；另补充无输入控件的折叠重试分组及卸载恢复回归。样式静态模板校验通过。尚需在真实宿主中确认视觉排版。

## 影响

- 插件包体不再携带指纹库 JSON，编辑器页签与设置表单更聚焦简洁；
- 亮/暗双主题下所有自绘浮层、开关、胶囊与表单控件颜色一致；
- 供应商、模型、密钥三处拖拽手柄视觉完全统一为「三条横线（高 < 长）」；
- 「API 密钥 / 自动探测」、`Gemini API` 下的 `API 地址` 及新建供应商卡片不再发生错位或重叠。
