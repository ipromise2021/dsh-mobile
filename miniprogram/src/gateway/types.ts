export type JsonObject = Record<string, unknown>

export interface PairingPayload {
  version: 2
  publicUrl: string
  pairingCode: string
  expiresAt: number
  authorizationHeader?: true
  gatewayId?: string
  gatewayName?: string
  endpoints?: string[]
}

export interface StoredConnection {
  endpoint: string
  token: string
  authorizationHeader?: true
  gatewayId?: string
  gatewayName?: string
  deviceName: string
}

export interface GatewayFrame extends JsonObject {
  kind: string
  sessionId?: string
  requestId?: string
}

export interface RawSessionEvent {
  type: string
  seq: number
  time: number
  data: JsonObject
}

export interface Workspace {
  workspaceId: string
  path: string
  title: string
  sessionIds: string[]
}

export interface SessionSummary {
  sessionId: string
  title: string
  updatedAt: number
  running: boolean
  blank: boolean
  cwd?: string
  agentPreset?: string
}

export interface QuestionOption { label: string; description?: string }
export interface Question {
  id: string
  header?: string
  question: string
  detail?: string
  options?: QuestionOption[]
  multiSelect?: boolean
}
export interface QuestionRequest {
  rpcId: string
  sessionId: string
  questions: Question[]
}
export interface ApprovalRequest {
  rpcId: string
  sessionId: string
  approvalId: string
  toolName: string
  reason?: string
  displayReason?: Record<string, string>
}

export function objectValue(value: unknown): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonObject : undefined
}

export function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

export function arrayValue(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}
