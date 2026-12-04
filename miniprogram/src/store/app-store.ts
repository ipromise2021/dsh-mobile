import { ConversationStore } from '../domain/conversation'
import {
  mergeCatalog, parseSessions, parseWorkspaces, sessionTitle,
  type CatalogState,
} from '../domain/catalog'
import { GatewayConnection, type ConnectionOptions, type ConnectionState } from '../gateway/connection'
import {
  REQUESTS, approvalResponse, archiveSession, createRequestId, createSession, historyRequest,
  messageRequest, questionAnswer, questionCancel, renameSession, searchRequest,
  selectAgentPresetRequest, sessionAgentPresetRequest, sessionCancel,
  setSessionPinned, subscribeRequest,
  type QuestionAnswerInput,
} from '../gateway/requests'
import {
  commandExecute, commandsRequest, parseCommands, parseModels, parsePermissionOptions,
  parsePresets, permissionRequest, selectModel,
  type ModelCatalog, type PresetCatalog, type SessionPermissions,
  type SessionPresetState, type SlashCommandGroup,
} from '../domain/session-config'
import { applyPinned, applyRenamed, parseArchived, parsePinned } from '../domain/catalog'
import { mergeSessionStats, type SessionStatsState } from '../domain/stats'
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
  buildDownloadOpenRequest, buildDownloadReadRequest, buildFileListRequest, buildUploadChunkRequest,
  buildUploadFinishRequest, buildUploadOpenRequest, MAX_MINIPROGRAM_PREVIEW_BYTES, parseFileEntries, type FileEntry,
} from '../domain/files'
import {sha256Hex} from '../domain/sha256'
import {base64ToBytes, concatBytes, isTextLike, saveTempFile, TextDecoderLike} from '../platform/files'
import { transcribeRequest, validateTranscript } from '../domain/audio'
import type {
  ApprovalRequest, GatewayFrame, QuestionRequest, SessionSummary,
  StoredConnection, Workspace,
} from '../gateway/types'

interface UploadDraft {
  id: symbol
  name: string
  size: number
  status: 'opening' | 'uploading' | 'committing' | 'ready' | 'error'
  confirmedBytes: number
  receiptId: string | null
  error?: string
}

interface ComposerDraft {
  text: string
}

interface PendingMessage {
  requestId: string
  sessionId: string
  draft: ComposerDraft | undefined
  receipts: string[]
}

interface FrameWaiter {
  kind: string
  sessionId?: string
  offset?: number
  resolve: (frame: GatewayFrame) => void
  reject: (error: Error) => void
}
import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface AppSnapshot {
  connectionState: ConnectionState
  connected: boolean
  userDisconnected: boolean
  workspaces: Workspace[]
  sessions: SessionSummary[]
  pinnedSessionIds: string[]
  selectedWorkspaceId: string | null
  selectedSessionId: string | null
  searchResultIds: string[]
  searchQuery: string
  searchState: 'idle' | 'searching' | 'results' | 'empty' | 'failed'
  draft: string
  error: string | null
  gatewayName: string | null
  running: boolean
  sending: boolean
  pendingQuestions: QuestionRequest[]
  pendingApprovals: ApprovalRequest[]
  conversationRevision: number
  model: ModelCatalog['current']
  modelCatalog: ModelCatalog | null
  canSelectModel: boolean
  permissions: SessionPermissions | null
  presets: PresetCatalog | null
  sessionPreset: SessionPresetState
  trajectory: TrajectorySummary | null
  trajectoryGroups: TrajectoryGroup[]
  viewMode: 'conversation' | 'trajectory'
  commandGroups: SlashCommandGroup[]
  theme: 'light' | 'dark'
  fontScale: number
  themePreference: 'system' | 'light' | 'dark'
  files: FileEntry[]
  filesPath: string
  filesTruncated: boolean
  filesLoading: boolean
  filesError: string | null
  canBrowseFiles: boolean
  changes: ChangesSummary | null
  activeDiff: ParsedDiff | null
  activeDiffIndex: number | null
  diffLoading: boolean
  diffError: string | null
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
  subagent: SubagentEntry | null
  capabilities: CapabilitySet
  hostVersion: string | null
  schedules: ScheduleList
  plugins: PluginCatalog | null
  sessionStats: SessionStatsState | null
}

