import { ConversationStore } from '../domain/conversation'
import {
  mergeCatalog, parseSessions, parseWorkspaces, sessionTitle,
  type CatalogState,
} from '../domain/catalog'
import { GatewayConnection, type ConnectionState, type SocketLike } from '../gateway/connection'
import {
  REQUESTS, approvalResponse, archiveSession, createRequestId, createSession, historyRequest,
  messageRequest, questionAnswer, questionCancel, renameSession, searchRequest, sessionCancel,
  setSessionPinned, subscribeRequest,
  type QuestionAnswerInput,
} from '../gateway/requests'
import {
  commandExecute, commandsRequest, parseCommands, parseModels, parsePermissionOptions,
  parsePresets, permissionRequest, selectModel,
  type ModelCatalog, type PresetCatalog, type SessionPermissions, type SlashCommandGroup,
} from '../domain/session-config'
import {
  applyPinned, applyRenamed, parseArchived, parsePinned,
} from '../domain/catalog'
import { buildTrajectory, summarizeTrajectory, type TrajectoryGroup, type TrajectorySummary } from '../domain/trajectory'
import {
  buildChangesDiffRequest, buildChangesSummaryRequest, parseChangesDiff,
  parseChangesSummary, type ChangesSummary, type ParsedDiff,
} from '../domain/diff'
import { applyGoal, applyTodos, buildGoalAction, buildGoalEdit, goalEditChanged, parseGoal,
  parseTodos, type Goal, type GoalAction, type GoalProjection,
  type SessionTask, type SessionTasksProjection } from '../domain/session-tasks'
import { applyTeamProjection, parseSubagents, parseTeam, type SubagentEntry,
  type Team, type TeamProjection } from '../domain/team'
import { capabilitiesFor, resolveHostVersion, type CapabilitySet } from '../domain/capabilities'
import { applyPluginToggle, buildPluginCatalog, buildPluginSetEnabled, parsePluginCatalog,
  type PluginCatalog } from '../domain/plugins'
import {
  buildScheduleCreate, buildScheduleEditPayload, buildScheduleList, buildScheduleRun,
  buildScheduleView, parseScheduleList, schedulePatchFromDraft, validateScheduleDraft,
  type ScheduleDraft, type ScheduleItem, type ScheduleList,
} from '../domain/schedule'
import {
  buildDownloadOpenRequest, buildFileListRequest, buildUploadChunkRequest,
  buildUploadFinishRequest, buildUploadOpenRequest, parseFileEntries, type FileEntry,
} from '../domain/files'
import {base64ToBytes, concatBytes, isTextLike, saveTempFile, TextDecoderLike} from '../platform/files'
import { validateTranscript } from '../domain/audio'
import type {
  ApprovalRequest, GatewayFrame, JsonObject, QuestionRequest, SessionSummary,
  StoredConnection, Workspace,
} from '../gateway/types'

interface UploadDraft {
  name: string
  size: number
  status: 'opening' | 'uploading' | 'committing' | 'ready' | 'error'
  confirmedBytes: number
  receiptId: string | null
  error?: string
}

interface UploadWaiter {
  kind: string
  resolve: (frame: GatewayFrame) => void
  reject: (error: Error) => void
}
import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface AppSnapshot {
  connectionState: ConnectionState
  connected: boolean
  workspaces: Workspace[]
  sessions: SessionSummary[]
  selectedWorkspaceId: string | null
  selectedSessionId: string | null
  searchResultIds: string[]
  searchQuery: string
  searchState: 'idle' | 'searching' | 'results' | 'empty' | 'failed'
  draft: string
  error: string | null
  gatewayName: string | null
  running: boolean
  pendingQuestions: QuestionRequest[]
  pendingApprovals: ApprovalRequest[]
  conversationRevision: number
  model: ModelCatalog['current']
  modelCatalog: ModelCatalog | null
  permissions: SessionPermissions | null
  presets: PresetCatalog | null
  trajectory: TrajectorySummary | null
  trajectoryGroups: TrajectoryGroup[]
  viewMode: 'conversation' | 'trajectory'
  commandGroups: SlashCommandGroup[]
  theme: 'light' | 'dark'
  fontScale: number
  themePreference: 'system' | 'light' | 'dark'
  files: FileEntry[]
  filesPath: string
  changes: ChangesSummary | null
  activeDiff: ParsedDiff | null
  activeDiffIndex: number | null
  transcribing: boolean
  speechAvailable: boolean
  speechProviderId?: string
  speechLanguage?: string
  speechMaxSeconds: number
  uploads: UploadDraft[]
  tasks: SessionTask[]
  tasksSeq: number | null
  goal: Goal | null
  team: Team
  subagents: SubagentEntry[]
  capabilities: CapabilitySet
  hostVersion: string | null
  schedules: ScheduleList
  plugins: PluginCatalog | null
}

export interface AppStoreOptions {
  createSocket(options: {url: string; protocols: string[]}): SocketLike
  installationId: string
  deviceName: string
  credential: StoredConnection | null
  saveCredential?(connection: StoredConnection): void
  clearCredential?(): void
}

