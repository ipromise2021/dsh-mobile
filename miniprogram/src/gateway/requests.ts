export const CLIENT_TIME_ZONE = 'Asia/Shanghai'

export interface QuestionAnswerInput {
  id: string
  selected: string[]
  custom?: string
}

let counter = 0

export function createRequestId(prefix: string): string {
  counter += 1
  return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`
}

export interface MessageRequest {
  type: 'message'
  sessionId?: string
  workspaceId?: string
  requestId: string
  text: string
  images: never[]
  files?: {receiptId: string}[]
  mode: 'queue' | 'steer'
  clientTimeZone: string
}

export function messageRequest(input: {
  sessionId?: string
  workspaceId?: string
  text: string
  requestId: string
  mode?: 'queue' | 'steer'
  receipts?: string[]
}): MessageRequest {
  const receipts = input.receipts ?? []
  return {
    type: 'message',
    ...(input.sessionId ? {sessionId: input.sessionId} : {workspaceId: input.workspaceId}),
    requestId: input.requestId,
    text: input.text,
    images: [],
    ...(receipts.length > 0 ? {files: receipts.map(receiptId => ({receiptId}))} : {}),
    mode: input.mode ?? 'queue',
    clientTimeZone: CLIENT_TIME_ZONE,
  }
}

export function historyRequest(input: {
  sessionId: string
  beforeSeq?: number
  historyFormatVersion?: number
  maxMessages?: number
  requestId?: string
}) {
  return {
    type: 'history',
    sessionId: input.sessionId,
    ...(input.requestId ? {requestId: input.requestId} : {}),
    view: 'conversation',
    maxMessages: input.maxMessages ?? 60,
    maxBytes: 4 * 1024 * 1024,
    ...(input.beforeSeq !== undefined && input.historyFormatVersion !== undefined
      ? {beforeSeq: input.beforeSeq, historyFormatVersion: input.historyFormatVersion}
      : {}),
  }
}

export function subscribeRequest(sessionId: string) {
  return {type: 'subscribe', sessionId, assistantStream: true}
}

export function createSession(workspaceId: string | undefined, requestId: string, agentPreset?: string) {
  return {
    type: 'session-create',
    requestId,
    ...(workspaceId ? {workspaceId} : {}),
    ...(agentPreset ? {agentPreset} : {}),
  }
}

export function sessionCancel(sessionId: string) {
  return {type: 'session-cancel', sessionId}
}

export function searchRequest(query: string, requestId: string) {
  return {type: 'search', query, requestId}
}

export function questionAnswer(input: {
  rpcId: string
  sessionId: string
  answers: QuestionAnswerInput[]
}) {
  return {
    type: 'question-answer',
    rpcId: input.rpcId,
    sessionId: input.sessionId,
    answers: input.answers,
  }
}

export function questionCancel(rpcId: string, sessionId: string) {
  return {type: 'question-cancel', rpcId, sessionId}
}

export function approvalResponse(input: {
  rpcId: string
  sessionId: string
  approvalId: string
  outcome: 'allowed-once' | 'rejected'
}) {
  return {
    type: 'approval-response',
    rpcId: input.rpcId,
    sessionId: input.sessionId,
    approvalId: input.approvalId,
    outcome: input.outcome,
  }
}

export function renameSession(sessionId: string, title: string) {
  return {type: 'session-rename', sessionId, title: title.trim()}
}

export function archiveSession(sessionId: string) {
  return {type: 'session-archive', sessionId}
}

export function setSessionPinned(sessionId: string, pinned: boolean, requestId: string) {
  return {type: 'session-pin', sessionId, pinned, requestId}
}

export function sessionAgentPresetRequest(sessionId: string, requestId: string) {
  return {type: 'session-agent-preset', sessionId, requestId} as const
}

export function selectAgentPresetRequest(sessionId: string, agentPreset: string, requestId: string) {
  return {type: 'select-agent-preset', sessionId, agentPreset, requestId} as const
}

export const REQUESTS = {
  workspaces: () => ({type: 'workspaces'} as const),
  sessions: () => ({type: 'sessions'} as const),
  models: (sessionId: string) => ({type: 'models', sessionId} as const),
  permissionOptions: (sessionId: string) => ({type: 'permission-options', sessionId} as const),
  agentPresets: () => ({type: 'agent-presets'} as const),
  defaults: () => ({type: 'defaults'} as const),
}
