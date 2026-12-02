# WeChat Mini Program Personal Client Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `miniprogram/` 新增个人使用的微信小程序，直连现有 Mobile Gateway，完成配对、工作区/会话、流式对话和 Agent 交互。

**Architecture:** Taro + React + TypeScript 编译为微信小程序。单个 legacy WebSocket 承载所有请求；独立纯 TypeScript 模块分别处理持久事件、临时流和 RPC，React 页面通过应用 Store 获取状态，不直接操作帧。凭据仅存本地，恢复时以新订阅快照为基线。

**Tech Stack:** Taro 4.3.3、React 19.3.1、TypeScript、Vitest、微信原生 `wx.connectSocket` / `wx.scanCode` / 本地存储。

**Spec:** `docs/superpowers/specs/2026-12-02-wechat-miniprogram-design.md`

## Global Constraints

- 仅新增 `miniprogram/` 和必要文档，不修改 KMP、iOS、Android 或 Gateway。
- 不引入中转后端、双 WebSocket、WebRTC、超范围管理功能或无效占位按钮。
- `dsh-mobile-v1` / 协议 3；使用 Gateway 已支持的 `dsh-pair.*`、`dsh-auth.*`、`dsh-device.*`、`dsh-device-name.*` 子协议。
- 严格校验 version 2 无 padding Base64URL 配对信息和过期时间；秘密不得进源码、测试值或日志。
- 历史持久事件按 `sessionId + seq` 合并，临时流按订阅和流身份校验；不自行合成缺失的 seq。
- 新会话、消息和交互写入不得在网络回执不明时自动重放；审批只允许 `allowed-once` / `rejected`。
- UI 参照仓库现有截图：深海蓝首页、玻璃卡片、克制的对话页；适配安全区、长文本和深浅主题。
- 所有 Git 提交必须等用户另行明确授权，计划中的提交步骤不表示已获授权。

## Review Focus

- 非法 Base64URL、过期配对、错误 WebSocket URL：在发送任何凭证前拒绝；由任务 1 的配对解析测试覆盖。
- 旧连接、旧订阅、revision/index 缺口、最终消息与流式内容交错：不得重复或串会话；由任务 2、3 的流状态测试覆盖。
- 旧 history/search/session-created 响应抵达已切换会话：不得覆盖当前选择；由任务 3、4 的请求关联测试覆盖。
- 消息含 HTML、脚本、长代码、未闭合围栏：只显示受控内容，不执行脚本且布局不溢出；由任务 5 的 Markdown 测试覆盖。
- 同 `rpcId` 重放、重复点击、其他端先回答、缺少选项的单选/多选/自定义答案：最多提交一次且结构合法；由任务 6 的交互 reducer 测试覆盖。

---

### Task 1: 小程序工程与配对协议