export class AppStore {
  conversation = new ConversationStore()
  private state: CatalogState = {
    workspaces: [], sessions: [], archivedSessionIds: [], selectedWorkspaceId: null,
  }
  private connection: GatewayConnection
  private listeners = new Set<() => void>()
  private selectedSessionId: string | null = null
  private draft = ''
  private error: string | null = null
  private searchQuery = ''
  private searchResultIds: string[] = []
  private searchState: AppSnapshot['searchState'] = 'idle'
  private activeSearchRequestId: string | null = null
  /** 用户主动断开后，前台恢复不应自动重连。 */
  private userDisconnected = false
  /** 旧网关不回显 requestId，用串行查询代替 ID 过滤。 */
  private searchInFlight = false
  private queuedSearchQuery: string | null = null
  private pendingQuestions: QuestionRequest[] = []
  private pendingApprovals: ApprovalRequest[] = []
  private conversationRevision = 0
  private pendingCreate: {requestId: string; text: string; workspaceId?: string} | null = null
  private modelCatalog: ModelCatalog | null = null
  private permissions: SessionPermissions | null = null
  private presets: PresetCatalog | null = null
  private viewMode: 'conversation' | 'trajectory' = 'conversation'
  private commandGroups: SlashCommandGroup[] = []
  private files: FileEntry[] = []
  private filesPath = ''
  private changes: ChangesSummary | null = null
  private activeDiff: ParsedDiff | null = null
  private activeDiffIndex: number | null = null
  private pendingDiff: {requestId: string; seq: number; index: number} | null = null
  private pendingFileListId: string | null = null
  private changesSeqRequested: number | null = null
  private pendingScheduleId: string | null = null
  private transcribing = false
  private speechAvailable = false
  private speechProviderId: string | undefined
  private speechLanguage: string | undefined
  private speechMaxSeconds = 120
  private pendingTranscriptId: string | null = null
  private uploads: UploadDraft[] = []
  private tasksProjection: SessionTasksProjection = {seq: null, todos: []}
  private goalProjection: GoalProjection = {seq: null, goal: null}
  private teamProjection: TeamProjection = {
    seq: null, team: {enabled: false, leadSessionId: '', members: [], tasks: []},
  }
  private subagents: SubagentEntry[] = []
  private capabilities: CapabilitySet = capabilitiesFor([])
  private rawCapabilities: string[] = []
  private pendingTeamId: string | null = null
  private hostVersion: string | null = null
  private schedules: ScheduleList = {items: [], hasMore: false, conflict: false}
  private plugins: PluginCatalog | null = null
  private uploadRoundTrips = new Map<string, UploadWaiter>()
  private preferences: import('../platform/preferences').Preferences = {theme: 'system', fontScale: 1}
  private systemIsDark = true
  private preferencesStore: import('../platform/preferences').PreferencesStore | null = null
  private sendingRequestId: string | null = null
  private sendingSessionId: string | null = null
  private sendTimer: ReturnType<typeof setTimeout> | null = null
  private searchTimer: ReturnType<typeof setTimeout> | null = null
  private snapshotCache: AppSnapshot | null = null

  constructor(private options: AppStoreOptions) {
    this.connection = new GatewayConnection({
      createSocket: options.createSocket,
      installationId: options.installationId,
      deviceName: options.deviceName,
      loadCredential: () => options.credential,
      saveCredential: connection => {
        options.credential = connection
        options.saveCredential?.(connection)
      },
      clearCredential: () => {
        options.credential = null
        options.clearCredential?.()
      },
      onState: () => this.emit(),
      onFrame: frame => this.handleFrame(frame),
    })
  }

