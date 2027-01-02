# Changelog

本文件记录 `blycr/RP-Hub` 自独立干净历史建立以来的**全部历史版本**与**未来所有版本**的 Release Note（上游基线：[`STA1N156/RP-Hub`](https://github.com/STA1N156/RP-Hub)）。

> **发布规范（未来所有版本必须遵守）**：每条 Release Note 统一使用「破坏性变更（如有，置顶并附迁移步骤）→ 概述（Overview）→ 新增（Added）→ 改进（Improved）→ 修复（Fixed）」五段式结构；无内容的分类直接省略，不留空标题。

---

## [2.0.7-custom.8] - 2027-01-02

### 概述（Overview）
提升流式输出中途卡顿与尾部状态面板更新期间的可观测性，降低生成过程中的上下文预算重算开销，并为流尾 HTTP `200` SSE 异常帧增加严格容错兜底。

### 新增（Added）
- **流式停顿与尾部状态变量复用原生等待样式**：流式输出主文本暂停超过 `3` 秒时复用项目原生的 `.active-tool-waiting`（`.typing-indicator` 三点呼吸动画 + `<generation-timer>` 计时徽章）；主模型流式生成尾部 `<ui_template_updates>` 变量块期间复用原生 `<ui-template-pending>`（`分析中` 玻璃光泽卡片）并在对应面板位置占位，统一视觉语言。

### 改进（Improved）
- **流式生成期间缓存上下文预算估算**：`liveContextBudget` 在生成进行中复用同一角色的预算快照，避免每 `60ms` 流式分片触发全历史重算，待回复完成后统一刷新一次。
- **结构化 SSE 帧错误信息**：[api-utils.js](assets/js/api-utils.js) 解析流式 `data:` 错误帧时透传 `fromSseFrame`、HTTP 状态码与已接收正文标记，便于区分流前失败、流中途断连与流尾异常帧。

### 修复（Fixed）
- **流尾 HTTP `200` SSE 异常帧容错同步**：当主模型流式回复已完整输出非空正文与闭合 `</ui_template_updates>` 变量块、且服务端仅在流尾追加 HTTP `200` 异常帧（如部分中转站偶发的 `The model provider did not return a valid completion`）时，若本地变量解析校验通过，则保留完整正文、自动完成状态面板同步并提示警告；未收齐变量块或半途中断仍按报错保留现场。

---

## [2.0.7-custom.7] - 2027-01-02

### 概述（Overview）
聚焦多供应商兼容稳定性、上下文探测校准准确性、角色卡/UI 模板静态离线交付与小说页安全一致性修复，全面加固非标 OpenAI 兼容接口与长对话前后端体验。

### 新增（Added）
- **本地静态化 jQuery**：将 `jquery@3.7.1` 纳入 `devDependencies` 与 `assets/vendor/jquery.min.js`，角色卡与 UI 模板隔离 `srcdoc` iframe 改由同源静态路径加载，移除公共 CDN 依赖并纳入 `check:static` / 性能预算校验。
- **独立 `probedHardLimit` 上下文来源**：区分接口探测上限（`probed` /「接口探测」）与用户手动覆盖（`manual`），既优先采信实测上限，又支持反复点击「重测」刷新探测值而不锁死。

### 改进（Improved）
- **第三方供应商广泛兼容**：支持带版本号的 API 路径（如智谱 `/v4`、火山 `/v3`、Gemini `/v1beta/openai`）及其静态网关路由白名单；补齐裸数组模型列表与非标准错误包解析；按 `origin + pathname + model` 粒度缓存并自动降级接口拒收的 `stream_options`、`reasoning_effort` / `reasoning.effort` 与 `parallel_tool_calls` 字段。
- **宽容角色卡导入**：按文件实际内容（PNG Stealth / `tEXt`/`iTXt`/`zTXt` 与 JSON 标记字段）识别角色卡格式，不再受限于扩展名同时拦截非角色卡普通图片/无效 JSON。
- **流式总结与上下文 UI**：经典记忆摘要、UI 模板变量提取与小说书评统一跟随流式传输设置；聊天界面上下文预览对齐 5 轮批滞回计算；新增「上次探测」持久化摘要与「探测上限/计数」清晰文案；非 New-API 供应商的 `/api/log/token` 401/403/CORS 错误静默缓存避免重复刷屏。
- **小说页一致化**：`novel/index.html` 改为非阻塞字体加载、`data-cfasync="false"` 标记、支持裸数组模型列表、保留已选独立供应商、自动剥离模型 `<think>`/`<thinking>`/`<cot>` 思维链标签，并用页面 Toast 替代原生 `alert()`。

### 修复（Fixed）
- **修复免计费分词探测校准静默丢弃**：扩充 `TOKEN_PROBE_SAMPLE` 使其基础估算值稳定跨过最小样本门槛（`>= 150`），并将探测上限写入独立 `probedHardLimit` 字段，确保首次校准与「重测」均可持久化并生效。
- **修复 `novel/index.html` Markdown `v-html` 未消毒风险**：为小说正文、流式预览与书评输出接入本地 `DOMPurify.sanitize()` 清洗。
- **修复取消工坊重复卡导入后按钮卡死**：`WORKSHOP_IMPORT_AND_PLAY` 在用户取消重复导入确认弹窗时回传 `WORKSHOP_IMPORT_RESULT` 解锁工坊按钮状态。
- **修复流式响应伪装与 UI 模板提取边界**：兼容 `text/event-stream` 响应头包裹的整包 JSON/报错信息；扩展 `findLastFencedUiTemplateMatch` 跳过 `<think>` 标签内草稿且严格截断到 `</ui_template_updates>` 闭合处。
- **修复出站消息兼容性**：从发送给模型的 `messages` 中剔除部分严格接口（如 Adaption Labs）拒收的 `messages[].name` 字段（仅在本地上下文查看器保留）。

---

## [2.0.7-custom.6] - 2027-01-02

### 概述（Overview）
跟进上游 `STA1N156/RP-Hub` 提交 `1a51cdb`，将内置 `STA1N API` 默认地址与「获取API」链接切回 `https://cdn.sta1n.cn`，并保留对旧 `https://sta1n.ai` 配置的一次性无损迁移与识别兼容。

### 改进（Improved）
- 将 `assets/js/core-utils.js` 中 `defaultApiConfig.apiUrl` 与内置 `sta1n` 供应商地址切回 `https://cdn.sta1n.cn/v1`，将 `index.html` 中「获取API」链接切回 `https://cdn.sta1n.cn/keys`。
- 将 `assets/js/app.js` 的 `LEGACY_API_ORIGINS` 与 `migrateLegacyApiOrigins()` 调整为 `https://sta1n.ai` → `https://cdn.sta1n.cn` 一次性幂等迁移（仅重写精确 origin，不修改供应商 ID 与密钥映射），并在 `getApiProviderByUrl()` 未精确命中时兼容识别 `https://sta1n.ai/v1` 为内置 `sta1n`。
- 更新 `tests/upstream-compat.test.js` 覆盖迁移方向、域名防误匹配、幂等性与 `getApiProviderByUrl()` 兼容断言。

---

## [2.0.7-custom.5] - 2026-12-21

### 概述（Overview）
为聊天底部悬浮输入框（`.input-island`）新增下滑自动隐藏、上滑或触底自动复显的阅读增强交互，并在快捷面板提供开关，兼顾大视野阅读与随时回复的手感。

### 新增（Added）
- 新增 `evaluateInputAutoHideScroll()` 滚动状态机（[runtime-services.js](assets/js/runtime-services.js)）与快捷面板「下滑隐藏输入框」开关（`settings.autoHideInputOnScroll`，默认开启）：
  - 向下累计滚动 `≥ 48px` 时，`.input-island` 以纯 GPU `transform` + `opacity` 柔和沉底淡出并完全放行下方点击（`pointer-events: none` + `inert`），隐藏态不留额外遮挡控件。
  - 向上累计滚动 `≥ 28px` 或滚动接近底部（距底 `≤ 72px`）时自动优雅浮回，支持 `prefers-reduced-motion`。
  - 思考/生成中（保留中止按钮）、输入框聚焦/移动端软键盘弹出、存在草稿/待发图片/卡片交互指令、快捷面板或上下文预算弹窗打开、以及短对话/上滑加载历史锚点补偿时自动锁定不误隐藏。

---

## [2.0.7-custom.4] - 2026-12-21

### 概述（Overview）
系统性修复高交互角色卡（内嵌 `<iframe srcdoc>` 控制器、无 `<html>` 头直出 `<style>+<script>`、带深度范围 `minDepth`/`maxDepth` 显示正则及正则内 `{{user}}` 宏）在本地静态化与长对话渲染中的 6 项兼容性缺陷，并通过真实 `DOMPurify` 与多轮对话回归验证。

### 修复（Fixed）
- **修复 `DOMPurify 3.4.17` 默认 `SAFE_FOR_XML` 剥离角色卡 `iframe[srcdoc]`**：在 `assets/js/runtime-services.js` 的 `cleanConfig` 中显式设置 `SAFE_FOR_XML: false`，避免包含 `</style>`、`</script>`、`-->` 等闭合标记的 `<iframe srcdoc>` 控制器被静默清空，同时放行 `onchange`、`oninput`、`onsubmit` 表单事件属性。
- **修复显示正则忽略 `minDepth`/`maxDepth` 深度范围**：在 `index.html`、`assets/js/app.js` 与 `assets/js/runtime-services.js` 中补齐显示侧消息深度计算（`getMessageDisplayDepth`）与按需深度签名（`getDisplayRegexDepthKey`，普通无深度正则卡片 0 额外重渲染；历史楼层跨过阈值后自动切换轻量折叠视图并稳定缓存），同时修复 `normalizeImportedRegexScript` 对 `0` 值深度的空值判断。
- **修复无 `<html>` 头直出 `<style>+<div>+<script>` 的脚本失效与样式泄漏**：当开场白或正则直接以 `<style>`/`<div>`/`<script>` 开头并包含顶层 `<script>`（非 `iframe[srcdoc]` 控制器）时，统一交由隔离 `iframe` 执行，既保证脚本正常响应，又杜绝卡片全局 CSS（如 `body{...}`）污染宿主页面；同步移除 `renderLeadingHtmlDocument` 中 `replaceScriptedPanels` 对 `convertedMarkdown` 的多余门控。
- **修复单引号/多行 `iframe[srcdoc='<!DOCTYPE html>...']` 被误拆壳**：顶层 HTML 文档匹配与标签清理跳过 `srcdoc="..."`/`srcdoc='...'` 属性内部内容，避免把文本后附带的 `srcdoc` 控制器拦腰截断并二次套壳。
- **修复正则替换结果中的 `{{user}}` 未替换及单引号 `srcdoc` 遗漏**：显示正则与 Prompt 正则执行后补齐 `{{user}}` 宏替换，`replaceUserNamePlaceholderInHtml` 同步支持双引号与单引号 `srcdoc` 的双层实体转义。
- **修复大写 `.PNG` 后缀本地卡片导入判定**：`importCharacter` 对 `.png` 后缀改为大小写不敏感匹配。

---

## [2.0.7-custom.3] - 2026-12-21

### 破坏性变更（Breaking Changes）
- **世界书动态条目默认启用「前缀缓存保护」（运行时无损尾移）**：默认开启 `worldInfoSettings.prefixCacheGuard = true` 后，凡是**未勾选「始终常驻」**（关键词触发）或**触发概率 < 100%** 且位置设为 `最顶层` / `全局备注` / `角色设定前` / `角色设定后` / `助手消息顶部` / `按深度插入 (@D > 2)` 的世界书条目，在**发送给模型时**会自动路由至 `用户消息顶部`（最新一条用户消息开头），以防止关键词忽隐忽现反复击穿顶部系统提示词与长对话前缀 KV 缓存。**不修改角色卡原数据**；如需严格还原作者原始插入位置，可在「世界书 → 全局设置」中关闭「前缀缓存保护」。
- **经典总结记忆改为 5 轮（10 楼）批处理滞回替换**：在未超过模型上下文甜点线时，旧原文被总结记忆替换的边界不再每聊 1 轮就前移 1 轮，而是每累计满 **5 轮（10 楼）** 一次性推进（与二次合并的 5 轮节奏对齐）；超过甜点线触发收紧时会自动退回即时裁剪以保证上下文安全。期间最多会多保留 4 轮（8 楼）近期原文，以换取连续 4 轮的高前缀缓存命中率。

### 概述（Overview）
补齐长对话场景下世界书与经典记忆两条链路的前缀 KV 缓存保护，避免动态世界书跳变或记忆逐轮滑窗导致整段历史缓存失效与 Token 消耗飙升。

### 新增（Added）
- 在 `assets/js/data-services.js` 新增 `shouldRerouteWorldInfoForPrefixCache()` 与 `computeBatchedSummaryCandidateCount()`，覆盖动态世界书识别、运行时无损尾移及 5 轮批处理滞回计算。
- 在世界书「全局设置」面板新增「前缀缓存保护」开关与实时受保护条目计数徽章（持久化至 `worldinfo_settings.prefixCacheGuard`）。

### 改进（Improved）
- `memoryCitationEnabled`（正文记忆引用指令注入）与 `summaryCompressedBodyLength`（面板字数统计）同步对齐 5 轮批处理边界，避免上下文尚无总结记忆时提前改动 `messages[0]` 系统提示词。
- `injectContextMessages()` 对仅有 `user_top` 世界书而无历史用户消息的极端分支补充兜底消息追加，确保不丢失动态世界书内容。

---

## [2.0.7-custom.2] - 2026-12-21

### 概述（Overview）
为角色卡导入流程新增防重复导入检测与三选一决策弹窗，覆盖万相广场一键导入、本地 PNG/JSON 导入及工坊导入，支持无损原地更新原卡（含世界书、正则与 UI 模板）或显式另存新副本。

### 新增（Added）
- 新增 `<duplicate-import-modal>` 三选一弹窗组件与 `findDuplicateImportCharacter()` / `applyCharacterInPlaceUpdate()`：导入时优先按 `plazaId` 精确匹配、其次按角色名精确匹配已存在角色卡，提供「覆盖更新原卡（保留聊天与记忆）」「另存为新副本」「取消导入」三种选择。
- 覆盖更新原卡时保留 `uuid`、创建时间、聊天记录、剧情分支与记忆，完整同步设定、头像（无新头像时保留原头像）、世界书、正则脚本与 UI 模板；若原卡为当前对话角色则实时刷新运行时资源，落盘失败时原子回滚。

### 改进（Improved）
- 广场导入桥（`RPH_FORUM_IMPORT_CARD`）同步区分用户取消与原地更新结果，回传「已取消导入」或「角色名（已更新）」提示；工坊导入取消时静默结束不误报错。

---

## [2.0.7-custom.1] - 2026-12-20

### 概述（Overview）
同步上游 `STA1N156/RP-Hub` `2.0.7`（`639b130`）长对话性能与增量存储重构，并将内置万相广场地址切换至 `https://rphforum.sta1n.cn/`，同时完整保留所有定制能力（无限多供应商路由、OpenCode Go 会话隔离、上下文预算/滞回裁剪、工坊/小说桥接、无外部 CDN 本地静态交付，不引入明文云备份与远程更新心跳）。

### 新增（Added）
- 为聊天记录、经典总结记忆、Token 用量记录及小说书架引入 IndexedDB 分块增量写入（`prepareListSave`、`setStoredValues`、`saveUsageRecord`、`pauseWrites` 及书架 `version: 2` 按书存储），避免长对话每次保存序列化整份历史。
- 新增 `ChatMessageRow` 离屏测量占位、`v-memo` 细粒度缓存、`parseMessage` / `historyStyleCache` 解析缓存与 `forEachHistoryMessage` 分片异步遍历，显著降低超长对话滚动与发送前组装开销。
- 新增字号连续滑块与实时预览气泡（`fontSizeRange`），生图尺寸选择器支持比例可视化展示，聊天与菜单过渡动画统一优化。
- 新增 `assets/images/sta1n.png` 并移除已废弃的 `assets/js/presence.js`。

### 改进（Improved）
- 万相广场默认地址更新为 `https://rphforum.sta1n.cn/`（过渡期同时兼容原 `https://rphforum.zeabur.app` 来源握手）。
- 角色卡工坊与小说生成页（“墨韵 · 造梦”）同步上游 `2.0.7` 交互与无障碍优化（ESC / 点击外部关闭、章节定位过渡、TreeWalker 搜索高亮与加载失败保护提示），并保留工坊模型推理面板与小说页供应商实时同步。
- 统一启动角色恢复与手动切换流程（均走 `selectCharacter`），在存储读取失败或写回中断时阻止空白状态覆盖既有数据。

### 修复（Fixed）
- 修复对末尾用户消息点击重新生成时误删已完成上一轮总结记忆的问题。
- 修复 `imageGenKey` 恢复期间在全局数据未读完前提前触发写入的问题。

---

## [2.0.6-custom.10] - 2026-12-01

### 概述（Overview）
修复通过内嵌广场导入角色卡时，因广场展示标题附带星标/版本号/更新日期等后缀与 PNG 内嵌角色名不完全一致而丢失来源 ID 与更新时间戳绑定的问题。

### 修复（Fixed）
- 改进 `importCharacterData`（[assets/js/app.js](assets/js/app.js)）中的来源元数据关联匹配逻辑：对广场展示名与 PNG 内嵌名进行规范化比对，并在经来源与时效校验的广场直导路径（`fromSquare: true`）下准确保留来源绑定，同时继续严格限制本地文件导入不误用无关来源信息。

---

## [2.0.6-custom.9] - 2026-11-28

### 概述（Overview）
修复角色卡生成页面（工坊 `character/index.html`）无法同步显示和切换主界面已配置模型（含 3 个主模型槽位与直选当前主模型）的问题，并补齐生图模型与自定义画师串同步。

### 修复（Fixed）
- 修复主站 `syncSettingsToGenerator` 发送 `SYNC_SETTINGS` 时遗漏 `qualityModel`、`balancedModel`、`fastModel`、`imageModel` 与 `customImageArtists` 字段的问题。
- 修复工坊页仅从顶层字段读取下拉模型名称且未支持 `current` 当前主模型的问题：现优先从 `presets.{quality,balanced,fast}` 与 `currentModel` 同步所有已配置模型及供应商名称，顶部栏直接显示当前激活模型，下拉列表支持在直选主模型与 3 个预设槽位间自由切换。

---

## [2.0.6-custom.8] - 2026-11-28

### 概述（Overview）
修复角色卡生成页面（工坊 `character/index.html`）在 IndexedDB 存有空角色列表或异常索引时触发渲染崩溃导致完全白屏的问题，并加固工坊启动脚本顺序与防异步改写标记。

### 修复（Fixed）
- 修复角色卡工坊加载 `ai_chargen_characters` 为空数组（`"[]"`，例如跨设备云同步恢复空工坊后）或异常/越界索引时，将 `characters.value` 置空导致 `currentCharacter.value` 为 `undefined` 并抛出 `Cannot read properties of undefined (reading 'avatar')` 引起整页白屏的问题；现强制保底至少一张可编辑空白角色卡并对 `currentCharacter` / `worldInfo` / `regexScripts` / 头像 watcher 做防御性兜底。
- 修复工坊 `setupSyncListener()` 在 `options` 与 `api` 声明之前调用的初始化顺序隐患，避免父页面快速下发 `SYNC_SETTINGS` 时触发 TDZ 异常。
- 为工坊主内联 `<script>` 补全 `data-cfasync="false"`，防止边缘代理异步改写脚本顺序导致页面卡在 `v-cloak` 空白态。

---

## [2.0.6-custom.7] - 2026-11-27

### 概述（Overview）
面向长对话 Prompt Cache（KV 缓存）命中率与请求防空转做三项核心收口，并新增默认关闭的通用「严格格式守卫」可选预设：实现 UI 模板静态协议与动态变量快照分离、100%→85% 硬红线滞回批裁剪与单调锚点，以及 24 小时多协议探测冷却与协议复用。

### 新增（Added）
- 新增默认关闭的通用内置预设「严格格式守卫」（`strictFormatGuard`）：用于指令遵循偏弱的模型按需开启，明确隔离 XML 系统元数据与用户实际发言，并在长对话中维持角色卡人称与结构格式。
- 上下文预算面板新增「重测」快捷按钮：已探测过的模型默认 24 小时内复用缓存结论，需要跳过冷却全量刷新时可显式触发强制重测。

### 改进（Improved）
- **UI 模板动静分离保护前缀 KV 缓存**：主模型分析模式与独立分析模式的实时变量快照统一改为通过尾部 `<ui_template_state_context>` 只读块注入最新用户消息末尾（无用户消息分支自动安全回退顶部），顶部 `messages[0]` 仅保留跨轮不变的静态协议、schema 与基于初始变量的示例，消除每轮变量变动导致的整条前缀缓存 0% 命中问题。
- **硬红线滞回批裁剪与会话内单调锚点**：`enforceHardCapOnMessages` 升级为超过 `100%` 安全上限时一次性回落至 `85%` 水位并记录本分支单调截断锚点，预留约 `15%` 增长缓冲期以维持前缀冻结与高缓存命中；历史回档或切换更大上限模型时自动重置锚点。
- **多协议探测防空转与会话隔离**：探测请求不再携带当前对话分支 `sessionId`；24 小时内对 `passive_usage` 0 请求短路、对已命中计数协议仅直连复测该端点，并按供应商协议与模型特征优先排序，网关白名单模式下自动跳过不支持的子路径。

---

## [2.0.6-custom.6] - 2026-11-27

### 概述（Overview）
落地长对话保精度与保格式治理（第二期 2B）：新增近端角色卡格式守卫锚点、双阈值原文控窗与安全红线保护裁剪、结构化双轨记忆总结提示词，以及免计费多协议上限与 Token 计数探测。

### 新增（Added）
- 新增近端格式守卫锚点（`buildProximalFormatAnchor`）：长对话（≥ 8 轮或超出质量甜点线）时在 `<next_response>` 内自动注入紧凑的 `<format_anchor>`，守护角色卡专属正则格式、输出标记与 `<ui_template_updates>` 结构，防止长距离注意力衰减导致丢格式。
- 新增双阈值近期原文窗口（`computeEffectiveSummaryKeepFloors`）与安全红线保护（`enforceHardCapOnMessages`）：甜点区内不提前压缩，超甜点线时优先平滑切换为已有记忆摘要（至少保底 6 楼近期原文），逼近安全红线时省略最早中段历史并插入省略提示，避免 `400 context_length_exceeded` 卡死。
- 新增按需免计费多协议探测（`probeModelContextAndTokenizer` 与上下文面板内「探测上限/协议」按钮）：依次探测 `GET /models/{id}` 元数据与 `Responses /input_tokens`、`Anthropic /messages/count_tokens`、`Gemini :countTokens`，命中即刻完成精准校准并缓存协议模式，未命中则无感回退真实对话 `usage` 自动校准。
- 新增 `tests/phase2b-context-resilience.test.js` 行为回归测试。

### 改进（Improved）
- 升级经典单轮总结与 5 合 1 二次合并提示词为「`【硬事实】` + `【剧情】`」结构化双轨格式，合并时严格保留地点/衣着/物品归属、明确承诺与未解伏笔，避免无脑散文压缩损失创作精度。

---

## [2.0.6-custom.5] - 2026-11-27

### 概述（Overview）
新增面向现代大上下文模型（`128k / 256k / 500k / 1M / 2M`）的 API 实测自校准 Token 估算器、按模型独立的双水位线（质量甜点线与安全红线）配置，以及输入框顶部的实时绿/黄/红水位条与 5 层 Token 占比可视化面板。

### 新增（Added）
- 新增 API 实测自校准 Token 估算机制（`estimateTextBaseTokens`、`estimateMessagesBaseTokens`、`updateTokenCalibration`）：按中英文/JSON 权重估算并在每次真实聊天响应返回 `inputTokens` 后按 `(供应商 + 模型)` 维度通过滑动平均自动校准，无需引入笨重本地分词器。
- 新增按 `(providerId, modelId)` 独立的上下文硬上限与质量甜点线解析（三级来源：用户手动设置 ＞ `/v1/models` 接口元数据 ＞ 现代模型家族默认表，支持 `DeepSeek V4` 1M / 300k 甜点区等现代大模型）。
- 聊天输入区顶部新增可点击的实时上下文水位胶囊（绿/黄/红三态）与展开式监控配置面板：实时展示「设定与预设 / 世界书 / UI 模板变量 / 记忆摘要 / 近期原文」5 层占比，支持一键切换当前模型上限（`128k / 256k / 500k / 1M / 2M`）、甜点比例（`20% / 30% / 40% / 50%`）或自定义输入（如 `1M`、`300k`、`30w`）。
- 新增 `tests/context-budget.test.js` 行为回归测试。

### 改进（Improved）
- 删除自定义供应商时同步清理该供应商关联的 `modelContextBudgets` 与 `modelTokenCalibrations`，避免残留孤立配置键。

---

## [2.0.6-custom.4] - 2026-11-27

### 概述（Overview）
强化多轮会话下的 UI 模板变量更新韧性并消除历史变量块上下文膨胀：支持 JSON 容错修复与字段级部分采纳、失败保底面板渲染、不重发正文的自动/一键原地变量补算，以及历史 `<ui_template_updates>` 滑动裁剪与防纠错污染。

### 新增（Added）
- 新增 `repairUiTemplateJson` 与 `normalizeUiTemplateUpdateListLenient`，支持容错修复尾逗号、注释、夹杂闲聊文本、字符串内原始换行及末尾截断 JSON，支持安全标量转型与字段级部分采纳（不再因单个异常字段作废整块变量更新）。
- 聊天气泡与操作栏新增「仅补算变量 / 仅重新分析变量（不重发正文）」入口；主模型分析失败时自动触发 1 次轻量原地变量补算（按 `uiTemplateModel -> fastModel -> 主模型` 自动回退），正文保持原样不动。
- 新增 `tests/ui-template-resilience.test.js`，覆盖 JSON 容错修复、部分采纳、失败保底面板、防纠错污染及 Layer 0 历史变量块裁剪回归。

### 改进（Improved）
- 上下文组装（Layer 0 零损去噪）：主模型变量模式下仅保留最近 1 条合法助手消息的 `<ui_template_updates>` 作为格式示范，剥离更早轮次与所有失败残块，减少 Token 占用并避免旧变量 JSON 与最新状态快照冲突。
- 变量校验失败的纠错提示改为仅对紧邻当前请求的未修复消息单次临时注入，不再永久写入历史用户消息污染后续多轮上下文。

### 修复（Fixed）
- 修复主模型或副模型变量更新失败时直接跳过/排除 `uiTemplateBlocks` 导致会话中 UI 模板面板凭空消失的问题（改为始终沿用当前最新有效变量状态保底渲染面板）。

---

## [2.0.6-custom.3] - 2026-11-27

### 概述（Overview）
彻底修复隐藏态导入后 UI 模板 iframe 在移动端（尤其是 Firefox）塌陷或高度锁死、刷新/开启开关后开场白未补挂模板，以及正文开头 HTML 块与文风过滤导致的偶发性正文掉格式问题。

### 新增（Added）
- 新增 `tests/card-rendering.test.js`，覆盖 Firefox 隐藏态 `getComputedStyle === null` 测高恢复、`srcdoc` 人设名转义、文风过滤 Markdown 标记保护及会话恢复/视图切换生命周期回归。

### 修复（Fixed）
- 修复可执行 HTML / UI 模板 iframe 在 `display: none` 隐藏态下 `getComputedStyle()` 返回 `null` 抛错导致 `isUpdating` 永久锁死、以及 `<head>` 同步执行时 `document.body` 尚未创建导致 `ResizeObserver` 从未绑定的问题；新增隐藏态跳过、异常保护、`DOMContentLoaded` 补绑 `ResizeObserver`/`IntersectionObserver` 与切回 `chat` 视图强制重测高度。
- 修复刷新页面恢复会话（`onMounted`）或后续开启「变量 UI 模板」开关时未对开场白补挂初始 UI 模板面板的问题。
- 修复 `index.html` 直接对已序列化的 `<iframe srcdoc="...">` 执行原始 `{{user}}` 替换在人设名含引号或尖括号时破坏属性的问题（改用 `replaceUserNamePlaceholderInHtml` 进行双层安全转义）。
- 修复 `renderMarkdown` 在消息以 `<div>`/`<style>` 等 HTML 块标签开头且不含代码块围栏时整条跳过 Markdown 解析、导致后续正文段落与 Markdown 格式全部丢失的问题，改为仅对顶层裸文本/行内片段执行 Markdown 解析，同时保持纯 HTML 卡片原样不变。
- 修复 `filterBlockedStyleText` 删除命中句子/词组时吞掉行首 Markdown 块级前缀（`>`、`#`、列表符）或破坏成对加粗/删除线标记（`**`、`__`、`~~`）的问题。

---

## [2.0.6-custom.2] - 2026-11-25

### 概述（Overview）
修复清空聊天与初始开场白状态下 UI 模板面板缺失、主模型模板 ID 轻微拼写错误以及 OpenCode Go 会话与路径兼容问题，并补齐中英文文档与工程规范文件。

### 新增（Added）
- 新增 `CHANGELOG.md` 与 `.editorconfig`，补全 `.gitignore` 通用本地工具忽略规则。
- 新增 `tests/ui-template-reset.test.js`，覆盖清空聊天、切换角色/分支、初始开场白挂载与模板 ID 模糊恢复回归。

### 改进（Improved）
- `normalizeUiTemplateUpdateList` 支持对主模型输出中的轻微模板 ID 截断或拼写偏差进行无歧义恢复（精确匹配、大小写无关匹配、唯一模板名匹配及唯一 8 位 UUID 前/后缀匹配）。
- 重写精简 `README.md` 与 `README.en.md`，修正 `assets/vendor/tailwind.css` 路径并补全目录树，移除已退役模块说明。

### 修复（Fixed）
- 修复清空聊天、切换角色、新建/切换剧情分支或删除消息回到开场白时未自动挂载初始 UI 模板面板的问题（新增 `ensureInitialUiTemplateBlocks`）。
- 修复 `api-utils.js` 中 `withApiResponse` 未透传 `options.sessionId` 导致覆盖 OpenCode Go 会话头的问题，同时兼容 `/zen/go` 与省略 `/v1` 的 `/inference/go` 路径。

---

## [2.0.6-custom.1] - 2026-11-15

### 破坏性变更（Breaking Changes）
- **移除独立识图模型配置**（同步上游 `2.0.6`）：图片改由聊天主模型直接通过 `image_url` 多模态分片读取，旧独立识图模型选择器与识别缩略图入口不再保留。迁移方式：在模型设置中选择支持多模态的聊天主模型即可。
- **移除页面内置原生同步模块**：删除 `assets/js/rphub-sync-{native,snapshot,crypto,github}.js`（此前已停用加载）。跨设备加密同步统一由私有用户脚本负责。

### 概述（Overview）
适配上游 `2.0.6`（`9124647`），统一模型设置界面、迁移已下线的旧默认 API 域名，并将内部流程文档迁出公开仓库，同时补齐行为级回归测试与 CI 移动端验证环境。

### 新增（Added）
- 聊天主模型直接支持多模态图片消息（`image_url` 分片），自动 Gemini 输入混淆（`read_user_input`）自动跳过数组型图片消息。
- 启动时自动将已保存的旧 `cdn.sta1n.cn` 供应商地址一次性迁移至 `sta1n.ai`（保留原有供应商 ID 与密钥映射）。
- 新增 `tests/provider-and-bridges.test.js` 行为回归测试与公开仓库内部文档守卫测试。

### 改进（Improved）
- 模型设置统一收敛为单一列表（聊天主模型、记忆总结、记忆向量、变量分析）；密钥输入框未聚焦时不再预留按钮留白。
- 固定 GitHub Actions `Static product checks` 运行环境为 `ubuntu-24.04`，保证 Playwright Chromium 移动端冒烟测试稳定执行。
- 公开仓库仅保留产品代码与面向用户的产品文档，内部维护与交接文档移出公开树。

### 修复（Fixed）
- 仅对 OpenCode Go 网关目标转发 `x-opencode-session` 请求头，避免向其他供应商泄漏会话头。
- 修复自定义供应商清理边界、小说页父子窗口桥接与模型列表拉取超时处理，修复 `character/index.html` 在 `data-cfasync="false"` 下的脚本注入兼容性。

---

## [2.0.5-custom] - 2026-10-29

### 破坏性变更（Breaking Changes）
- **退役页面原生同步与网关设置卡片**：移除设置页中重复的“模型请求网关（可选）”和“加密跨设备同步（预览）”入口及公开脚本加载；未接入上游 2.0.4+ 的明文云备份。迁移方式：继续使用已安装用户脚本的加密同步与跨域代理，`gateway/` 仍作为独立可选 Worker 源码保留。

### 概述（Overview）
适配上游 `2.0.5`（`cd8f2a6`），将全部关键前端依赖本地静态化以消除移动端 CDN 白屏，新增 OpenCode Go 会话路由，并彻底修复已删除自定义供应商刷新复活问题。

### 新增（Added）
- 新增静态构建与门禁脚本（`scripts/build-static.mjs`、`scripts/check-static.mjs`、`tests/mobile-smoke.mjs`、`tests/performance-budget.test.js`），将 Vue、marked、DOMPurify、SortableJS、localForage 与编译后的 Tailwind CSS 锁定并提交至 `assets/vendor/`。
- 新增 `assets/js/boot.js` 页面启动看门狗：保持加载状态直至 Vue 挂载完成，失败或超时时提供重试与清理本站缓存恢复按钮。
- 新增 OpenCode Go 支持：按当前角色与剧情分支派生稳定 `x-opencode-session`，兼容 Chat Completions 与 Responses。

### 改进（Improved）
- 保留自动 Gemini 输入混淆（每次真实请求重新生成隐藏零宽前缀）、密钥复制与显示控件、长请求用量时长显示与聊天导入卡死修复。
- 显式声明站点 `favicon.svg`。

### 修复（Fixed）
- 彻底修复自定义供应商删除后刷新复活的问题：删除时同步清理列表、Key、协议、缓存模型及所有模型绑定；历史 `custom`/`custom2` 仅在明确被引用时一次性迁移并写入 `providerMigrationVersion: 2`，修复 `pruneDanglingProviderState` 提前访问后声明状态导致的异常。
- 嵌入小说页与工坊页改用精确同源校验的 `RPHUB_API_SETTINGS_UPDATED` 同步最新供应商配置。

---

## [2.0.3-custom] - 2026-10-15

### 概述（Overview）
适配上游 `2.0.3`（`0c1c044`），接入 Gemini 快捷面板输入混淆机制，同时保持多供应商、Responses/Embeddings 与广场桥接完整可用。

### 新增（Added）
- 接入 Gemini `read_user_input` 成对工具调用输入混淆，适配上游 `api-utils.js` 合并导出 `buildApiEndpoint` 与 `buildUserInputToolMessages`。

### 改进（Improved）
- 保持多供应商路由、Chat Completions / Responses / Embeddings 协议与广场主题握手兼容。

---

## [2.0.2-custom] - 2026-10-14

### 概述（Overview）
适配上游 `2.0.2`（`4fee1a9`），引入性能优化、记忆引用修正及工坊/小说页新面板，并保持全部自定义路由与协议扩展。

### 新增（Added）
- 接入样式过滤缓存、大头像 Blob URL、广场主题握手、角色卡工坊思考面板、小说书评团面板、移动端布局优化与差异预览。

### 修复（Fixed）
- 同步上游正文记忆引用条件修正，保留历史与压缩记忆编号一致性。

---

## [2.0.0-custom] - 2026-10-10

### 概述（Overview）
适配上游 `2.0.0` 大版本，在快捷面板中集成直接按「供应商 + 模型 ID」选模能力，保持多协议推理路由与工具调用兼容。

### 新增（Added）
- 聊天快捷面板支持直接选择供应商与模型（兼容同名模型隔离、搜索与手动输入模型 ID）。

### 改进（Improved）
- 排序模型列表前执行浅拷贝避免污染原始状态，保留向量模型供应商能力校验；不恢复已退役的全局字体设置。

---

## [1.9-clean-history] - 2026-09-25

### 破坏性变更（Breaking Changes）
- **独立干净历史建仓与正式域名切流**：`blycr/RP-Hub` 脱离旧 fork 网络，以独立根提交 `3dff0bf` 发布至 `rp.blycr.xyz`（通过 `CNAME` 与 GitHub Pages）；旧 fork 转私有并归档为 `blycr/RP-Hub-Legacy`。迁移方式：后续更新统一拉取本仓库 `main`，不再使用旧 fork 的 Sync fork 或自动上游合并工作流。

### 概述（Overview）
建立干净独立历史的公开定制站点仓库，基于上游 1.9 模块化客户端扩展无限自定义供应商、Responses/Embeddings 协议与官方广场一键导入支持。

### 新增（Added）
- 建立公开静态站点代码库、GitHub Pages 自定义域名 `CNAME`（`rp.blycr.xyz`）及独立可选的受控模型请求 Cloudflare Worker（`gateway/`）。
- 扩展上游 `assets/js/api-utils.js` 与 `assets/js/rphub-api-adapters.js`，支持无限自定义供应商、Chat Completions / Responses / OpenAI Embeddings 与原生工具调用续接。
- 接入受限 `origin`/`source` 校验的广场一键导入与 `plazaId` 来源记录，以及工坊/小说页安全配置桥接。