**Files:**
- Create: `miniprogram/package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `config/index.ts`, `project.config.json`, `src/app.{ts,tsx,config.ts,scss}`, `src/pages/pairing/index.{tsx,config.ts,scss}`
- Create: `miniprogram/src/gateway/pairing.ts`, `miniprogram/src/gateway/types.ts`, `miniprogram/src/platform/storage.ts`
- Test: `miniprogram/tests/pairing.test.ts`, `miniprogram/tests/storage.test.ts`

**Interfaces:**
- Produces: `parsePairingPayload(raw: string, nowMs: number): PairingPayload`，字段 `version/publicUrl/pairingCode/expiresAt/gatewayId?/gatewayName?/endpoints?`；`CredentialStore` 的 `load(): StoredConnection | null`、`save(connection)`、`clear()`；`getOrCreateInstallationId(): string`。
- `StoredConnection` 只含 `endpoint/token/gatewayId?/gatewayName?/deviceName`，安装 ID 独立保存。

- [ ] **Step 1: 写失败的配对与本地存储测试**
  覆盖严格 Base64URL 字符、无 padding、UTF-8、version 2、过期时间、ws/wss URL、空白/非法 pairingCode、endpoints 最多 16 项；Token 不进入字符串化错误。使用内存存储适配器验证安装 ID 稳定、Token 保存和清除。
- [ ] **Step 2: 运行测试确认失败**
  Run: `pnpm --dir miniprogram test -- pairing`；Expected: FAIL，模块尚不存在。
- [ ] **Step 3: 创建可构建的 Taro 工程并实现配对模块**
  使用独立 `miniprogram` pnpm 工程及项目内 npm 缓存，不改全局缓存权限。实现无第三方 Base64 假设的 UTF-8 Base64URL 解码、严格字段校验及平台存储适配。`project.config.json` 的 `appid` 使用 `touristappid`，构建产物和 `.env` 忽略。
- [ ] **Step 4: 实现配对页视觉与交互**
  深海蓝品牌页，提供 `wx.scanCode({onlyFromCamera:false})` 和手动粘贴；成功解析后才交由后续连接 Store，显示不泄露配对码的错误与连接状态。无凭证时不展示工作区。
- [ ] **Step 5: 验证**
  Run: `pnpm --dir miniprogram test -- pairing storage`、`pnpm --dir miniprogram run typecheck`、`pnpm --dir miniprogram run build:weapp`；Expected: 全部成功，`dist/` 含微信小程序产物。
- [ ] **Step 6: 提交（仅在用户明确授权后）**
  `feat(miniprogram): 添加小程序工程与设备配对`

### Task 2: 单 WebSocket 鉴权连接与请求关联

**Files:**
- Create: `miniprogram/src/gateway/connection.ts`, `miniprogram/src/gateway/requests.ts`, `miniprogram/src/platform/websocket.ts`
- Test: `miniprogram/tests/connection.test.ts`, `miniprogram/tests/requests.test.ts`

**Interfaces:**
- Consumes: Task 1 的 `PairingPayload`、`StoredConnection`、安装 ID。
- Produces: `GatewayConnection` 的 `pair(payload)`、`connectStored()`、`send(frame): boolean`、`close()`、`resume()`；订阅 `onFrame/onState` 返回取消函数。`ConnectionState = idle | connecting | paired | connected | reconnecting | failed | closed`。
- `createRequestId(prefix)` 返回安全唯一 ID；请求构造器覆盖 workspaces/sessions/search/session-create/history/subscribe/message/session-cancel/questions/approvals。

- [ ] **Step 1: 写失败的握手和生命周期测试**
  用可注入 Socket 替身断言 protocols 顺序、稳定设备 ID、Base64URL 设备名；配对后先保存 Token，鉴权 hello 后才 connected；不产生 `X-DSH-Channel`；覆盖 4004 停止重连、手动 close 不重连、有限退避和旧 Socket 回调隔离。
- [ ] **Step 2: 运行测试确认失败**
  Run: `pnpm --dir miniprogram test -- connection requests`；Expected: FAIL。
- [ ] **Step 3: 实现连接与请求构造**
  `wx.connectSocket` 通过适配器注入；仅发送 JSON 文本。连接代际递增，迟到 open/message/close 无效。`send` 仅在 connected 返回 true； pairing 阶段只允许内部 hello 流程，不向业务暴露发送。错误只展示安全文案，不记录原始帧。
- [ ] **Step 4: 写请求测试并实现**
  message 含 `images:[]`、`mode:"queue"`、`clientTimeZone:"Asia/Shanghai"` 和 requestId；history 带 view/maxMessages/maxBytes，分页时同时带 beforeSeq 和格式版本；subscribe 带 `assistantStream:true`。验证新建、停止、提问和审批的精确字段。
- [ ] **Step 5: 验证**
  Run: 上述测试及 `pnpm --dir miniprogram run typecheck`；Expected: PASS。
- [ ] **Step 6: 提交（仅在用户明确授权后）**
  `feat(miniprogram): 实现网关鉴权连接`

### Task 3: 历史归一化与独立流式状态机

**Files:**
- Create: `miniprogram/src/domain/events.ts`, `miniprogram/src/domain/conversation.ts`, `miniprogram/src/domain/assistant-stream.ts`
- Test: `miniprogram/tests/events.test.ts`, `miniprogram/tests/assistant-stream.test.ts`, `miniprogram/tests/conversation.test.ts`

**Interfaces:**
- Produces: `ConversationItem {id,kind:"user"|"assistant"|"reasoning"|"tool"|"status",title,text,turn?,isError?,epochSeconds}`；`mergePersistentEvent(record)`；`applyHistory(sessionId, requestId, frame)`；`acceptStreamFrame(frame)`。
- `ConversationStore` 暴露只读 `items/running/hasMore/historyFormatVersion/error` 与 `selectSession(sessionId)`；UI 不解析 RawSessionEvent。

- [ ] **Step 1: 写历史归一化失败测试**
  覆盖 user/message content text 块、assistant/message 文本/推理/toolCalls、tool/call 和 tool/result 的多种字段、字符串或对象 source/error、turn/start/end。验证按 seq 替换/插入而非重复，时间秒/毫秒归一，未知事件安全忽略。
- [ ] **Step 2: 写临时流失败测试**
  从 subscribed 建立订阅，从匹配 session-snapshot 安装 streamId/cursor/revision/nextIndex/activeAttempt；覆盖乱序订阅、stream 不匹配、revision 缺口、index 缺口、attempt 改变、重复 chunk、start/end/reset，以及 assistant/message 终结对应临时文本。
- [ ] **Step 3: 运行测试确认失败**
  Run: `pnpm --dir miniprogram test -- events conversation assistant-stream`；Expected: FAIL。
- [ ] **Step 4: 实现纯状态模块**
  参考 KMP `AssistantStreamState`，但仅实现首版 UI 所需文本、推理和工具记录。持久 seq 不推进给临时 chunk；快照恢复支持 `stream` 中普通 chunk 和 `text-chunks/reasoning-chunks/tool-call-chunks` 紧凑行。格式版本不符使缓存失效并重新订阅。
- [ ] **Step 5: 验证**
  Run: 上述测试及 typecheck；Expected: PASS，无“流文本 + 最终回复”重复项。
- [ ] **Step 6: 提交（仅在用户明确授权后）**
  `feat(miniprogram): 同步历史与流式回复`

### Task 4: 应用 Store 与工作区/会话页

**Files:**
- Create: `miniprogram/src/store/app-store.ts`, `miniprogram/src/domain/catalog.ts`
- Create: `miniprogram/src/pages/workspace/index.{tsx,config.ts,scss}`, `miniprogram/src/pages/conversation/index.{tsx,config.ts,scss}`, `miniprogram/src/components/OceanBackground.tsx`, `miniprogram/src/components/SessionList.tsx`
- Modify: `miniprogram/src/app.config.ts`, `miniprogram/src/pages/pairing/index.tsx`
- Test: `miniprogram/tests/catalog.test.ts`, `miniprogram/tests/app-store.test.ts`

**Interfaces:**
- Consumes: Tasks 1–3 的连接、请求、会话状态接口。
- Produces: React 外部 Store 的 `getSnapshot/subscribe`；操作 `pair/connectStored/selectWorkspace/selectSession/createSession/search/send/stop/logout`。
- `Workspace` 字段使用 `workspaceId/path/title/sessionIds`；`SessionSummary` 使用 `sessionId/updatedAt/running/blank/cwd/projections.values.title`。

- [ ] **Step 1: 写目录和 Store 失败测试**
  验证工作区筛选、归档隐藏、搜索 request 去抖/旧响应隔离、发送自动建会话后以 sent.sessionId 选择、显式 session-create 关联 requestId、断线草稿保留、切换会话时清空旧流。
- [ ] **Step 2: 运行测试确认失败**
  Run: `pnpm --dir miniprogram test -- catalog app-store`；Expected: FAIL。
- [ ] **Step 3: 实现 Store 与恢复顺序**
  hello 后请求 workspaces/sessions，并恢复当前会话 subscribe；匹配 snapshot 原子替换流基线，再请求 history。用 generation/sessionId/requestId 拒绝旧响应。发送或新建超时只标记未知并提示核对历史，不自动重发。搜索使用 Gateway `search`，空查询恢复目录。
- [ ] **Step 4: 实现工作区和会话页面**
  首页复刻品牌、当前工作区、会话搜索与列表；工作区 picker 和连接/退出面板。会话页含返回、标题、运行状态、加载更早、消息列表和底部输入。消息发送有本地 pending 状态，权威历史到达后去重；空态和错误态可操作。
- [ ] **Step 5: 验证**
  Run: 全量测试、typecheck、`pnpm --dir miniprogram run build:weapp`；Expected: 成功。
- [ ] **Step 6: 提交（仅在用户明确授权后）**
  `feat(miniprogram): 实现工作区与实时会话`

### Task 5: 安全 Markdown 与视觉完善

**Files:**
- Create: `miniprogram/src/components/MarkdownMessage.tsx`, `miniprogram/src/domain/markdown.ts`, `miniprogram/src/components/Composer.tsx`
- Modify: `miniprogram/src/pages/workspace/index.scss`, `miniprogram/src/pages/conversation/index.{tsx,scss}`, `miniprogram/src/app.scss`
- Test: `miniprogram/tests/markdown.test.ts`

**Interfaces:**
- Produces: `parseMarkdown(text): MarkdownBlock[]`，块类型仅 `paragraph/heading/list/quote/code`；inline 仅文本、粗体、斜体、行内代码；`MarkdownMessage` 将数据映射为受控 Taro 元素。

- [ ] **Step 1: 写失败的 Markdown 测试**
  覆盖标题、段落、列表、引用、粗体、行内代码、闭合和未闭合围栏、长无空格代码、HTML 原样文本、javascript URL 不生成链接；不能调用 rich-text HTML 或 eval。
- [ ] **Step 2: 运行测试确认失败**
  Run: `pnpm --dir miniprogram test -- markdown`；Expected: FAIL。
- [ ] **Step 3: 实现最小安全渲染器和输入组件**
  不执行消息内脚本/URL。代码块横向 scroll-view、可选择文本；流式文本保留原样，未完成围栏按可读文本降级。Composer 使用 textarea，空白禁止发送，运行中切换停止按钮，草稿保留。
- [ ] **Step 4: 校准响应式视觉**
  使用 WXSS 实现网格、径向渐变、粒子与半透明边框，不依赖 iOS 原生材质。使用 `env(safe-area-inset-*)`，长标题、长路径、长代码和大字号不遮挡操作；对话浅色/深色遵循本地偏好。
- [ ] **Step 5: 验证**
  Run: 全量测试、typecheck、生产构建；在微信开发者工具实际检查手机尺寸、深浅主题、长文本和输入区，记录无法执行的真机项。
- [ ] **Step 6: 提交（仅在用户明确授权后）**
  `feat(miniprogram): 完善消息渲染与移动端界面`

### Task 6: Human Question 与工具审批

**Files:**
- Create: `miniprogram/src/domain/interactions.ts`, `miniprogram/src/components/InteractionCards.tsx`
- Modify: `miniprogram/src/store/app-store.ts`, `miniprogram/src/pages/conversation/index.tsx`
- Test: `miniprogram/tests/interactions.test.ts`

**Interfaces:**
- Produces: `InteractionState` 的 pending questions/approvals/submitting/error；`answerQuestion(rpcId, answers)`、`cancelQuestion(rpcId)`、`respondApproval(rpcId, "allowed-once"|"rejected")`。
- 答案类型 `{id:string,selected:string[],custom?:string}`；取消问题需用户确认，审批按钮不推断未提供的命令或权限。

- [ ] **Step 1: 写交互失败测试**
  覆盖 replay 同 rpcId 幂等、当前会话筛选、resolved 移除、其他端先完成、重复点击、accepted:false 恢复、全部问题按顺序回答、单选互斥、多选、自定义 trim 与空值拒绝、审批 rpcId+approvalId 匹配。
- [ ] **Step 2: 运行测试确认失败**
  Run: `pnpm --dir miniprogram test -- interactions`；Expected: FAIL。
- [ ] **Step 3: 实现 reducer 和卡片**
  问题支持选项、多选、自定义输入、取消确认、提交中/错误状态；审批展示 toolName 和 displayReason 中文回退 reason，提供“拒绝/允许一次”。卡片限制内容高度，操作按钮不被长文本推出屏幕。
- [ ] **Step 4: 接入 Store 并验证**
  仅 connected 时允许提交，发送使用 Task 2 的精确请求；收到回执不冒充 resolved，等待最终帧移除。运行全量测试、typecheck、生产构建。
- [ ] **Step 5: 提交（仅在用户明确授权后）**
  `feat(miniprogram): 支持人工提问与工具审批`

### Task 7: 文档、构建验收与真实环境联调

**Files:**
- Create: `miniprogram/README.md`, `miniprogram/.env.example`
- Modify: `Docs/superpowers/specs/2026-12-02-wechat-miniprogram-design.md`（仅记录真实验证差异）
- Test: `miniprogram/tests/` 全量

**Interfaces:**
- Produces: 可重复的安装、开发者工具预览、真机 WSS 配置和联调步骤，以及明确的已验证/未验证清单。

- [ ] **Step 1: 写运行文档**
  说明导入 `miniprogram/`，安装依赖、typecheck/test/build、AppID 替换、开发者工具域名校验、Gateway Persistent/鉴权、扫码配对、真机合法 WSS 域名与后台重连限制；不包含真实 Token 或 pairingCode。
- [ ] **Step 2: 完整自动验证**
  Run: `pnpm --dir miniprogram test`、`pnpm --dir miniprogram run typecheck`、`pnpm --dir miniprogram run build:weapp`；Expected: 全部 exit 0。检查 `git diff --check`、`git status --short` 仅有预期源码/文档/锁文件，无缓存、密钥、dist。
- [ ] **Step 3: 微信开发者工具实测**
  在用户提供/已有 AppID 与可用 Gateway 的情况下执行扫码配对、工作区、历史、发送、流式回复、停止、提问、审批和前后台恢复。若工具或凭证不可用，明确标记阻塞，不声称真机通过。
- [ ] **Step 4: 代码审查与修正**
  独立审查协议安全、状态串扰、无效按钮、WXSS 溢出和测试遗漏；对确认问题补回归测试并重复 Step 2。
- [ ] **Step 5: 提交（仅在用户明确授权后）**
  `docs(miniprogram): 补充个人版使用与联调说明`