  get snapshot(): AppSnapshot {
    if (!this.snapshotCache) {
      this.snapshotCache = {
        connectionState: this.connection.state,
        connected: this.connection.state === 'connected',
        workspaces: this.state.workspaces,
        sessions: mergeCatalog(this.state, this.selectedWorkspaceId),
        selectedWorkspaceId: this.selectedWorkspaceId,
        selectedSessionId: this.selectedSessionId,
        searchResultIds: this.searchResultIds,
        searchQuery: this.searchQuery,
        searchState: this.searchState,
        draft: this.draft,
        error: this.error,
        gatewayName: this.options.credential?.gatewayName ?? null,
        running: this.conversation.running,
        pendingQuestions: this.pendingQuestions,
        pendingApprovals: this.pendingApprovals,
        conversationRevision: this.conversationRevision,
        model: this.modelCatalog?.current ?? null,
        modelCatalog: this.modelCatalog,
        permissions: this.permissions,
        presets: this.presets,
        trajectory: this.conversation.items.length > 0
          ? summarizeTrajectory(this.conversation.items) : null,
        trajectoryGroups: buildTrajectory(this.conversation.items),
        viewMode: this.viewMode,
        commandGroups: this.commandGroups,
        theme: this.preferences.theme === 'system'
          ? (this.systemIsDark ? 'dark' : 'light')
          : this.preferences.theme,
        fontScale: this.preferences.fontScale,
        themePreference: this.preferences.theme,
        files: this.files,
        filesPath: this.filesPath,
        changes: this.changes,
        activeDiff: this.activeDiff,
        activeDiffIndex: this.activeDiffIndex,
        uploads: this.uploads,
        tasks: this.tasksProjection.todos,
        tasksSeq: this.tasksProjection.seq,
        goal: this.goalProjection.goal,
        team: this.teamProjection.team,
        subagents: this.subagents,
        capabilities: this.capabilities,
        hostVersion: this.hostVersion,
        schedules: this.schedules,
        plugins: this.plugins,
        transcribing: this.transcribing,
        speechAvailable: this.speechAvailable,
        speechProviderId: this.speechProviderId,
        speechLanguage: this.speechLanguage,
        speechMaxSeconds: this.speechMaxSeconds,
      }
    }
    return this.snapshotCache
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  private emit() {
    this.snapshotCache = null
    this.listeners.forEach(listener => listener())
  }

  private get selectedWorkspaceId(): string | null {
    return this.state.selectedWorkspaceId
      ?? this.state.workspaces[0]?.workspaceId ?? null
  }

  async connectStored(): Promise<boolean> {
    this.userDisconnected = false
    return this.connection.connectStored()
  }

  async pair(payload: import('../gateway/types').PairingPayload): Promise<void> {
    return this.connection.pair(payload)
  }

  resume(): void {
    if (this.userDisconnected) return
    if (this.connection.state === 'connected') {
      this.connection.send(REQUESTS.workspaces())
      this.connection.send(REQUESTS.sessions())
      if (this.selectedSessionId) this.openSession(this.selectedSessionId)
      return
    }
    void this.connection.resume()
  }

  disconnect(): void {
    this.userDisconnected = true
    this.connection.close()
    this.emit()
  }

  private handleFrame(frame: GatewayFrame) {
    const kind = frame.kind
    const sessionId = stringValue(frame.sessionId)

    if (kind === 'hello') {
      this.rawCapabilities = Array.isArray(frame.capabilities)
        ? frame.capabilities as string[] : []
      this.capabilities = capabilitiesFor(this.rawCapabilities)
      this.hostVersion = resolveHostVersion(frame)
      this.connection.send(REQUESTS.workspaces())
      this.connection.send(REQUESTS.sessions())
      if (this.selectedSessionId) this.openSession(this.selectedSessionId)
      this.requestSpeechCatalog()
      this.emit()
      return
    }

    if (kind === 'workspaces') {
      const items = arrayValue(frame.items)
      this.state = {...this.state, workspaces: parseWorkspaces(items)}
      const archived = frame.archivedSessionIds
      if (Array.isArray(archived)) this.state.archivedSessionIds = archived
      this.emit()
      return
    }

    if (kind === 'sessions') {
      this.state = {...this.state, sessions: parseSessions(arrayValue(frame.items))}
      this.emit()
      return
    }

    if (kind === 'session-archives') {
      this.state = {...this.state, archivedSessionIds: parseArchived(frame.archivedSessionIds)}
      this.emit()
      return
    }

    if (kind === 'session-pins') {
      this.state = {...this.state, pinnedSessionIds: parsePinned(frame.pinnedSessionIds)}
      this.emit()
      return
    }

    if (kind === 'speech-catalog' || kind === 'speech-state') {
      this.applySpeechCatalog(frame)
      this.emit()
      return
    }

    if (kind === 'speech-transcript') {
      const requestId = stringValue(frame.requestId)
      if (this.pendingTranscriptId && requestId && requestId !== this.pendingTranscriptId) return
      this.pendingTranscriptId = null
      this.transcribing = false
      const text = validateTranscript(frame)
      // 转写只回填草稿，绝不自动发送。
      if (text) this.draft = this.draft ? `${this.draft}
${text}` : text
      this.emit()
      return
    }

    if (kind === 'projection-baseline') {
      const projections = objectValue(frame.projections) ?? {}
      for (const [sessionId, value] of Object.entries(projections)) {
        this.applySessionProjections(sessionId, objectValue(value) ?? {})
      }
      this.emit()
      return
    }

    if (kind === 'tasks-updated' && sessionId) {
      this.applySessionProjections(sessionId, {
        todos: frame.todos,
        asOfSeq: typeof frame.asOfSeq === 'number' ? frame.asOfSeq : undefined,
      })
      this.emit()
      return
    }

    if (kind === 'goal-updated' && sessionId) {
      if (sessionId === this.selectedSessionId) {
        this.goalProjection = applyGoal(this.goalProjection, {
          seq: typeof frame.asOfSeq === 'number' ? frame.asOfSeq : null,
          goal: parseGoal(frame),
        })
      }
      this.emit()
      return
    }

    if (kind === 'agent-team-updated' && sessionId) {
      if (sessionId !== this.selectedSessionId) return
      this.teamProjection = applyTeamProjection(this.teamProjection, {
        seq: typeof frame.asOfSeq === 'number' ? frame.asOfSeq : null,
        team: frame.agentTeam == null ? null : parseTeam(frame.agentTeam),
      })
      this.emit()
      return
    }

    if (kind === 'agent-team') {
      if (sessionId && sessionId !== this.selectedSessionId) return
      const requestId = stringValue(frame.requestId)
      if (requestId && this.pendingTeamId && requestId !== this.pendingTeamId) return
      this.pendingTeamId = null
      this.teamProjection = applyTeamProjection(this.teamProjection, {
        seq: typeof frame.asOfSeq === 'number' ? frame.asOfSeq : null,
        team: parseTeam(frame.agentTeam),
      })
      this.emit()
      return
    }

    if (kind === 'subagents' || kind === 'subagents-updated') {
      if (sessionId && sessionId !== this.selectedSessionId) return
      this.subagents = parseSubagents(frame)
      this.emit()
      return
    }

    if (kind === 'schedule-list') {
      const requestId = stringValue(frame.requestId)
      if (this.pendingScheduleId && requestId && requestId !== this.pendingScheduleId) return
      this.pendingScheduleId = null
      this.schedules = parseScheduleList(frame)
      this.emit()
      return
    }

    if (kind === 'goal-edit' || kind === 'goal-pause' || kind === 'goal-resume' || kind === 'goal-clear') {
      // 写入后重新读取权威投影，不做乐观更新。
      this.requestGoal()
      return
    }

    if (kind === 'schedule-create' || kind === 'schedule-edit' || kind === 'schedule-delete') {
      const code = stringValue(frame.code) ?? stringValue(objectValue(frame.result)?.code)
      if (code === 'schedule_conflict') {
        // 冲突保留草稿并重新读取，让用户复核后再提交。
        this.schedules = {...this.schedules, conflict: true}
        this.requestSchedules()
        this.emit()
        return
      }
      this.requestSchedules()
      return
    }

    if (kind === 'plugin-bundle-set-enabled' || kind === 'plugin-entry-set-enabled') {
      const name = stringValue(frame.name)
      const enabled = frame.enabled === true
      const result = objectValue(frame.result)
      // overridden 表示宿主已按新值生效但可能需要重启，仍应更新本地状态。
      const applied = result?.applied !== false
      if (this.plugins && name && applied) {
        this.plugins = applyPluginToggle(this.plugins, name, enabled)
      }
      this.emit()
      return
    }

    if (kind === 'plugin-catalog') {
      this.plugins = parsePluginCatalog(frame)
      this.emit()
      return
    }

    if (kind === 'file-download-opened' || kind === 'file-download-chunk') {
      const requestId = stringValue(frame.requestId)
      const waiter = requestId ? this.uploadRoundTrips.get(requestId) : undefined
      if (waiter && waiter.kind === kind) waiter.resolve(frame)
      return
    }

    if (kind === 'file-upload-opened' || kind === 'file-upload-chunk-accepted'
      || kind === 'file-upload-completed') {
      const requestId = stringValue(frame.requestId)
      const waiter = requestId ? this.uploadRoundTrips.get(requestId) : undefined
      if (waiter && waiter.kind === kind) waiter.resolve(frame)
      return
    }

    if (kind === 'file-list') {
      const requestId = stringValue(frame.requestId)
      if (this.pendingFileListId && requestId && requestId !== this.pendingFileListId) return
      this.pendingFileListId = null
      this.files = parseFileEntries(frame)
      this.filesPath = stringValue(frame.path) ?? ''
      this.emit()
      return
    }

    if (kind === 'workspace-changes-summary') {
      this.changes = parseChangesSummary(objectValue(frame.summary) ?? frame)
      this.activeDiff = null
      this.activeDiffIndex = null
      this.emit()
      return
    }

    if (kind === 'workspace-changes-diff') {
      const requestId = stringValue(frame.requestId)
      // 迟到回包（用户已切到别的文件）必须丢弃。
      if (!this.pendingDiff || (requestId && requestId !== this.pendingDiff.requestId)) return
      const {index} = this.pendingDiff
      this.pendingDiff = null
      this.activeDiff = parseChangesDiff(objectValue(frame.diff) ?? frame)
      this.activeDiffIndex = index
      this.emit()
      return
    }

    if (kind === 'models') {
      this.modelCatalog = parseModels(frame)
      this.emit()
      return
    }

    if (kind === 'permission-options' || kind === 'permission') {
      this.permissions = parsePermissionOptions(frame)
      this.emit()
      return
    }

    if (kind === 'commands') {
      const sessionId = stringValue(frame.sessionId)
      if (!sessionId || sessionId === this.selectedSessionId) {
        this.commandGroups = parseCommands(frame)
        this.emit()
      }
      return
    }

    if (kind === 'agent-presets') {
      this.presets = parsePresets(frame)
      this.emit()
      return
    }

    if (kind === 'session-renamed' && sessionId) {
      const title = stringValue(frame.title)
      if (title) {
        this.state = {...this.state, sessions: applyRenamed(this.state.sessions, sessionId, title)}
        this.emit()
      }
      return
    }

    if (kind === 'session-pin-set' && sessionId) {
      const pinned = frame.pinned === true
      const next = new Set(this.state.pinnedSessionIds ?? [])
      if (pinned) next.add(sessionId)
      else next.delete(sessionId)
      this.state = {...this.state, pinnedSessionIds: [...next]}
      this.emit()
      return
    }

    if (kind === 'session-archived') {
      if (frame.archivedSessionIds !== undefined) {
        this.state = {...this.state, archivedSessionIds: parseArchived(frame.archivedSessionIds)}
        this.emit()
      }
      return
    }

    if (kind === 'session-title-changed' && sessionId) {
      const title = stringValue(frame.title)
      if (title) {
        this.state = {...this.state, sessions: this.state.sessions.map(item =>
          item.sessionId === sessionId ? {...item, title} : item)}
        this.emit()
      }
      return
    }

    if (kind === 'search') {
      const requestId = stringValue(frame.requestId)
      // 新网关回显 requestId 时精确匹配；旧网关没有该字段则按串行顺序采用。
      if (requestId && this.activeSearchRequestId && requestId !== this.activeSearchRequestId) return
      if (!this.searchInFlight) return
      this.finishSearch(arrayValue(frame.items))
      this.emit()
      return
    }

    if (kind === 'session-created') {
      const createdId = stringValue(frame.sessionId)
      const requestId = stringValue(frame.requestId)
      if (createdId && this.pendingCreate && requestId === this.pendingCreate.requestId) {
        const {text} = this.pendingCreate
        this.pendingCreate = null
        this.selectedSessionId = createdId
        this.conversation.selectSession(createdId)
        this.openSession(createdId)
        // 每条请求使用独立 ID，复用 create 的 ID 会破坏关联。
        const messageId = createRequestId('msg')
        this.beginSend(messageId, createdId)
        this.connection.send(messageRequest({sessionId: createdId, text, requestId: messageId}))
        this.emit()
      }
      return
    }

    if (kind === 'sent') {
      const sentSessionId = stringValue(frame.sessionId)
      const requestId = stringValue(frame.requestId)
      const sameSession = this.sendingSessionId === null || this.sendingSessionId === sentSessionId
      // 兼容未回显 requestId 的网关，但会话必须匹配，避免其他会话清空当前草稿。
      const matchesPending = sameSession && (requestId !== undefined
        ? requestId === this.sendingRequestId
        : this.sendingRequestId !== null)
      if (sentSessionId && matchesPending) {
        this.endSend()
        // 回执已随消息提交，清空待发送附件，避免下一条重复引用。
        if (this.uploads.some(draft => draft.status === 'ready')) this.uploads = []
        if (!this.selectedSessionId) {
          this.selectedSessionId = sentSessionId
          this.conversation.selectSession(sentSessionId)
          this.openSession(sentSessionId)
        }
        this.draft = ''
        this.emit()
      }
      return
    }

    if (kind === 'question-requested') {
      const rpcId = stringValue(frame.rpcId)
      if (rpcId && sessionId) {
        this.pendingQuestions = [
          ...this.pendingQuestions.filter(item => item.rpcId !== rpcId),
          {rpcId, sessionId, questions: arrayValue(frame.questions) as QuestionRequest['questions']},
        ]
        this.emit()
      }
      return
    }

    if (kind === 'question-resolved') {
      const rpcId = stringValue(frame.rpcId)
      this.pendingQuestions = this.pendingQuestions.filter(item => item.rpcId !== rpcId)
      this.emit()
      return
    }

    if (kind === 'approval-requested') {
      const rpcId = stringValue(frame.rpcId)
      const approvalId = stringValue(frame.approvalId)
      const toolName = stringValue(frame.toolName)
      if (rpcId && approvalId && sessionId && toolName) {
        this.pendingApprovals = [
          ...this.pendingApprovals.filter(item => item.rpcId !== rpcId),
          {
            rpcId, approvalId, toolName, sessionId,
            reason: stringValue(frame.reason),
            displayReason: objectValue(frame.displayReason) as Record<string, string> | undefined,
          },
        ]
        this.emit()
      }
      return
    }

    if (kind === 'approval-resolved') {
      const rpcId = stringValue(frame.rpcId)
      this.pendingApprovals = this.pendingApprovals.filter(item => item.rpcId !== rpcId)
      this.emit()
      return
    }

    if (kind === 'session-status' && sessionId) {
      this.state = {...this.state, sessions: this.state.sessions.map(item =>
        item.sessionId === sessionId ? {...item, running: frame.running === true} : item)}
      if (sessionId === this.selectedSessionId) this.conversation.running = frame.running === true
      this.emit()
      return
    }

    if (kind === 'error') {
      const message = stringValue(frame.message)
      const requestType = stringValue(frame.requestType)
      if (requestType === 'search' && this.searchInFlight) {
        this.searchInFlight = false
        this.searchState = 'failed'
        if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null }
      }
      if (requestType === 'history') {
        this.conversation.loadingOlder = false
      }
      if (requestType === 'schedule-list') {
        this.pendingScheduleId = null
      }
      if (requestType === 'schedule-create' || requestType === 'schedule-edit'
        || requestType === 'schedule-delete') {
        if (stringValue(frame.code) === 'schedule_conflict') {
          // 冲突时保留用户草稿，并重新读取权威列表。
          this.schedules = {...this.schedules, conflict: true}
          this.requestSchedules()
        }
      }
      if (requestType === 'agent-team') this.pendingTeamId = null
      if (requestType === 'message' || requestType === 'session-create') this.endSend()
      const uploadRequestId = stringValue(frame.requestId)
      const uploadWaiter = uploadRequestId ? this.uploadRoundTrips.get(uploadRequestId) : undefined
      uploadWaiter?.reject(new Error(message ?? '上传失败'))
      if (message) { this.error = message; this.emit() }
      return
    }

    if (this.conversation.acceptFrame(frame)) {
      this.conversationRevision += 1
      // 收到改动声明后自动拉摘要，让「本轮改动」有真实数据。
      const changesSeq = this.conversation.latestChangesSeq
      if (changesSeq !== null && changesSeq !== this.changesSeqRequested) {
        this.changesSeqRequested = changesSeq
        this.requestChanges(changesSeq)
      }
      this.emit()
    }
  }

