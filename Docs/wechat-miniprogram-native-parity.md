# 微信小程序原生功能对齐评估与开发交接

记录于 2026 年 12 月 2 日。

## 目标与结论

将 Whaleness 原生 App 已经交付的功能和界面作为微信小程序的产品基准。小程序需要覆盖工作模式和 Bot 模式，在微信支持的范围内延续原生端的导航、信息层级和操作语义。营销简介只描述典型使用场景，迁移范围以实际产品和代码为准。

现有小程序验证了配对、工作区列表、基础会话、实时输出和会话内交互，是后续开发的起点。原生 App 的大部分前台功能可以通过现有 Mobile Gateway 协议实现。差距主要在页面、状态和协议接入，微信特有的限制集中在网关可达性、后台执行、系统数据、原生系统入口和交互内容渲染。[小程序首版的范围](superpowers/specs/2026-12-02-wechat-miniprogram-design.md#L7) · [当前页面](../miniprogram/src/app.config.ts#L1) · [原生功能总览](../README.zh-CN.md#L67)

### 对齐基线

| 对象 | 本次采用的基线 |
| --- | --- |
| 原生产品 | 以当前 iOS、Android 生产入口和共享层为准。仓库发布元数据为 App `1.8.7`，最低网关 `0.12.5`。较早截图用来核对页面与交互，后续新增能力按源码和专项文档补齐。 |
| 现有小程序 | Taro、React、TypeScript，配对、工作区、会话、设置四个路由。配置、状态和传输目前独立于原生共享层。 |
| 本机联调 | 检查时桌面构建对应 DSH `0.2.2-rc.3`，桌面 profile 中已安装 Mobile Gateway `0.12.2`。此组合用于复现本机和兼容性场景，现行发布基线另行验证。 |
| 能力判断 | 同为 `hello.protocol = 3` 仍可能有不同的历史格式和功能支持。按 `hello.capabilities`、必要的宿主插件及实际回执判断入口可用性。小程序 README 中的 `0.11.2+` 是既有声明，尚未建立完成迁移后的最低版本验证矩阵。 |

[原生发布元数据](../AppRelease/release-info.json) · [本机所用网关发布包](https://www.npmjs.com/package/dsh-plugin-mobile-gateway/v/0.12.2) · [现有小程序前置条件](../miniprogram/README.md#L66)

## 界面基准

| 场景 | 参考截图 | 对齐重点 |
| --- | --- | --- |
| 首页、主机、工作区 | [手机首页](images/screenshots/home.png) · [工作区切换](images/screenshots/workspace-switcher.png) · [目录选择](images/screenshots/workspace-directory-picker.png) | 延续深海蓝、网格、鲸鱼和玻璃层次。保留主机状态、工作区、最近会话和新建入口。目录选择体现宿主路径、返回上一级、空态和错误。 |
| 会话、轨迹及详情 | [浅色会话](images/screenshots/conversation-light.png) · [深色会话](images/screenshots/conversation-dark.png) · [轨迹](images/screenshots/trajectory-light.png) · [轨迹详情](images/screenshots/trajectory-detail-light.png) | 对话和轨迹是同一会话的两个视图。保留会话上下文、阅读位置、工具明细及输入栏。详情能返回原轨迹位置。 |
| 团队、附件、长文与语音 | [团队成员](images/screenshots/2026-10-23/team-members.webp) · [任务看板](images/screenshots/2026-10-23/team-tasks.webp) · [附件选择](images/screenshots/2026-10-23/attachment-picker.webp) · [文件上传](images/screenshots/2026-10-23/file-upload.webp) · [文字选择](images/screenshots/2026-10-23/text-selection.webp) · [语音输入](images/screenshots/2026-10-23/voice-input.webp) | 团队成员、任务和子会话形成可往返的导航。输入栏保留文件、文字、语音、发送及停止的明确状态。 |
| 设置及预览 | [设置](images/screenshots/settings.png) · [Agent 预设](images/screenshots/agent-presets.png) · [默认模型](images/screenshots/default-model.png) · [存储](images/screenshots/2026-10-23/storage.webp) · [iPad PDF 预览](images/screenshots/2026-10/ipad-pdf-preview.png) | 区分宿主默认值、当前会话配置和客户端偏好。文件预览支持关闭后回到原上下文。 |
| 平板及横竖屏 | [iPad 首页](images/screenshots/2026-10/ipad-home.png) · [Duo 横屏首页](images/screenshots/2026-10-26-duo/landscape-home.webp) · [横屏会话](images/screenshots/2026-10-26-duo/landscape-conversation.webp) · [横屏导航](images/screenshots/2026-10-26-duo/landscape-navigation.webp) · [竖屏首页](images/screenshots/2026-10-26-duo/portrait-home.webp) | 手机使用单栏，宽窗口评估侧栏和分栏。长文本、大字号、弹层、旋转和键盘弹出都要保留可读性与操作空间。 |

原生运行效果是视觉与交互基准。微信端需要处理胶囊和安全区，并使用自己的菜单、选择器、滚动与弹层实现。Liquid Glass、Metal 和 AGSL 属于原生渲染，实现微信端效果时优先保留层级、对比度、尺寸与交互反馈。当前小程序首页样式仅定义单列最大宽度，路由配置尚未声明宽屏适配。[项目视觉规范](../Design/design-spec.md#L9) · [小程序首页样式](../miniprogram/src/pages/workspace/index.scss#L1)

## 功能迁移范围

| 模块 | 原生基准 | 小程序现状与迁移方式 |
| --- | --- | --- |
| 配对、主机与诊断 | 多主机配置、配对、选择连接方式、网关检测和设备认证 | 现有配对和连接状态可继续使用。补主机档案、按主机隔离凭证和缓存、入口选择、状态与诊断。微信端的可连接地址和凭证存储按平台适配。 |
| 工作区与会话管理 | 浏览远端目录、创建与切换工作区、搜索和创建会话、重命名、置顶和归档 | 现有列表和切换可扩展为完整入口。接入共享目录与会话管理协议。搜索和新建应先修复现有状态错误。 |
| 会话配置与输入 | Agent 预设、Provider 和模型、思考等级、权限、引用、斜杠命令、排队和插话 | 当前主要是纯文字输入和停止。接入宿主提供的目录、默认值及会话覆盖值。把发送、队列管理、插话和停止分别绑定到正确的回执与运行状态。 |
| 对话、轨迹及内容 | 消息分页、流式输出、工具与思考、轨迹时间轴和详情、Token、耗时、可选文字、表格、代码、数学公式及图片 | 现有基础历史、流和 Markdown 可以保留。补齐共享事件投影、对话与轨迹切换、按需详情与富文本组件。分页、回放和滚动位置需随页面一起验收。 |
| 提问与审批 | Human Question 和工具审批，可从原生端或 WebUI 操作，其他端跟随权威结果 | 目前已有会话内卡片。接入完整的待处理恢复、请求状态、回执及多端竞态，保持原生选项范围和结果。 |
| 附件与文件工作台 | 文件和图片发送、上传进度与重试、会话文件卡片、远端目录、下载与校验、PDF、图片与代码预览 | 尚无文件入口。复用传输协议、文件引用、大小和 SHA-256 校验语义。微信端实现选择器、临时文件、预览和缓存，文件只通过宿主已有授权的接口访问。 |
| 文件改动审阅 | 按轮次查看文件清单和 diff，切换文件、查看完整文件、保留上下文 | 独立接入改动列表、diff 投影和文件预览。保留二进制、超限、历史快照过期等状态，以及文件切换时取消或忽略迟到回包的规则。 |
| 任务、Goal、Team 与子会话 | 会话任务、当前 Goal、团队成员和共享任务列表、负责人导航、子会话续聊与停止 | 整体未接入。复用团队与任务投影、`asOfSeq` 合并规则及子会话的直接父级身份。当前 Goal 按会话查询，跨会话汇总需另定范围。 |
| 定时任务 | 列表、筛选、创建、编辑、删除和运行历史，支持时区、重复规则与目标会话 | 尚无界面。复用时间和执行目标投影，按宿主能力开启编辑。利用 `expectedUpdatedAt` 处理并发冲突，失败保留表单。Bot 的定时任务面板仍按其原生只读范围迁移。 |
| 插件管理 | 查看宿主插件目录、详情、组件状态、启停和更新 | 尚无模块。复用管理请求和能力门控，按宿主返回的可用操作呈现，不用页面乐观状态掩盖失败。网关相关停用或更新沿用原生的确认与连接恢复语义。 |
| Bot 模式 | 独立首页、Chief、正在进行及已完成事项、私聊和群聊、相关管理入口 | 尚无模式入口。依赖宿主启用 DS-Bot 和网关声明 `bot-v1`，群聊能力以 `bot-conversations` 为准。分别迁移身份显示、状态投影、历史和流式对话。 |
| 设置与本地数据 | 宿主默认配置、连接诊断、主题、语言、字号、缓存、存储和版本信息 | 目前只展示网关名称、地址和状态。补齐宿主配置与本地偏好，按微信存储配额设计缓存、清理与离线回退。 |

### 实现入口

- 工作区和导航的页面结构可从原生首页及 Android 路由核对。共享层负责目录请求、会话操作和会话列表状态。[iOS 工作区](../DeepSeekHarnessMobile/Views/WorkspaceView.swift) · [Android 产品路由](../androidApp/src/main/kotlin/com/clarklevis/dsh/android/ui/DshProductApp.kt#L269) · [会话列表状态](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/facade/SharedSessionListStore.kt)
- 对话、轨迹、队列和会话控制以现有生产行为为准，尤其是历史分页、实时同步、草稿与回执。[iOS 会话界面](../DeepSeekHarnessMobile/Views/ConversationView.swift) · [共享会话状态](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/facade/SharedMobileStore.kt#L105) · [轨迹投影](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/projection/TrajectoryProjection.kt) · [队列状态](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/facade/SharedQueueStore.kt)
- 文件链路有独立的上传、远端文件读取和改动审阅状态。[共享上传状态](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/facade/SharedFileUploadStore.kt) · [文件改动审阅](workspace-changes-review.md) · [文件授权与预览](external-file-preview.md)
- 团队可参照原生的成员导航、任务过滤和真实回执。定时任务、插件管理及 Bot 的能力与状态范围分别以现有实现为准。[Android 团队 UI](../androidApp/src/main/kotlin/com/clarklevis/dsh/android/ui/TeamUi.kt#L117) · [团队联调](rc3-live-verification.md#L15) · [定时任务对齐](scheduled-task-platform-parity.md) · [定时任务编码](schedule-timing-editor.md) · [iOS 插件管理](../DeepSeekHarnessMobile/Views/PluginsView.swift) · [Bot 接入](bot-mode-integration.md)

## 微信平台边界

### 网关地址与连接

- 正式版公网连接使用 `wss://`，并按小程序后台要求配置 socket 合法域名、端口和证书。个人使用可先验证固定域名直连。面向多用户时，每个人使用任意自建地址的体验需要另行设计和验证。微信文档列有局域网 IP 通信例外，具体客户端、网络和现有 `ws://…:3081` 的表现以真机测试为准。开发工具里的域名校验开关仅用于开发。[微信网络文档](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html) · [微信官方网络配置示例](https://pay.wechatpay.cn/doc/v3/partner/4012089542#_2-2-4-小程序场景开发配置)
- 本机 `0.12.2` 安装包支持现有小程序的 `dsh-pair.*`、`dsh-auth.*`、`dsh-device.*` 与 `dsh-device-name.*` 子协议。无 `X-DSH-Channel` 走现有单 WebSocket。原生目前使用控制及会话双通道并兼容旧单通道。小程序先稳定当前连接，双通道进入开发前验证自定义头、子协议、并发连接及大文件对实时帧的影响。[现有握手实现](../miniprogram/src/gateway/connection.ts#L51) · [原生 WebSocket 设计](websocket-only-transport.md#L1) · [微信 Socket API](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts#L23470-L23493)
- 验证真机对握手 HTTP `401`、Socket 错误和关闭码的反馈。明确凭证何时保留、何时要求重新配对，以及重连结束条件。小程序本地存储与原生 Keychain、Keystore 的能力有别，长期凭证按网关隔离，清除操作应实际删除该主机的本地凭证。[小程序存储](../miniprogram/src/platform/storage.ts#L17) · [共享平台凭证契约](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/platform/GatewayPlatformContracts.kt#L100)

### 文件、语音和设备能力

- 微信可从相册或相机选择媒体，从微信会话选择普通文件，并打开 PDF 和支持的 Office 文档。远端文件和代码预览仍可通过 Gateway 获取。真机验收包含分块、进度、取消、断线重试、文件大小、临时文件生命周期和预览返回位置。[选择媒体与文件](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts#L24500-L24548) · [文档预览类型](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts#L9411-L9432)
- 按住说话、松手转写、上滑取消可按微信录音接口实现。宿主须启用并初始化原生端使用的官方语音输入插件。微信接口可配置 16 kHz 单声道 PCM，传输前核对真机音频封装、分块、权限、取消及最终文字回填。[微信录音参数](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts#L10508-L10567) · [共享语音协议](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/facade/VoiceInputProtocol.kt)
- 定位、地图和主动选择照片可按微信能力与账号可用范围接入。手机连接器需要经过鉴权的设备登记、按主机与会话隔离、权限撤回、回执和异常恢复。已检查的 `0.12.2` 网关只识别 Android 和 iOS 的连接器平台，若接入第三端，需要配套增加网关登记和能力适配。添加系统日历事件有接口，系统日历忙闲读取、HealthKit 指标、Apple Music 资料库与播放控制、系统提醒事项和闹钟缺少等价接口。[原生连接器实现](phone-connectors-implementation.md#L84) · [平台能力差异](android-connectors-alignment.md#L11) · [微信定位](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts#L25563-L25647) · [微信日历接口](https://github.com/wechat-miniprogram/api-typings/blob/master/types/wx/lib.wx.api.d.ts#L23907-L23943)

### 后台、分发与 GenUI

- 宿主上的 Agent 继续运行。小程序侧按前台恢复、重新订阅、补读历史与恢复待处理事项设计。系统锁屏实时活动、灵动岛、Android 前台服务、原生分享扩展、APK 安装和进程内 Tailscale 属于原生端能力。微信侧可评估订阅消息、微信内分享及其更新机制，订阅提醒需要可用模板、用户授权和相应发送入口。[iOS 后台处理](ios-continued-processing.md) · [系统分享](system-sharing.md#L3) · [微信订阅消息](https://cloud.tencent.cn/document/product/1301/103770)
- 原生 GenUI 使用本地 WebView 资源和受限消息桥。小程序中的图表、表单和交互卡片适合做成接收受控数据的组件。生产 `web-view` 对小程序主体类型有限制，具备相应权限的主体还需要经过校验的 HTTPS 业务域名。当前为个人主体，应以小程序组件方案评估。[原生 GenUI](../DeepSeekHarnessMobile/Components/GenuiBlockView.swift#L176) · [微信 web-view 要求](https://cloud.tencent.com/document/product/436/122402)
- 公开上线前单独核对主体、服务类目及实际审核要求。如果微信将提供的能力归到深度合成类，核对可申请的主体类型和所需算法资质。仓库内的远程推送和手机本地 DSH 执行为设计方案，功能对齐基线采用已交付的原生能力。[腾讯云 AI 小程序上架说明](https://docs.cloudbase.net/ai/release/algorithm-filing) · [原生推送方案](ios-aliyun-push-plan.md) · [本地执行方案](local-dsh-implementation-plan.md)

## 当前小程序底座缺陷

以下均为源码核查结果。修复时先补可重现的用例，再用真实网关核对涉及协议的场景。

| 缺陷 | 现有行为 | 验收标准 |
| --- | --- | --- |
| 新建会话沿用旧选中项 | 首页只导航到无会话 ID 的页面，旧 `selectedSessionId` 仍可被首条消息使用。 | 从任一会话返回后，在原工作区或切换工作区后新建，首条指令只进入新建的目标会话。创建或发送失败保留对应草稿。 |
| 「清除配对」仍保留凭证 | 设置调用 `disconnect()` 后返回配对页，断开方法未删除凭证，配对页可读到旧凭证再次连接。 | 断开和清除是不同操作。确认清除后，该主机在返回前台和冷启动均不使用旧凭证，其他主机数据按隔离规则保留。 |
| 运行中无法提交追加指令 | 输入栏运行中仅渲染停止按钮，协议虽然默认 `queue`，界面缺少送达入口。 | 运行中可以发排队消息，停止仍单独可用。发送状态以宿主回执为准。提供插话时沿用其独立语义。 |
| 搜索空结果与过期回包 | 零命中回退到全量会话。已查看的 `0.12.2` 实现未回显搜索 `requestId`，现有按 ID 丢弃过期响应的处理对该版本不足。 | 清空、搜索中、零命中、失败和结果分别呈现。快速切换关键词时旧结果不覆盖新结果。旧网关通过可验证的串行策略或按能力降级。 |
| 流式重连及订阅隔离 | 快照先渲染活动流，再因历史列表有内容而替换条目。部分事件过滤未完整覆盖流身份和序列。 | 重连后历史和进行中回复同时恢复。旧会话、旧连接、旧订阅或旧流的迟到帧均无效。同一条最终消息只呈现一次。 |

[首页新建与搜索](../miniprogram/src/pages/workspace/index.tsx#L28) · [发送路由](../miniprogram/src/store/app-store.ts#L352) · [配对清除入口](../miniprogram/src/pages/settings/index.tsx#L11) · [输入栏](../miniprogram/src/components/Composer.tsx#L20) · [快照与流](../miniprogram/src/domain/conversation.ts#L91)

## 架构与复用

1. **复用宿主协议与共享行为**。以 `GatewayProtocol`、共享 Store、Reducer、历史投影和协议测试夹具为依据。请求关联、回执、认证身份和历史格式等规则随功能一起接入，页面使用 Store 的业务接口。[协议构造](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/gateway/GatewayProtocol.kt#L89) · [协议测试夹具](../shared/src/commonTest/kotlin/com/clarklevis/dsh/shared/GatewayProtocolFixtures.kt#L29) · [共享流状态](../shared/src/commonMain/kotlin/com/clarklevis/dsh/shared/sync/AssistantStreamState.kt#L134)
2. **继续使用 Taro 界面及当前 TypeScript 入口**。把平台能力集中在连接、文件、录音、存储、导航和展示适配。近期可使用同一组 JSON 帧和状态预期校验 Kotlin 与 TypeScript。`shared` 当前只有 Android 和 iOS 目标，并引入 Room 和 SQLite。若要直接复用业务代码，先试点提取纯协议、Reducer 和投影到可编译 Kotlin/JS 的模块，验证产物大小、启动、运行时兼容性和接口边界。[共享模块构建](../shared/build.gradle.kts#L11) · [微信传输及存储入口](../miniprogram/src/store/instance.ts#L20)
3. **按能力启用页面和动作**。分别验证本机 `0.12.2` 与现行发布基线 `0.12.5+` 的实际宿主组合。记录 `hello` 协议、历史版本和功能声明，以实际返回决定队列、团队、附件、定时任务、插件和 Bot 的可用范围。明确断线、过期凭证、旧版本和空数据的界面状态。

## 建议实施顺序与验收

| 阶段 | 交付范围 | 完成条件 |
| --- | --- | --- |
| 1. 连接与会话底座 | 配对、断开及清除、主机隔离、前台恢复、新建和搜索、历史与流同步、队列提交入口 | 真机配对并收发消息。切后台再恢复，历史与活动流完整。不会误发到旧会话、重复入队，或用已清除的凭证重连。 |
| 2. 原生核心界面 | 工作区和目录导航、会话管理、对话与轨迹、提问审批、模型预设与权限、浅深色及字号 | 用同一工作区和会话对比原生与微信，核对信息、操作和回执。检查手机、平板或宽窗口、横竖屏、长文本、大字号和键盘弹出。 |
| 3. 文件与输入 | 附件、文件卡片和预览、差异审阅、Markdown 扩展、语音 | 文件可选择、上传、取消、重试和预览。diff 与宿主一致，返回保留位置。语音按真机录音格式成功转写，取消不写入草稿。 |
| 4. 宿主扩展 | 任务、Goal、Team 和子会话、定时任务、插件管理、Bot | 团队成员与负责人导航一致。定时任务保存冲突可恢复。插件与 Bot 按宿主能力显示，所有写入以宿主回执为准。 |
| 5. 微信平台适配 | 可用设备能力、替代系统入口、订阅消息、GenUI 组件及上线连接要求 | 逐项验证当前微信账号、基础库和真机条件，记录权限拒绝、回前台恢复与正式 WSS 连接结果。 |

每阶段先运行与变更相关的单元测试、类型检查和微信构建。涉及协议的场景使用开着设备鉴权的真实 Gateway，在隔离的工作区或测试会话里验证。按阶段记录 DSH 与网关版本、微信基础库、操作路径、实际结果和必要截图。[小程序开发命令](../miniprogram/README.md#L43) · [原生联调记录示例](rc3-live-verification.md#L34)

本记录基于原生截图、当前源码、发布元数据和仓库内的既有验收记录。修复版小程序已由用户确认可预览，表中的新增功能、正式网络路径和微信平台差异仍需按阶段验收。