export interface AppStoreOptions {
  createSocket: ConnectionOptions['createSocket']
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
  private drafts = new Map<string | null, ComposerDraft>()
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
  private pendingCreate: {requestId: string; text: string; draft: ComposerDraft | undefined} | null = null
  private modelCatalog: ModelCatalog | null = null
  private permissions: SessionPermissions | null = null
  private presets: PresetCatalog | null = null
  private defaultAgentPreset: string | null = null
  private draftAgentPreset: string | null = null
  private sessionAgentPresetId: string | null = null
  private sessionPresetLocked = false
  private sessionPresetKnown = false
  private sessionPresetSaving = false
  private pendingPresetQueryId: string | null = null
  private pendingPresetSelectId: string | null = null
  private sessionPresetSeq = -1
  private sessionPresetRevision = 0
  private lockedPresetSessions = new Set<string>()
  private viewMode: 'conversation' | 'trajectory' = 'conversation'
  private commandGroups: SlashCommandGroup[] = []
  private files: FileEntry[] = []
  private filesPath = ''
  private filesTruncated = false
  private filesError: string | null = null
  private changes: ChangesSummary | null = null
  private changesSeq: number | null = null
  private pendingChanges: {requestId: string; seq: number} | null = null
  private activeDiff: ParsedDiff | null = null
  private activeDiffIndex: number | null = null
  private pendingDiff: {requestId: string; seq: number; index: number} | null = null
  private diffError: string | null = null
  private pendingFileListId: string | null = null
  private changesSeqRequested: number | null = null
  private pendingScheduleId: string | null = null
  private speechAvailable = false
  private speechProviderId: string | undefined
  private speechLanguage: string | undefined
  private speechMaxSeconds = 120
  private sessionStats: SessionStatsState | null = null
  private pendingTranscript: {requestId: string; sessionId: string | null} | null = null
  private uploadsBySession = new Map<string, UploadDraft[]>()
  private tasksProjection: SessionTasksProjection = {seq: null, todos: []}
  private goalProjection: GoalProjection = {seq: null, goal: null}
  private teamProjection: TeamProjection = {
    seq: null, team: {enabled: false, leadSessionId: '', members: [], tasks: []},
  }
  private subagents: SubagentEntry[] = []
  private subagent: SubagentEntry | null = null
  private capabilities: CapabilitySet = capabilitiesFor([])
  private rawCapabilities: string[] = []
  private pendingTeamId: string | null = null
  private hostVersion: string | null = null
  private schedules: ScheduleList = {items: [], hasMore: false, conflict: false}
  private plugins: PluginCatalog | null = null
  private frameWaiters = new Map<string, FrameWaiter>()
  private downloadReads = new Map<string, FrameWaiter>()
  private preferences: import('../platform/preferences').Preferences = {theme: 'system', fontScale: 1}
  private systemIsDark = true
  private preferencesStore: import('../platform/preferences').PreferencesStore | null = null
  private pendingMessage: PendingMessage | null = null
  private timedOutMessages = new Set<string>()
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
      onState: state => {
        if (state !== 'connected') {
          this.endSend()
          this.timedOutMessages.clear()
          this.pendingTranscript = null
          const error = new Error('连接已断开')
          for (const waiter of this.frameWaiters.values()) waiter.reject(error)
          for (const waiter of this.downloadReads.values()) waiter.reject(error)
          if (this.pendingFileListId) {
            this.pendingFileListId = null
            this.filesError = error.message
          }
          if (this.pendingDiff) {
            this.pendingDiff = null
            this.diffError = error.message
          }
        }
        this.emit()
      },
      onFrame: frame => this.handleFrame(frame),
    })
  }

  get snapshot(): AppSnapshot {
    if (!this.snapshotCache) {
      this.snapshotCache = {
        connectionState: this.connection.state,
        connected: this.connection.state === 'connected',
        userDisconnected: this.userDisconnected,
        workspaces: this.state.workspaces,
        sessions: mergeCatalog(this.state, this.selectedWorkspaceId),
        pinnedSessionIds: this.state.pinnedSessionIds ?? [],
        selectedWorkspaceId: this.selectedWorkspaceId,
        selectedSessionId: this.selectedSessionId,
        searchResultIds: this.searchResultIds,
        searchQuery: this.searchQuery,
        searchState: this.searchState,
        draft: this.drafts.get(this.selectedSessionId)?.text ?? '',
        error: this.error || (this.connection.state === 'failed' ? this.connection.lastError : null),
        gatewayName: this.options.credential?.gatewayName ?? null,
        running: this.conversation.running,
        sending: this.pendingMessage !== null || this.pendingCreate !== null,
        pendingQuestions: this.pendingQuestions,
        pendingApprovals: this.pendingApprovals,
        conversationRevision: this.conversationRevision,
        model: this.modelCatalog?.current ?? null,
        modelCatalog: this.modelCatalog,
        canSelectModel: this.canSelectModel,
        permissions: this.permissions,
        presets: this.presets,
        sessionPreset: this.buildSessionPresetState(),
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
        filesTruncated: this.filesTruncated,
        filesLoading: this.pendingFileListId !== null,
        filesError: this.filesError,
        canBrowseFiles: this.canBrowseFiles,
        changes: this.changes,
        activeDiff: this.activeDiff,
        activeDiffIndex: this.activeDiffIndex,
        diffLoading: this.pendingDiff !== null,
        diffError: this.diffError,
        uploads: this.selectedSessionId ? this.uploadsBySession.get(this.selectedSessionId) ?? [] : [],
        tasks: this.tasksProjection.todos,
        tasksSeq: this.tasksProjection.seq,
        goal: this.goalProjection.goal,
        team: this.teamProjection.team,
        subagents: this.subagents,
        subagent: this.subagent,
        capabilities: this.capabilities,
        hostVersion: this.hostVersion,
        schedules: this.schedules,
        plugins: this.plugins,
        transcribing: this.pendingTranscript !== null,
        speechAvailable: this.speechAvailable,
        speechProviderId: this.speechProviderId,
        speechLanguage: this.speechLanguage,
        speechMaxSeconds: this.speechMaxSeconds,
        sessionStats: this.sessionStats,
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

  async connectStored({retry = true} = {}): Promise<boolean> {
    this.userDisconnected = false
    return this.connection.connectStored({retry})
  }

  async pair(payload: import('../gateway/types').PairingPayload, attemptId?: string): Promise<void> {
    this.userDisconnected = false
    return this.connection.pair(payload, attemptId)
  }

  resume(): void {
    if (this.userDisconnected) return
    if (this.connection.state === 'connected') {
      this.requestCatalog()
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

  private get usesMiniprogramGateway(): boolean {
    return this.rawCapabilities.includes('miniprogram-gateway-v1')
  }

  private get canSelectModel(): boolean {
    return !this.usesMiniprogramGateway || this.rawCapabilities.includes('session-model-catalog')
  }

  private get canBrowseFiles(): boolean {
    return !this.usesMiniprogramGateway || this.rawCapabilities.includes('file-downloads')
  }

  private requestCatalog(): void {
    this.connection.send(REQUESTS.workspaces())
    this.connection.send(REQUESTS.sessions())
    if (this.usesMiniprogramGateway) return
    this.connection.send(REQUESTS.agentPresets())
    this.connection.send(REQUESTS.defaults())
  }

  private handleFrame(frame: GatewayFrame) {
    const kind = frame.kind
    const sessionId = stringValue(frame.sessionId)

    if (kind === 'hello') {
      this.rawCapabilities = Array.isArray(frame.capabilities)
        ? frame.capabilities as string[] : []
      this.capabilities = capabilitiesFor(this.rawCapabilities)
      this.hostVersion = resolveHostVersion(frame)
      this.requestCatalog()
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
      const pending = this.pendingTranscript
      if (!pending || frame.requestId !== pending.requestId) return
      this.pendingTranscript = null
      const text = validateTranscript(frame)
      if (text) {
        const draft = this.drafts.get(pending.sessionId)?.text
        this.drafts.set(pending.sessionId, {text: draft ? `${draft}\n${text}` : text})
      }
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

    if ((kind === 'tasks-updated' || kind === 'tasks') && sessionId) {
      if (frame.parentSessionId !== undefined && frame.parentSessionId !== this.subagent?.parentSessionId) return
      this.applySessionProjections(sessionId, {
        todos: frame.todos,
        asOfSeq: typeof frame.asOfSeq === 'number' ? frame.asOfSeq : undefined,
      })
      this.emit()
      return
    }

    if ((kind === 'goal-updated' || kind === 'goal') && sessionId) {
      if (frame.parentSessionId !== undefined && frame.parentSessionId !== this.subagent?.parentSessionId) return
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
      const requestId = stringValue(frame.requestId)
      const waiter = requestId ? this.frameWaiters.get(requestId) : undefined
      if (waiter?.kind === kind) {
        waiter.resolve(frame)
        return
      }
      const code = stringValue(frame.code) ?? stringValue(objectValue(frame.result)?.code)
      if (code === 'schedule_conflict' && (!requestId || requestId.startsWith('schedule-delete-'))) {
        this.refreshScheduleConflict()
      } else if (kind === 'schedule-delete' || frame.deleted === true) {
        this.requestSchedules()
      }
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

    if (kind === 'file-download-chunk' || kind === 'file-download-cancelled') {
      const transferId = stringValue(frame.transferId)
      const waiter = transferId ? this.downloadReads.get(transferId) : undefined
      if (kind === 'file-download-cancelled') waiter?.reject(new Error('下载已取消'))
      else if (waiter && waiter.offset === frame.offset) waiter.resolve(frame)
      return
    }

    if (kind === 'file-download-opened' || kind === 'file-upload-opened' || kind === 'file-upload-chunk-accepted'
      || kind === 'file-upload-completed') {
      const requestId = stringValue(frame.requestId)
      const waiter = requestId ? this.frameWaiters.get(requestId) : undefined
      if (waiter && waiter.kind === kind) waiter.resolve(frame)
      return
    }

    if (kind === 'file-list') {
      const requestId = stringValue(frame.requestId)
      if (sessionId && sessionId !== this.selectedSessionId) return
      if (this.pendingFileListId && requestId && requestId !== this.pendingFileListId) return
      this.pendingFileListId = null
      this.filesError = null
      this.files = parseFileEntries(frame)
      this.filesPath = stringValue(frame.path) ?? ''
      this.filesTruncated = frame.truncated === true
      this.emit()
      return
    }

    if (kind === 'workspace-changes-summary') {
      const pending = this.pendingChanges
      const requestId = stringValue(frame.requestId)
      if (!pending || requestId !== pending.requestId || (sessionId && sessionId !== this.selectedSessionId)) return
      const summary = objectValue(frame.summary) ?? frame
      const seq = typeof frame.seq === 'number' ? frame.seq : pending.seq
      if (seq !== this.changesSeq) this.resetDiff()
      this.pendingChanges = null
      this.changesSeq = seq
      this.changes = parseChangesSummary(summary)
      this.emit()
      return
    }

    if (kind === 'workspace-changes-diff') {
      const requestId = stringValue(frame.requestId)
      const pending = this.pendingDiff
      if (!pending || requestId !== pending.requestId || (sessionId && sessionId !== this.selectedSessionId)
        || (typeof frame.seq === 'number' && frame.seq !== pending.seq)
        || (typeof frame.index === 'number' && frame.index !== pending.index)) return
      this.pendingDiff = null
      this.activeDiff = parseChangesDiff(objectValue(frame.diff) ?? frame)
      this.emit()
      return
    }

    if (kind === 'models') {
      if (sessionId && sessionId !== this.selectedSessionId) return
      this.modelCatalog = parseModels(frame)
      this.emit()
      return
    }

    if (kind === 'select-model') {
      if (sessionId && sessionId !== this.selectedSessionId) return
      const parsed = parseModels(frame)
      this.modelCatalog = this.modelCatalog
        ? {
          current: parsed.current ?? this.modelCatalog.current,
          routable: frame.routable === undefined ? this.modelCatalog.routable : parsed.routable,
          groups: parsed.groups.length > 0 ? parsed.groups : this.modelCatalog.groups,
        }
        : parsed
      this.emit()
      return
    }

    if (kind === 'permission-options') {
      this.permissions = parsePermissionOptions(frame)
      this.emit()
      return
    }

    if (kind === 'permission') {
      const parsed = parsePermissionOptions(frame)
      this.permissions = {
        options: parsed.options.length > 0 ? parsed.options : (this.permissions?.options ?? []),
        currentValue: parsed.currentValue ?? this.permissions?.currentValue ?? null,
      }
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

    if (kind === 'defaults') {
      const preset = stringValue(frame.agentPreset)
      if (preset !== undefined) this.defaultAgentPreset = preset || null
      this.emit()
      return
    }

    if (kind === 'session-agent-preset') {
      const requestId = stringValue(frame.requestId)
      if (sessionId && sessionId !== this.selectedSessionId) return
      if (requestId && this.pendingPresetQueryId && requestId !== this.pendingPresetQueryId) return
      this.pendingPresetQueryId = null
      const previous = this.sessionAgentPresetId
      const locked = frame.locked === true || (sessionId ? this.lockedPresetSessions.has(sessionId) : false)
      if (sessionId && locked) this.lockedPresetSessions.add(sessionId)
      this.sessionPresetLocked = locked
      const known = typeof frame.locked === 'boolean'
        && (frame.agentPreset == null || Boolean(stringValue(frame.agentPreset)?.trim()))
      this.sessionPresetKnown = known
      const nextPreset = stringValue(frame.agentPreset)?.trim() || null
      if (known && nextPreset) this.sessionAgentPresetId = nextPreset
      if (previous !== this.sessionAgentPresetId && this.selectedSessionId && !this.subagent) {
        this.connection.send(commandsRequest(this.selectedSessionId, 'zh-CN'))
      }
      this.emit()
      return
    }

    if (kind === 'select-agent-preset') {
      const requestId = stringValue(frame.requestId)
      if (sessionId && sessionId !== this.selectedSessionId) return
      if (requestId && this.pendingPresetSelectId && requestId !== this.pendingPresetSelectId) return
      this.pendingPresetSelectId = null
      this.sessionPresetSaving = false
      const nextPreset = stringValue(frame.agentPreset)?.trim() || null
      if (nextPreset) {
        this.sessionPresetRevision += 1
        this.sessionAgentPresetId = nextPreset
      }
      if (this.selectedSessionId && !this.subagent) {
        this.connection.send(commandsRequest(this.selectedSessionId, 'zh-CN'))
      }
      this.emit()
      return
    }

    if (kind === 'session-agent-preset-updated' && sessionId) {
      if (frame.locked === true) this.lockedPresetSessions.add(sessionId)
      if (sessionId !== this.selectedSessionId) return
      if (frame.locked === true) this.sessionPresetLocked = true
      const seq = typeof frame.seq === 'number' ? frame.seq : null
      if (seq !== null && seq <= this.sessionPresetSeq) return
      if (seq !== null) this.sessionPresetSeq = seq
      const nextPreset = stringValue(frame.agentPreset)?.trim() || null
      if (nextPreset) {
        this.sessionPresetRevision += 1
        this.sessionAgentPresetId = nextPreset
        if (!this.subagent) this.connection.send(commandsRequest(sessionId, 'zh-CN'))
      }
      this.emit()
      return
    }

    if ((kind === 'session-stats' || kind === 'context-usage') && (!sessionId || sessionId === this.selectedSessionId)) {
      const next = mergeSessionStats(this.sessionStats, frame)
      if (next !== this.sessionStats) {
        this.sessionStats = next
        this.emit()
      }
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
      const pending = this.pendingCreate
      if (createdId && pending && requestId === pending.requestId) {
        this.endSend()
        const chosenPreset = this.draftAgentPreset ?? this.defaultAgentPreset ?? this.presets?.defaultId ?? null
        this.draftAgentPreset = null
        const draft = this.drafts.get(null)
        if (draft) this.drafts.set(createdId, draft)
        this.drafts.delete(null)
        if (this.pendingTranscript?.sessionId === null) this.pendingTranscript.sessionId = createdId
        if (this.selectedSessionId === null) {
          this.selectSession(createdId)
          if (chosenPreset) this.sessionAgentPresetId = chosenPreset
          this.sessionPresetLocked = true
          this.lockedPresetSessions.add(createdId)
        }
        this.sendMessage(createdId, pending.text, pending.draft, [])
      }
      return
    }

    if (kind === 'sent') {
      if (sessionId) this.lockedPresetSessions.add(sessionId)
      if (sessionId && sessionId === this.selectedSessionId) this.sessionPresetLocked = true
      const pending = this.pendingMessage
      const requestId = stringValue(frame.requestId)
      // 兼容旧网关无 requestId 的回执，仍须匹配发送中的会话。
      if (pending && sessionId === pending.sessionId
        && (requestId === pending.requestId
          || (requestId === undefined && !this.timedOutMessages.has(sessionId)))) {
        this.endSend()
        if (pending.draft && this.drafts.get(pending.sessionId) === pending.draft) {
          this.drafts.delete(pending.sessionId)
        }
        if (pending.receipts.length > 0) {
          const uploads = this.uploadsBySession.get(pending.sessionId) ?? []
          const remaining = uploads.filter(upload =>
            upload.receiptId === null || !pending.receipts.includes(upload.receiptId))
          this.uploadsBySession.set(pending.sessionId, remaining)
        }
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
      const wasRunning = this.conversation.running
      const running = frame.running === true
      this.state = {...this.state, sessions: this.state.sessions.map(item =>
        item.sessionId === sessionId ? {...item, running} : item)}
      if (sessionId === this.selectedSessionId) {
        this.conversation.running = running
        if (wasRunning && !running && !this.subagent) {
          this.requestSessionStats()
        }
      }
      this.emit()
      return
    }

    if (kind === 'error') {
      const message = stringValue(frame.message)
      const requestType = stringValue(frame.requestType)
      const requestId = stringValue(frame.requestId)
      if (requestType === 'speech-transcribe') {
        if (this.pendingTranscript && requestId === this.pendingTranscript.requestId) {
          this.pendingTranscript = null
          this.error = message ?? '语音转写失败'
          this.emit()
        }
        return
      }
      if (requestType === 'speech-cancel') return
      if (requestType === 'speech-catalog' || requestType === 'speech-subscribe') {
        this.speechAvailable = false
        this.emit()
        return
      }
      if (requestType === 'session-stats' || requestType === 'context-usage') return
      const waiter = requestId ? this.frameWaiters.get(requestId) : undefined
      if (requestType === 'search' && this.searchInFlight) {
        this.searchInFlight = false
        this.searchState = 'failed'
        if (this.searchTimer) { clearTimeout(this.searchTimer); this.searchTimer = null }
      }
      if (requestType === 'history') {
        this.conversation.loadingOlder = false
      }
      if (requestType === 'file-list') {
        if (this.pendingFileListId && (!requestId || requestId === this.pendingFileListId)
          && (!sessionId || sessionId === this.selectedSessionId)) {
          this.pendingFileListId = null
          this.filesError = message ?? '加载文件列表失败'
          this.emit()
        }
        return
      }
      if (requestType === 'schedule-list') {
        this.pendingScheduleId = null
      }
      if (requestType === 'schedule-create' || requestType === 'schedule-edit'
        || requestType === 'schedule-delete') {
        if (waiter?.kind === requestType) {
          waiter.resolve(frame)
          return
        }
        if (frame.code === 'schedule_conflict' && (!requestId || requestId.startsWith('schedule-delete-'))) {
          this.refreshScheduleConflict()
        }
        if (requestId && !requestId.startsWith('schedule-delete-')) return
      }
      if (requestType === 'agent-team') this.pendingTeamId = null
      if (requestId && ((requestType === 'message' && requestId === this.pendingMessage?.requestId)
        || (requestType === 'session-create' && requestId === this.pendingCreate?.requestId))) {
        this.endSend()
        this.emit()
      }
      if (requestType === 'workspace-changes-summary' && requestId === this.pendingChanges?.requestId) {
        this.pendingChanges = null
      }
      if (requestType === 'workspace-changes-diff' && requestId === this.pendingDiff?.requestId) {
        this.pendingDiff = null
        this.diffError = message ?? '加载文件差异失败'
        this.emit()
        return
      }
      if (waiter && waiter.kind !== 'schedule-create' && waiter.kind !== 'schedule-edit') {
        waiter.reject(new Error(message ?? '网关请求失败'))
        return
      }
      if (requestType === 'file-download-read') {
        const transferId = stringValue(frame.transferId)
        // 旧网关读取失败时仅返回 sessionId，只有唯一匹配的请求可即时结束。
        const candidates = transferId ? [this.downloadReads.get(transferId)].filter(Boolean)
          : [...this.downloadReads.values()].filter(read => !sessionId || read.sessionId === sessionId)
        if (candidates.length === 1) candidates[0]?.reject(new Error(message ?? '读取文件失败'))
        return
      }
      if (requestType === 'session-agent-preset' && (!requestId || requestId === this.pendingPresetQueryId)) {
        this.pendingPresetQueryId = null
        this.sessionPresetKnown = false
        return
      }
      if (requestType === 'select-agent-preset' && (!requestId || requestId === this.pendingPresetSelectId)) {
        this.pendingPresetSelectId = null
        this.sessionPresetSaving = false
        if (frame.code === 'agent-preset/locked' && sessionId) {
          this.lockedPresetSessions.add(sessionId)
          if (sessionId === this.selectedSessionId) this.sessionPresetLocked = true
        }
        this.error = message ?? '切换预设模式失败'
        this.emit()
        return
      }
      if (requestType === 'file-download-cancel') return
      if (message) { this.error = message; this.emit() }
      return
    }

    if ((frame.parentSessionId === undefined || frame.parentSessionId === this.subagent?.parentSessionId)
      && this.conversation.acceptFrame(frame)) {
      if (sessionId && (kind === 'history' || kind === 'session-snapshot') && frame.projections) {
        this.applySessionProjections(sessionId, objectValue(frame.projections) ?? {})
      }
      this.conversationRevision += 1
      // 收到改动声明后自动拉摘要，让「本轮改动」有真实数据。
      const changesSeq = this.conversation.latestChangesSeq
      if (changesSeq !== null && changesSeq !== this.changesSeqRequested && this.requestChanges(changesSeq)) {
        this.changesSeqRequested = changesSeq
      }
      this.emit()
    }
  }

  selectWorkspace(workspaceId: string) {
    this.state = {...this.state, selectedWorkspaceId: workspaceId}
    this.emit()
  }

  selectSession(sessionId: string) {
    this.activateSession(sessionId, null)
  }

  selectSubagent(entry: SubagentEntry): boolean {
    if (!this.rawCapabilities.includes('subagent-conversations-v1')) return false
    const known = this.subagents.find(subagent => subagent.sessionId === entry.sessionId
      && subagent.parentSessionId === entry.parentSessionId)
    if (!known?.parentSessionId?.trim() || known.parentSessionId !== this.selectedSessionId
      || known.sessionId === known.parentSessionId || !['continuable', 'one-shot', 'unknown'].includes(known.mode)) return false
    this.activateSession(known.sessionId, known)
    return true
  }

  private activateSession(sessionId: string, subagent: SubagentEntry | null): void {
    if (this.selectedSessionId !== sessionId || this.subagent !== subagent) {
      this.resetSessionConfig()
      this.conversation.selectSession(null)
    }
    this.subagent = subagent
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
    if ('subagentCatalog' in values) this.subagents = parseSubagents({sessionId, subagentCatalog: values.subagentCatalog})
    const preset = stringValue(values.agentPreset)?.trim()
    if (preset && !this.sessionPresetKnown && !this.sessionPresetSaving && this.sessionPresetRevision === 0
      && (seq === null || seq > this.sessionPresetSeq)) {
      if (seq !== null) this.sessionPresetSeq = seq
      this.sessionAgentPresetId = preset
    }
  }

  requestTasks(): boolean {
    if (!this.selectedSessionId) return false
    return this.sendConversationRequest({type: 'tasks', sessionId: this.selectedSessionId,
      requestId: createRequestId('tasks')})
  }

  requestGoal(): boolean {
    if (!this.selectedSessionId) return false
    return this.sendConversationRequest({type: 'goal', sessionId: this.selectedSessionId,
      requestId: createRequestId('goal')})
  }

  requestTeam(): boolean {
    if (!this.selectedSessionId || this.subagent || !this.capabilities.team) return false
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
    if (!this.capabilities.schedule) return false
    const requestId = createRequestId('schedule')
    this.pendingScheduleId = requestId
    return this.connection.send(buildScheduleList(requestId, undefined, 100, 0))
  }

  private refreshScheduleConflict(): void {
    this.schedules = {...this.schedules, conflict: true}
    this.requestSchedules()
    this.emit()
  }

  editGoal(patch: {objective?: string; maxGoalRounds?: number | null}): boolean {
    const goal = this.goalProjection.goal
    if (!goal || !this.selectedSessionId || this.subagent) return false
    // 无实际改动时不提交，避免制造无意义的 CAS 冲突。
    if (!goalEditChanged(goal, patch)) return false
    return this.connection.send(buildGoalEdit(this.selectedSessionId, goal, patch))
  }

  goalAction(action: GoalAction): boolean {
    const goal = this.goalProjection.goal
    if (!goal || !this.selectedSessionId || this.subagent) return false
    return this.connection.send(buildGoalAction(this.selectedSessionId, goal, action))
  }

  async createSchedule(draft: ScheduleDraft): Promise<string | null> {
    if (!this.capabilities.schedule) return '当前网关不支持定时任务'
    const invalid = validateScheduleDraft(draft)
    if (invalid) return invalid
    const requestId = createRequestId('schedule-create')
    return this.saveSchedule('schedule-create', buildScheduleCreate(requestId, draft))
  }

  async editSchedule(item: ScheduleItem, draft: {title: string; prompt?: string; rule?: string}): Promise<string | null> {
    if (!this.capabilities.schedule) return '当前网关不支持定时任务'
    const patch = schedulePatchFromDraft(item, draft)
    if (!patch) return '没有需要保存的修改'
    const request = buildScheduleEditPayload(item, createRequestId('schedule-edit'), patch)
    return this.saveSchedule('schedule-edit', request, item.id)
  }

  private async saveSchedule(
    kind: 'schedule-create' | 'schedule-edit', request: {requestId: string}, expectedId?: string,
  ): Promise<string | null> {
    try {
      const frame = await this.requestFrame(request, this.frameWaiters, request.requestId,
        {kind}, '未收到定时任务保存回执，请刷新列表后重试')
      const result = objectValue(frame.result) ?? frame
      const code = stringValue(frame.code) ?? stringValue(result.code)
      if (code === 'schedule_conflict') {
        this.refreshScheduleConflict()
        return '任务已被修改，请核对最新内容后重试'
      }
      const id = stringValue(result.id) ?? stringValue(frame.id)
      if (frame.kind === 'error' || code || result.updated === false || !id || (expectedId && id !== expectedId)) {
        return stringValue(frame.message) ?? stringValue(result.message) ?? code ?? '保存定时任务失败'
      }
      this.requestSchedules()
      return null
    } catch (error) {
      return error instanceof Error ? error.message : '保存定时任务失败'
    }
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
    if (!this.capabilities.plugins) return false
    return this.connection.send(buildPluginCatalog(createRequestId('plugins')))
  }

  setPluginEnabled(name: string, enabled: boolean): boolean {
    // 只读目录（settingsWritable=false）不得发写请求。
    if (!this.plugins || !this.plugins.managementAvailable || !this.plugins.settingsWritable) return false
    if (this.usesMiniprogramGateway) {
      return this.connection.send({type: 'plugin-bundle-set-enabled', requestId: createRequestId('plugin'), name, enabled})
    }
    return this.connection.send(buildPluginSetEnabled(createRequestId('plugin'), name, enabled))
  }

  private resetSessionConfig() {
    this.modelCatalog = null
    this.permissions = null
    this.commandGroups = []
    this.sessionStats = null
    this.sessionAgentPresetId = null
    this.sessionPresetLocked = false
    this.sessionPresetKnown = false
    this.sessionPresetSaving = false
    this.pendingPresetQueryId = null
    this.pendingPresetSelectId = null
    this.sessionPresetSeq = -1
    this.sessionPresetRevision = 0
    this.files = []
    this.filesPath = ''
    this.filesTruncated = false
    this.filesError = null
    this.changes = null
    this.changesSeq = null
    this.pendingChanges = null
    this.changesSeqRequested = null
    this.resetDiff()
    this.pendingFileListId = null
    this.tasksProjection = {seq: null, todos: []}
    this.goalProjection = {seq: null, goal: null}
    this.teamProjection = {seq: null, team: {enabled: false, leadSessionId: '', members: [], tasks: []}}
    this.subagents = []
  }

  private openSession(sessionId: string) {
    this.sendConversationRequest(subscribeRequest(sessionId))
    const requestId = createRequestId('history')
    this.conversation.historyRequestId = requestId
    this.sendConversationRequest(historyRequest({sessionId, requestId}))
    this.requestSessionConfig()
  }

  private sendConversationRequest<T extends {sessionId?: string}>(request: T): boolean {
    const target = this.subagent
    if (target && target.sessionId === request.sessionId) {
      return this.connection.send({...request, parentSessionId: target.parentSessionId, subagentMode: target.mode})
    }
    return this.connection.send(request)
  }

  private isReadOnlySubagent(sessionId: string | null): boolean {
    return this.subagent !== null && this.subagent.sessionId === sessionId && !this.subagent.resumable
  }

  /** 首页「新建会话」：清空当前会话，首条指令只进入新建目标。 */
  startNewSession(): void {
    this.selectedSessionId = null
    this.subagent = null
    this.draftAgentPreset = null
    this.conversation.selectSession(null)
    if (this.pendingCreate) this.endSend()
    this.resetSessionConfig()
    this.drafts.delete(null)
    if (this.pendingTranscript?.sessionId === null) this.cancelTranscription(this.pendingTranscript.requestId)
    else this.emit()
  }

  /** 设置页确认清除：删除该主机凭证并停止自动重连。 */
  forgetHost(): void {
    this.userDisconnected = false
    this.endSend()
    this.drafts.clear()
    this.uploadsBySession.clear()
    this.connection.close()
    this.options.credential = null
    this.options.clearCredential?.()
    this.selectedSessionId = null
    this.subagent = null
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
    this.sendConversationRequest(historyRequest({
      sessionId: this.selectedSessionId,
      requestId,
      beforeSeq: this.conversation.nextBeforeSeq ?? undefined,
      historyFormatVersion: this.conversation.historyFormatVersion ?? undefined,
    }))
    this.emit()
  }

  setDraft(text: string) {
    if ((this.drafts.get(this.selectedSessionId)?.text ?? '') === text) return
    if (text) this.drafts.set(this.selectedSessionId, {text})
    else this.drafts.delete(this.selectedSessionId)
    this.emit()
  }

  /** 已上传完成、尚未随消息发送的文件回执。 */
  private readyReceipts(sessionId: string): string[] {
    return (this.uploadsBySession.get(sessionId) ?? [])
      .filter(draft => draft.status === 'ready' && draft.receiptId)
      .map(draft => draft.receiptId as string)
  }

  clearUploads(): void {
    if (this.selectedSessionId) this.uploadsBySession.delete(this.selectedSessionId)
    this.emit()
  }

  removeUpload(index: number): void {
    if (!this.selectedSessionId) return
    const current = this.uploadsBySession.get(this.selectedSessionId)
    if (!current || index < 0 || index >= current.length) return
    const next = current.filter((_, i) => i !== index)
    if (next.length > 0) this.uploadsBySession.set(this.selectedSessionId, next)
    else this.uploadsBySession.delete(this.selectedSessionId)
    this.emit()
  }

  private startSendTimer(message: string) {
    // 回执可能丢失：超时后释放，让用户能重试而不是永久卡住。
    this.sendTimer = setTimeout(() => {
      // 连接恢复前，同会话无 ID 的回执已无法区分旧请求和重试。
      if (this.pendingMessage) this.timedOutMessages.add(this.pendingMessage.sessionId)
      this.endSend()
      this.error = message
      this.emit()
    }, 15_000)
  }

  private endSend() {
    this.pendingMessage = null
    this.pendingCreate = null
    if (this.sendTimer) { clearTimeout(this.sendTimer); this.sendTimer = null }
  }

  private sendMessage(sessionId: string, text: string, draft: ComposerDraft | undefined, receipts: string[]): boolean {
    const requestId = createRequestId('msg')
    this.pendingMessage = {requestId, sessionId, draft, receipts}
    this.startSendTimer('未收到发送回执，请核对历史后重试')
    const sent = this.sendConversationRequest(messageRequest({sessionId, text, requestId, receipts}))
    return this.finishSendAttempt(sent)
  }

  private finishSendAttempt(sent: boolean): boolean {
    if (!sent) {
      this.endSend()
      this.error = '发送失败，草稿已保留'
    }
    this.emit()
    return sent
  }

  sendText(text: string): boolean {
    const trimmed = text.trim()
    if (!trimmed || this.isReadOnlySubagent(this.selectedSessionId)) return false
    if (this.connection.state !== 'connected') {
      this.error = '尚未连接网关，草稿已保留'
      this.emit()
      return false
    }
    // 同一请求在回执回来前不重复提交，避免重复入队。
    if (this.pendingMessage || this.pendingCreate) return false
    const currentDraft = this.drafts.get(this.selectedSessionId)
    const submitted = currentDraft?.text.trim() === trimmed ? currentDraft : undefined
    if (!this.selectedSessionId) {
      const requestId = createRequestId('create')
      this.pendingCreate = {requestId, text: trimmed, draft: submitted}
      this.startSendTimer('未收到会话创建回执，请重试')
      return this.finishSendAttempt(this.connection.send(createSession(
        this.selectedWorkspaceId ?? undefined,
        requestId,
        this.draftAgentPreset ?? this.defaultAgentPreset ?? this.presets?.defaultId ?? undefined,
      )))
    }
    const receipts = this.subagent ? [] : this.readyReceipts(this.selectedSessionId)
    return this.sendMessage(this.selectedSessionId, trimmed, submitted, receipts)
  }

  stop(): void {
    if (!this.selectedSessionId || this.isReadOnlySubagent(this.selectedSessionId)) return
    const request = sessionCancel(this.selectedSessionId)
    this.sendConversationRequest(this.subagent ? {...request, requestId: createRequestId('stop')} : request)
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
    if (!request || this.isReadOnlySubagent(request.sessionId)) return false
    const sent = this.sendConversationRequest(questionAnswer({rpcId, sessionId: request.sessionId, answers}))
    if (sent) this.error = null
    return sent
  }

  cancelQuestion(rpcId: string): boolean {
    const request = this.pendingQuestions.find(item => item.rpcId === rpcId)
    if (!request || this.isReadOnlySubagent(request.sessionId)) return false
    return this.sendConversationRequest(questionCancel(rpcId, request.sessionId))
  }

  respondApproval(rpcId: string, outcome: 'allowed-once' | 'rejected'): boolean {
    const request = this.pendingApprovals.find(item => item.rpcId === rpcId)
    if (!request || this.isReadOnlySubagent(request.sessionId)) return false
    return this.sendConversationRequest(approvalResponse({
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
    if (this.usesMiniprogramGateway) return false
    const sent = this.connection.send({type: 'speech-catalog', requestId: createRequestId('speech')})
    if (sent) this.connection.send({type: 'speech-subscribe', requestId: createRequestId('speech-sub')})
    return sent
  }

  /** 由平台层完成采样与 WAV 封装后调用；这里只负责请求与回填。 */
  transcribe(requestId: string, audioBase64: string, providerId?: string, language?: string): boolean {
    const id = requestId.trim()
    if (!id || id.length > 128 || this.pendingTranscript) return false
    this.pendingTranscript = {requestId: id, sessionId: this.selectedSessionId}
    if (!this.connection.send(transcribeRequest({requestId: id, audioBase64, providerId, language}))) {
      this.pendingTranscript = null
      return false
    }
    this.emit()
    return true
  }

  cancelTranscription(targetRequestId: string): void {
    const id = targetRequestId.trim()
    if (id !== this.pendingTranscript?.requestId) return
    this.pendingTranscript = null
    this.connection.send({type: 'speech-cancel', requestId: createRequestId('cancel'),
      targetRequestId: id})
    this.emit()
  }

  /** 供上传状态机发送底层帧；不经过草稿与命令通道。 */
  sendRaw(frame: object): boolean {
    return this.connection.send(frame)
  }

  private requestFrame(
    request: object, waiters: Map<string, FrameWaiter>, key: string,
    match: Pick<FrameWaiter, 'kind' | 'sessionId' | 'offset'>, timeoutMessage: string,
  ): Promise<GatewayFrame> {
    return new Promise((resolve, reject) => {
      const waiter: FrameWaiter = {
        ...match,
        resolve: value => { finish(); resolve(value) },
        reject: error => { finish(); reject(error) },
      }
      const finish = () => {
        clearTimeout(timer)
        waiters.delete(key)
      }
      const timer = setTimeout(() => waiter.reject(new Error(timeoutMessage)), 30_000)
      waiters.set(key, waiter)
      try {
        if (!this.connection.send(request)) waiter.reject(new Error('连接已断开'))
      } catch (error) {
        waiter.reject(error instanceof Error ? error : new Error('发送请求失败'))
      }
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
    if (this.subagent) throw new Error('子会话不支持上传文件')
    const sessionId = this.selectedSessionId
    const id = Symbol()
    const draft: UploadDraft = {
      id, name: input.name, size: input.size, status: 'opening', confirmedBytes: 0, receiptId: null,
    }
    this.uploadsBySession.set(sessionId, [...this.uploadsBySession.get(sessionId) ?? [], draft])
    const update = (patch: Partial<UploadDraft>) => {
      const uploads = this.uploadsBySession.get(sessionId)
      if (!uploads?.some(item => item.id === id)) return
      this.uploadsBySession.set(sessionId, uploads.map(item => item.id === id ? {...item, ...patch} : item))
      if (sessionId === this.selectedSessionId) this.emit()
    }
    this.emit()

    try {
      const openId = createRequestId('upload')
      const opened = await this.requestFrame(
        buildUploadOpenRequest(sessionId, input.name, input.size, input.sha256, openId),
        this.frameWaiters, openId, {kind: 'file-upload-opened'}, '上传超时')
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
        const accepted = await this.requestFrame(
          buildUploadChunkRequest(uploadId, offset, read.data, chunkId),
          this.frameWaiters, chunkId, {kind: 'file-upload-chunk-accepted'}, '上传超时')
        const nextOffset = typeof accepted.nextOffset === 'number' ? accepted.nextOffset : null
        if (nextOffset !== offset + length) throw new Error('宿主确认的偏移不一致')
        offset = nextOffset
      }

      update({status: 'committing', confirmedBytes: input.size})
      const finishId = createRequestId('finish')
      const completed = await this.requestFrame(buildUploadFinishRequest(uploadId, finishId),
        this.frameWaiters, finishId, {kind: 'file-upload-completed'}, '上传超时')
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
    if (!this.canBrowseFiles || !this.selectedSessionId || this.subagent) return false
    const requestId = createRequestId('files')
    this.pendingFileListId = requestId
    this.filesError = null
    const sent = this.connection.send(buildFileListRequest(this.selectedSessionId, path, requestId))
    if (!sent) {
      this.pendingFileListId = null
      this.filesError = '连接尚未就绪'
    }
    this.emit()
    return sent
  }

  requestChanges(seq: number): boolean {
    if (this.usesMiniprogramGateway || !this.selectedSessionId || this.subagent) return false
    const requestId = createRequestId('changes')
    this.pendingChanges = {requestId, seq}
    const sent = this.connection.send(buildChangesSummaryRequest(this.selectedSessionId, seq, requestId))
    if (!sent) this.pendingChanges = null
    return sent
  }

  requestChangesDiff(_seq: number, index: number): boolean {
    return this.openChangesDiff(index)
  }

  openChangesDiff(index: number): boolean {
    const seq = this.changesSeq
    if (!this.selectedSessionId || seq === null) return false
    if ((this.changes?.files ?? []).every(file => file.originalIndex !== index)) return false
    const requestId = createRequestId('diff')
    this.resetDiff()
    this.activeDiffIndex = index
    this.pendingDiff = {requestId, seq, index}
    const sent = this.connection.send(buildChangesDiffRequest(this.selectedSessionId, seq, index, requestId))
    if (!sent) {
      this.pendingDiff = null
      this.diffError = '连接已断开'
    }
    this.emit()
    return sent
  }

  /**
   * 通过 file-download-open/read 分块取回文件，再交给平台保存与预览。
   * 文本类直接返回预览内容，避免让用户下载后才能看。
   */
  async downloadFile(path: string): Promise<{kind: 'saved'; path: string} | {kind: 'text'; preview: string} | null> {
    if (!this.canBrowseFiles || !this.selectedSessionId || this.subagent) return null
    const sessionId = this.selectedSessionId
    let transferId: string | undefined
    try {
      const openId = createRequestId('download')
      const opened = await this.requestFrame(buildDownloadOpenRequest(sessionId, path, openId),
        this.frameWaiters, openId, {kind: 'file-download-opened'}, '打开下载超时')
      transferId = stringValue(opened.transferId)
      if (!transferId) throw new Error('宿主未返回 transferId')
      const {size, chunkBytes} = opened
      if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0
        || typeof chunkBytes !== 'number' || !Number.isSafeInteger(chunkBytes) || chunkBytes <= 0) {
        throw new Error('宿主报告的文件大小无效')
      }
      if (this.usesMiniprogramGateway && size > MAX_MINIPROGRAM_PREVIEW_BYTES) {
        throw new Error('文件超过 32 MB 预览上限')
      }

      const chunks: Uint8Array[] = []
      let offset = 0
      let expectedHash: string | undefined
      while (true) {
        const chunk = await this.requestFrame(buildDownloadReadRequest(transferId, offset),
          this.downloadReads, transferId, {kind: 'file-download-chunk', sessionId, offset}, '下载超时')
        const data = stringValue(chunk.data)
        if (data === undefined || data.length % 4 !== 0 || /[^a-zA-Z0-9+/=]|=[^=]|={3}/.test(data)) {
          throw new Error('文件分块编码无效')
        }
        const bytes = base64ToBytes(data)
        offset += bytes.length
        if (bytes.length > chunkBytes || offset > size || (chunk.eof !== true && bytes.length === 0)) {
          throw new Error('下载文件大小与宿主报告不一致')
        }
        chunks.push(bytes)
        if (chunk.eof === true) {
          expectedHash = stringValue(chunk.sha256)?.toLowerCase()
          break
        }
      }
      if (offset !== size) throw new Error('下载文件大小与宿主报告不一致')
      const merged = concatBytes(chunks)
      if (expectedHash !== sha256Hex(merged)) throw new Error('下载文件摘要校验失败')
      transferId = undefined
      const name = stringValue(opened.name) ?? path.split('/').pop() ?? 'file.txt'
      if (isTextLike(name)) {
        return {kind: 'text', preview: new TextDecoderLike().decode(merged.subarray(0, 16_000)).slice(0, 4000)}
      }
      const saved = await saveTempFile(name, merged)
      return {kind: 'saved', path: saved}
    } catch (error) {
      if (transferId) {
        try { this.connection.send({type: 'file-download-cancel', transferId}) } catch { /* 网关断开时会回收传输。 */ }
      }
      this.error = error instanceof Error ? error.message : '下载失败'
      this.emit()
      return null
    }
  }

  closeDiff(): void {
    this.resetDiff()
    this.emit()
  }

  private resetDiff(): void {
    this.activeDiff = null
    this.activeDiffIndex = null
    this.pendingDiff = null
    this.diffError = null
  }

  resyncSession(sessionId: string): void {
    this.conversation.selectSession(null)
    this.conversation.selectSession(sessionId)
    this.openSession(sessionId)
    this.emit()
  }

  renameSession(sessionId: string, title: string): boolean {
    if (this.subagent?.sessionId === sessionId) return false
    const trimmed = title.trim()
    if (!trimmed) return false
    return this.connection.send(renameSession(sessionId, trimmed))
  }

  togglePinned(sessionId: string): boolean {
    if (this.subagent?.sessionId === sessionId) return false
    const pinned = (this.state.pinnedSessionIds ?? []).includes(sessionId)
    return this.connection.send(setSessionPinned(sessionId, !pinned, createRequestId('pin')))
  }

  archiveSession(sessionId: string): boolean {
    if (this.subagent?.sessionId === sessionId) return false
    return this.connection.send(archiveSession(sessionId))
  }

  selectModel(provider: string, model: string, reasoningEffort: string | null): boolean {
    if (!this.canSelectModel || !this.selectedSessionId || this.subagent) return false
    return this.connection.send(selectModel(this.selectedSessionId, provider, model, reasoningEffort))
  }

  selectPermission(value: string): boolean {
    if (!this.selectedSessionId || this.subagent) return false
    if (this.usesMiniprogramGateway) {
      return this.connection.send({type: 'permission', sessionId: this.selectedSessionId, name: value})
    }
    return this.connection.send(permissionRequest(this.selectedSessionId, value))
  }

  private buildSessionPresetState(): SessionPresetState {
    const defaultId = this.defaultAgentPreset ?? this.presets?.defaultId ?? null
    const session = this.selectedSessionId
      ? this.state.sessions.find(item => item.sessionId === this.selectedSessionId)
      : null
    const agentPreset = this.selectedSessionId
      ? (this.sessionAgentPresetId ?? session?.agentPreset ?? defaultId)
      : (this.draftAgentPreset ?? defaultId)
    const locked = this.selectedSessionId
      ? (this.sessionPresetLocked || this.lockedPresetSessions.has(this.selectedSessionId)
        || (session !== null && session !== undefined && !session.blank))
      : false
    const modeEnabled = this.presets?.modeSelectionEnabled !== false
    const hasCatalog = (this.presets?.items.length ?? 0) > 0
    const canSelect = this.connection.state === 'connected'
      && !this.subagent
      && modeEnabled
      && hasCatalog
      && !locked
      && !this.conversation.running
      && !this.sessionPresetSaving
      && (!this.selectedSessionId || (this.capabilities.sessionAgentPreset && this.sessionPresetKnown))
    return {
      sessionId: this.selectedSessionId,
      agentPreset,
      locked,
      saving: this.sessionPresetSaving,
      canSelect,
    }
  }

  selectSessionAgentPreset(presetId: string): boolean {
    const preset = this.presets?.items.find(item => item.id === presetId && !item.broken)
    if (!preset) return false
    const state = this.buildSessionPresetState()
    if (!state.canSelect) return false
    if (!this.selectedSessionId) {
      this.draftAgentPreset = presetId
      this.emit()
      return true
    }
    if (presetId === state.agentPreset) return true
    const requestId = createRequestId('preset-select')
    this.pendingPresetSelectId = requestId
    this.sessionPresetSaving = true
    this.emit()
    const sent = this.connection.send(selectAgentPresetRequest(this.selectedSessionId, presetId, requestId))
    if (!sent) {
      this.pendingPresetSelectId = null
      this.sessionPresetSaving = false
      this.emit()
    }
    return sent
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
    if (!this.selectedSessionId || this.subagent) return
    if (this.usesMiniprogramGateway) {
      if (this.canSelectModel) this.connection.send(REQUESTS.models(this.selectedSessionId))
      if (this.rawCapabilities.includes('session-config-v1')) {
        this.connection.send(REQUESTS.permissionOptions(this.selectedSessionId))
      }
      if (this.rawCapabilities.includes('session-stats-v1')) this.requestSessionStats()
      if (this.capabilities.commands) this.connection.send(commandsRequest(this.selectedSessionId, 'zh-CN'))
      return
    }
    this.connection.send(REQUESTS.permissionOptions(this.selectedSessionId))
    this.connection.send(REQUESTS.models(this.selectedSessionId))
    this.connection.send(commandsRequest(this.selectedSessionId, 'zh-CN'))
    if (!this.presets) this.connection.send(REQUESTS.agentPresets())
    if (!this.defaultAgentPreset) this.connection.send(REQUESTS.defaults())
    if (this.capabilities.sessionAgentPreset) {
      const requestId = createRequestId('preset')
      this.pendingPresetQueryId = requestId
      this.connection.send(sessionAgentPresetRequest(this.selectedSessionId, requestId))
    }
    this.requestSessionStats()
  }

  requestSessionStats(): void {
    if ((this.usesMiniprogramGateway && !this.rawCapabilities.includes('session-stats-v1'))
      || !this.selectedSessionId || this.subagent) return
    this.connection.send({type: 'session-stats', sessionId: this.selectedSessionId})
    this.connection.send({type: 'context-usage', sessionId: this.selectedSessionId})
  }

  /** Host 命令必须走 command-execute，不能塞进 message。 */
  runCommand(line: string): boolean {
    if (!this.selectedSessionId || this.subagent || !line.startsWith('/')) return false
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