  selectWorkspace(workspaceId: string) {
    this.state = {...this.state, selectedWorkspaceId: workspaceId}
    this.emit()
  }

  selectSession(sessionId: string) {
    if (this.selectedSessionId !== sessionId) this.resetSessionConfig()
    this.selectedSessionId = sessionId
    this.conversation.selectSession(sessionId)
    this.openSession(sessionId)
    this.emit()
  }

  private applySessionProjections(sessionId: string, projection: Record<string, unknown>) {
    if (sessionId !== this.selectedSessionId) return
    const seq = typeof projection.asOfSeq === 'number' ? projection.asOfSeq : null
    const values = objectValue(projection.values) ?? projection
    if ('todos' in values || 'todos' in projection) {
      const raw = 'todos' in values ? values.todos : projection.todos
      // 字段缺失表示该投影不可用，不能用空数组冒充"没有任务"。
      const todos = raw === undefined ? undefined : raw === null ? [] : parseTodos({todos: raw})
      this.tasksProjection = applyTodos(this.tasksProjection, {seq, todos})
    }
    if ('goal' in values || 'goal' in projection) {
      const snapshot = values.goal ?? null
      // 保留 baseline 里的 roundsStarted，不能硬编码为 0。
      this.goalProjection = applyGoal(this.goalProjection, {
        seq,
        goal: parseGoal({goal: snapshot}),
      })
    }
  }

  requestTasks(): boolean {
    if (!this.selectedSessionId) return false
    return this.connection.send({type: 'tasks', sessionId: this.selectedSessionId})
  }

  requestGoal(): boolean {
    if (!this.selectedSessionId) return false
    return this.connection.send({type: 'goal', sessionId: this.selectedSessionId})
  }

  requestTeam(): boolean {
    if (!this.selectedSessionId || !this.capabilities.team) return false
    const requestId = createRequestId('team')
    this.pendingTeamId = requestId
    return this.connection.send({type: 'agent-team', sessionId: this.selectedSessionId, requestId})
  }

  requestSubagents(sessionId?: string): boolean {
    const target = sessionId ?? this.selectedSessionId
    // 子代理目录是独立能力，不能只靠 agent-team-v1 放行。
    if (!target || !this.rawCapabilities.includes('subagent-conversations-v1')) return false
    return this.connection.send({type: 'subagents', sessionId: target,
      requestId: createRequestId('sub')})
  }

  requestSchedules(): boolean {
    const requestId = createRequestId('schedule')
    this.pendingScheduleId = requestId
    return this.connection.send(buildScheduleList(requestId, undefined, 100, 0))
  }

  editGoal(patch: {objective?: string; maxGoalRounds?: number | null}): boolean {
    const goal = this.goalProjection.goal
    if (!goal || !this.selectedSessionId) return false
    // 无实际改动时不提交，避免制造无意义的 CAS 冲突。
    if (!goalEditChanged(goal, patch)) return false
    return this.connection.send(buildGoalEdit(this.selectedSessionId, goal, patch))
  }

  goalAction(action: GoalAction): boolean {
    const goal = this.goalProjection.goal
    if (!goal || !this.selectedSessionId) return false
    return this.connection.send(buildGoalAction(this.selectedSessionId, goal, action))
  }

  createSchedule(draft: ScheduleDraft): string | null {
    if (!this.capabilities.schedule) return null
    const invalid = validateScheduleDraft(draft)
    if (invalid) return invalid
    const requestId = createRequestId('schedule-create')
    this.connection.send(buildScheduleCreate(requestId, draft))
    return null
  }

  editSchedule(item: ScheduleItem, draft: {title: string; prompt?: string; rule?: string}): string | null {
    const patch = schedulePatchFromDraft(item, draft)
    if (!patch) return '没有需要保存的修改'
    this.connection.send(buildScheduleEditPayload(item, createRequestId('schedule-edit'), patch))
    return null
  }

  deleteSchedule(item: ScheduleItem): boolean {
    return this.connection.send(
      buildScheduleEditPayload(item, createRequestId('schedule-delete'), null, true))
  }

  runSchedule(id: string): boolean {
    return this.connection.send(buildScheduleRun(createRequestId('schedule-run'), id))
  }

  viewSchedule(id: string): boolean {
    return this.connection.send(buildScheduleView(createRequestId('schedule-view'), id))
  }

  requestPlugins(): boolean {
    return this.connection.send(buildPluginCatalog(createRequestId('plugins')))
  }

  setPluginEnabled(name: string, enabled: boolean): boolean {
    // 只读目录（settingsWritable=false）不得发写请求。
    if (!this.plugins || !this.plugins.managementAvailable || !this.plugins.settingsWritable) return false
    return this.connection.send(buildPluginSetEnabled(createRequestId('plugin'), name, enabled))
  }

  private resetSessionConfig() {
    this.modelCatalog = null
    this.permissions = null
    this.commandGroups = []
    this.files = []
    this.filesPath = ''
    this.changes = null
    this.activeDiff = null
    this.activeDiffIndex = null
    this.pendingDiff = null
    this.pendingFileListId = null
    this.tasksProjection = {seq: null, todos: []}
    this.goalProjection = {seq: null, goal: null}
    this.teamProjection = {seq: null, team: {enabled: false, leadSessionId: '', members: [], tasks: []}}
    this.subagents = []
  }

  private openSession(sessionId: string) {
    this.connection.send(subscribeRequest(sessionId))
    const requestId = createRequestId('history')
    this.conversation.historyRequestId = requestId
    this.connection.send(historyRequest({sessionId, requestId}))
    this.requestSessionConfig()
  }

  /** 首页「新建会话」：清空当前会话，首条指令只进入新建目标。 */
  startNewSession(): void {
    this.selectedSessionId = null
    this.conversation.selectSession(null)
    this.pendingCreate = null
    this.resetSessionConfig()
    this.draft = ''
    this.emit()
  }

  /** 设置页确认清除：删除该主机凭证并停止自动重连。 */
  forgetHost(): void {
    this.userDisconnected = false
    this.endSend()
    this.pendingCreate = null
    this.connection.close()
    this.options.credential = null
    this.options.clearCredential?.()
    this.selectedSessionId = null
    this.conversation.selectSession(null)
    this.state = {workspaces: [], sessions: [], archivedSessionIds: [], selectedWorkspaceId: null}
    this.pendingQuestions = []
    this.pendingApprovals = []
    this.searchResultIds = []
    this.searchQuery = ''
    this.searchState = 'idle'
    this.emit()
  }

  createSession() {
    const requestId = createRequestId('create')
    this.connection.send(createSession(this.selectedWorkspaceId ?? undefined, requestId))
    this.emit()
  }

  loadOlder() {
    if (!this.selectedSessionId || !this.conversation.hasMore) return
    this.conversation.loadingOlder = true
    const requestId = createRequestId('history')
    this.conversation.historyRequestId = requestId
    this.connection.send(historyRequest({
      sessionId: this.selectedSessionId,
      requestId,
      beforeSeq: this.conversation.nextBeforeSeq ?? undefined,
      historyFormatVersion: this.conversation.historyFormatVersion ?? undefined,
    }))
    this.emit()
  }

  setDraft(text: string) {
    this.draft = text
    this.emit()
  }

  /** 已上传完成、尚未随消息发送的文件回执。 */
  private readyReceipts(): string[] {
    return this.uploads
      .filter(draft => draft.status === 'ready' && draft.receiptId)
      .map(draft => draft.receiptId as string)
  }

  clearUploads(): void {
    this.uploads = []
    this.emit()
  }

  private beginSend(requestId: string, sessionId: string | null) {
    this.sendingRequestId = requestId
    this.sendingSessionId = sessionId
    if (this.sendTimer) clearTimeout(this.sendTimer)
    // 回执可能丢失：超时后释放，让用户能重试而不是永久卡住。
    this.sendTimer = setTimeout(() => {
      if (this.sendingRequestId === requestId) {
        this.sendingRequestId = null
        this.sendingSessionId = null
        this.error = '未收到发送回执，请核对历史后重试'
        this.emit()
      }
    }, 15_000)
  }

  private endSend() {
    this.sendingRequestId = null
    this.sendingSessionId = null
    if (this.sendTimer) { clearTimeout(this.sendTimer); this.sendTimer = null }
  }

  sendText(text: string): boolean {
    const trimmed = text.trim()
    if (!trimmed) return false
    if (this.connection.state !== 'connected') {
      this.error = '尚未连接网关，草稿已保留'
      this.emit()
      return false
    }
    // 同一请求在回执回来前不重复提交，避免重复入队。
    if (this.sendingRequestId !== null || this.pendingCreate !== null) return false
    const requestId = createRequestId('msg')
    if (!this.selectedSessionId) {
      this.pendingCreate = {
        requestId: createRequestId('create'), text: trimmed,
        workspaceId: this.selectedWorkspaceId ?? undefined,
      }
      const sent = this.connection.send(createSession(
        this.selectedWorkspaceId ?? undefined, this.pendingCreate.requestId))
      if (!sent) {
        this.pendingCreate = null
        this.error = '发送失败，草稿已保留'
        this.emit()
        return false
      }
      this.emit()
      return true
    }
    this.beginSend(requestId, this.selectedSessionId)
    const receipts = this.readyReceipts()
    const sent = this.connection.send(messageRequest({
      sessionId: this.selectedSessionId, text: trimmed, requestId, receipts,
    }))
    if (!sent) {
      this.endSend()
      this.error = '发送失败，草稿已保留'
      this.emit()
      return false
    }
    return true
  }

  stop(): void {
    if (!this.selectedSessionId) return
    this.connection.send(sessionCancel(this.selectedSessionId))
  }

  applyPinnedOrder() {
    this.state = {...this.state, sessions: applyPinned(this.state.sessions, this.state.pinnedSessionIds ?? [])}
    this.emit()
  }

  search(query: string) {
    this.searchQuery = query
    const trimmed = query.trim()
    if (!trimmed) {
      this.queuedSearchQuery = null
      this.searchInFlight = false
      // 让迟到的旧回包失效，而不是只清标志位。
      this.activeSearchRequestId = null
      if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null }
      this.searchState = 'idle'
      this.searchResultIds = []
      this.connection.send(REQUESTS.sessions())
      this.emit()
      return
    }
    // 上一个查询未回时排队，只保留最后一次关键词。
    if (this.searchInFlight) {
      this.queuedSearchQuery = trimmed
      this.searchState = 'searching'
      this.emit()
      return
    }
    this.dispatchSearch(trimmed)
    this.emit()
  }

  private dispatchSearch(query: string) {
    const requestId = createRequestId('search')
    this.activeSearchRequestId = requestId
    this.searchInFlight = true
    this.searchState = 'searching'
    this.connection.send(searchRequest(query, requestId))
    if (this.searchTimer) clearTimeout(this.searchTimer)
    this.searchTimer = setTimeout(() => {
      if (this.activeSearchRequestId !== requestId) return
      this.searchInFlight = false
      this.searchState = 'failed'
      this.emit()
    }, 10_000)
  }

  private finishSearch(items: unknown[]) {
    if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null }
    this.searchResultIds = items.flatMap(item => {
      const id = stringValue(objectValue(item)?.sessionId)
      return id ? [id] : []
    })
    this.searchState = this.searchResultIds.length > 0 ? 'results' : 'empty'
    this.searchInFlight = false
    const queued = this.queuedSearchQuery
    this.queuedSearchQuery = null
    if (queued !== null && queued === this.searchQuery.trim()) this.dispatchSearch(queued)
  }

  answerQuestion(rpcId: string, answers: QuestionAnswerInput[]): boolean {
    const request = this.pendingQuestions.find(item => item.rpcId === rpcId)
    if (!request) return false
    const sent = this.connection.send(questionAnswer({rpcId, sessionId: request.sessionId, answers}))
    if (sent) this.error = null
    return sent
  }

  cancelQuestion(rpcId: string): boolean {
    const request = this.pendingQuestions.find(item => item.rpcId === rpcId)
    if (!request) return false
    return this.connection.send(questionCancel(rpcId, request.sessionId))
  }

  respondApproval(rpcId: string, outcome: 'allowed-once' | 'rejected'): boolean {
    const request = this.pendingApprovals.find(item => item.rpcId === rpcId)
    if (!request) return false
    return this.connection.send(approvalResponse({
      rpcId, sessionId: request.sessionId, approvalId: request.approvalId, outcome,
    }))
  }

  /** 强制重新订阅并补读历史，用于流已重置后的手动恢复。 */
  private applySpeechCatalog(frame: GatewayFrame) {
    this.speechAvailable = frame.available === true
    if (typeof frame.maxDurationSeconds === 'number') {
      this.speechMaxSeconds = frame.maxDurationSeconds
    }
    const providers = arrayValue(frame.providers)
    if (providers.length === 0) return
    const selection = objectValue(frame.selection)
    const selectedProvider = stringValue(selection?.providerId)
      ?? providers.map(objectValue).find(item => item?.preparation
        && objectValue(item.preparation)?.phase === 'ready')
        ?.id as string | undefined
      ?? stringValue(objectValue(providers[0])?.id)
    this.speechProviderId = selectedProvider
    this.speechLanguage = stringValue(selection?.language)
      ?? speechLanguageOf(providers, selectedProvider)
  }

  /** 语音目录 + 订阅：必须拿到可用识别器后再提交转写。 */
  requestSpeechCatalog(): boolean {
    const sent = this.connection.send({type: 'speech-catalog', requestId: createRequestId('speech')})
    if (sent) this.connection.send({type: 'speech-subscribe', requestId: createRequestId('speech-sub')})
    return sent
  }

  /** 由平台层完成采样与 WAV 封装后调用；这里只负责请求与回填。 */
  transcribe(requestId: string, audioBase64: string, providerId?: string, language?: string): boolean {
    if (!this.connection.send({
      type: 'speech-transcribe', requestId, audioBase64,
      ...(providerId ? {providerId} : {}), ...(language ? {language} : {}),
    })) return false
    this.pendingTranscriptId = requestId
    this.transcribing = true
    this.emit()
    return true
  }

  cancelTranscription(targetRequestId: string): void {
    this.connection.send({type: 'speech-cancel', requestId: createRequestId('cancel'),
      targetRequestId})
    this.transcribing = false
    this.pendingTranscriptId = null
    this.emit()
  }

  /** 供上传状态机发送底层帧；不经过草稿与命令通道。 */
  sendRaw(frame: object): boolean {
    return this.connection.send(frame)
  }

  private awaitUpload(requestId: string, kind: string, timeoutMs = 30_000): Promise<JsonObject> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.uploadRoundTrips.delete(requestId)
        reject(new Error('上传超时'))
      }, timeoutMs)
      this.uploadRoundTrips.set(requestId, {
        kind,
        resolve: value => { clearTimeout(timer); this.uploadRoundTrips.delete(requestId); resolve(value) },
        reject: error => { clearTimeout(timer); this.uploadRoundTrips.delete(requestId); reject(error) },
      })
    })
  }

  /**
   * 单文件上传：open → 逐块 chunk（按 nextOffset 推进）→ finish。
   * 只有 finish 回执的 sha256 与 receiptId 校验通过才算成功。
   */
  async uploadFile(input: {
    name: string
    size: number
    sha256: string
    readChunk: (offset: number, length: number) => Promise<{offset: number; data: string}>
  }): Promise<string> {
    if (!this.selectedSessionId) throw new Error('尚未选择会话')
    const sessionId = this.selectedSessionId
    const index = this.uploads.length
    this.uploads = [...this.uploads, {
      name: input.name, size: input.size, status: 'opening', confirmedBytes: 0, receiptId: null,
    }]
    // 用下标更新，避免快照与内部对象引用脱钩后匹配失败。
    const update = (patch: Partial<UploadDraft>) => {
      const current = this.uploads[index]
      if (!current) return
      this.uploads = this.uploads.map((item, position) =>
        position === index ? {...current, ...patch} : item)
      this.emit()
    }
    this.emit()

    try {
      const openId = createRequestId('upload')
      const openPromise = this.awaitUpload(openId, 'file-upload-opened')
      if (!this.connection.send(
        buildUploadOpenRequest(sessionId, input.name, input.size, input.sha256, openId))) {
        throw new Error('连接已断开')
      }
      const opened = await openPromise
      const uploadId = stringValue(opened.uploadId)
      if (!uploadId) throw new Error('宿主未返回 uploadId')
      if (typeof opened.size === 'number' && opened.size !== input.size) {
        throw new Error('宿主报告的文件大小不一致')
      }
      const chunkBytes = typeof opened.chunkBytes === 'number' && opened.chunkBytes > 0
        ? opened.chunkBytes : 512 * 1024

      let offset = 0
      while (offset < input.size) {
        const length = Math.min(chunkBytes, input.size - offset)
        const read = await input.readChunk(offset, length)
        if (read.offset !== offset) throw new Error('分块读取偏移不一致')
        update({status: 'uploading', confirmedBytes: offset})
        const chunkId = createRequestId('chunk')
        const chunkPromise = this.awaitUpload(chunkId, 'file-upload-chunk-accepted')
        if (!this.connection.send(
          buildUploadChunkRequest(uploadId, offset, read.data, chunkId))) {
          throw new Error('连接已断开')
        }
        const accepted = await chunkPromise
        const nextOffset = typeof accepted.nextOffset === 'number' ? accepted.nextOffset : null
        if (nextOffset !== offset + length) throw new Error('宿主确认的偏移不一致')
        offset = nextOffset
      }

      update({status: 'committing', confirmedBytes: input.size})
      const finishId = createRequestId('finish')
      const finishPromise = this.awaitUpload(finishId, 'file-upload-completed')
      if (!this.connection.send(buildUploadFinishRequest(uploadId, finishId))) {
        throw new Error('连接已断开')
      }
      const completed = await finishPromise
      const receiptId = stringValue(completed.receiptId)
      const digest = stringValue(completed.sha256)
      if (!receiptId || (digest ?? '').toLowerCase() !== input.sha256.toLowerCase()) {
        throw new Error('文件摘要校验失败')
      }
      update({status: 'ready', receiptId, confirmedBytes: input.size})
      return receiptId
    } catch (error) {
      update({status: 'error', error: error instanceof Error ? error.message : '上传失败'})
      throw error
    }
  }

  listFiles(path?: string): boolean {
    if (!this.selectedSessionId) return false
    const requestId = createRequestId('files')
    this.pendingFileListId = requestId
    return this.connection.send(buildFileListRequest(this.selectedSessionId, path, requestId))
  }

  requestChanges(seq: number): boolean {
    if (!this.selectedSessionId) return false
    return this.connection.send(
      buildChangesSummaryRequest(this.selectedSessionId, seq, createRequestId('changes')))
  }

  requestChangesDiff(seq: number, index: number): boolean {
    if (!this.selectedSessionId) return false
    if ((this.changes?.files ?? []).every(file => file.originalIndex !== index)) return false
    const requestId = createRequestId('diff')
    this.pendingDiff = {requestId, seq, index}
    return this.connection.send(
      buildChangesDiffRequest(this.selectedSessionId, seq, index, requestId))
  }

  /**
   * 通过 file-download-open/read 分块取回文件，再交给平台保存与预览。
   * 文本类直接返回预览内容，避免让用户下载后才能看。
   */
  async downloadFile(path: string): Promise<{kind: 'saved'; path: string} | {kind: 'text'; preview: string} | null> {
    if (!this.selectedSessionId) return null
    const sessionId = this.selectedSessionId
    try {
      const openId = createRequestId('download')
      if (!this.connection.send(buildDownloadOpenRequest(sessionId, path, openId))) {
        throw new Error('连接已断开')
      }
      const opened = await this.awaitUpload(openId, 'file-download-opened', 30_000)
      const transferId = stringValue(opened.transferId)
      if (!transferId) throw new Error('宿主未返回 transferId')

      const chunks: Uint8Array[] = []
      let offset = 0
      for (let guard = 0; guard < 4096; guard += 1) {
        const readId = createRequestId('chunk')
        const readPromise = this.awaitUpload(readId, 'file-download-chunk', 30_000)
        if (!this.connection.send({type: 'file-download-read', transferId, offset, requestId: readId})) {
          throw new Error('连接已断开')
        }
        const chunk = await readPromise
        const data = stringValue(chunk.data)
        if (!data) break
        chunks.push(base64ToBytes(data))
        offset = typeof chunk.nextOffset === 'number' ? chunk.nextOffset : offset + 1
        if (chunk.eof === true) break
      }
      const merged = concatBytes(chunks)
      const name = path.split('/').pop() ?? 'file.txt'
      if (isTextLike(name)) {
        return {kind: 'text', preview: new TextDecoderLike().decode(merged).slice(0, 4000)}
      }
      const saved = await saveTempFile(name, merged)
      return {kind: 'saved', path: saved}
    } catch (error) {
      this.error = error instanceof Error ? error.message : '下载失败'
      this.emit()
      return null
    }
  }

  closeDiff(): void {
    this.activeDiff = null
    this.activeDiffIndex = null
    this.pendingDiff = null
    this.emit()
  }

  resyncSession(sessionId: string): void {
    this.conversation.selectSession(null)
    this.conversation.selectSession(sessionId)
    this.openSession(sessionId)
    this.emit()
  }

  renameSession(sessionId: string, title: string): boolean {
    const trimmed = title.trim()
    if (!trimmed) return false
    return this.connection.send(renameSession(sessionId, trimmed))
  }

  togglePinned(sessionId: string): boolean {
    const pinned = (this.state.pinnedSessionIds ?? []).includes(sessionId)
    return this.connection.send(setSessionPinned(sessionId, !pinned, createRequestId('pin')))
  }

  archiveSession(sessionId: string): boolean {
    return this.connection.send(archiveSession(sessionId))
  }

  selectModel(provider: string, model: string, reasoningEffort: string | null): boolean {
    if (!this.selectedSessionId) return false
    return this.connection.send(selectModel(this.selectedSessionId, provider, model, reasoningEffort))
  }

  selectPermission(value: string): boolean {
    if (!this.selectedSessionId) return false
    return this.connection.send(permissionRequest(this.selectedSessionId, value))
  }

  attachPreferences(
    store: import('../platform/preferences').PreferencesStore,
    systemIsDark: boolean,
  ): void {
    this.preferencesStore = store
    this.preferences = store.load()
    this.systemIsDark = systemIsDark
    this.emit()
  }

  setTheme(theme: 'system' | 'light' | 'dark'): void {
    this.preferences = {...this.preferences, theme}
    this.preferencesStore?.save(this.preferences)
    this.emit()
  }

  setFontScale(fontScale: number): void {
    this.preferences = {...this.preferences, fontScale}
    this.preferencesStore?.save(this.preferences)
    this.emit()
  }

  setViewMode(mode: 'conversation' | 'trajectory'): void {
    this.viewMode = mode
    this.emit()
  }

  requestSessionConfig(): void {
    if (!this.selectedSessionId) return
    this.connection.send(REQUESTS.permissionOptions(this.selectedSessionId))
    this.connection.send(REQUESTS.models(this.selectedSessionId))
    this.connection.send(commandsRequest(this.selectedSessionId, 'zh-CN'))
  }

  /** Host 命令必须走 command-execute，不能塞进 message。 */
  runCommand(line: string): boolean {
    if (!this.selectedSessionId || !line.startsWith('/')) return false
    return this.connection.send(commandExecute(this.selectedSessionId, line))
  }

  clearError() {
    this.error = null
    this.emit()
  }

  get credential(): StoredConnection | null {
    return this.options.credential
  }

  titleFor(session: SessionSummary): string {
    return sessionTitle(session)
  }
}

function speechLanguageOf(providers: unknown[], providerId: string | undefined): string | undefined {
  const selected = providers.map(objectValue)
    .find(item => stringValue(item?.id) === providerId) ?? objectValue(providers[0])
  const languages = arrayValue(selected?.languages)
  const first = languages[0]
  if (typeof first === 'string') return first
  return stringValue(objectValue(first)?.id)
}
