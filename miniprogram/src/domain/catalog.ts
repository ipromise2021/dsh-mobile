import type { SessionSummary, Workspace } from '../gateway/types'
import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface CatalogState {
  workspaces: Workspace[]
  sessions: SessionSummary[]
  archivedSessionIds: string[]
  pinnedSessionIds?: string[]
  selectedWorkspaceId?: string | null
}

export function sessionTitle(session: SessionSummary): string {
  return session.title?.trim() || '新会话'
}

export function mergeCatalog(state: CatalogState, workspaceId: string | null | undefined): SessionSummary[] {
  const workspace = state.workspaces.find(item => item.workspaceId === workspaceId)
    ?? state.workspaces[0]
  if (!workspace) return []
  const archived = new Set(state.archivedSessionIds)
  const pinned = state.pinnedSessionIds ?? []
  const members = new Set(workspace.sessionIds)
  return state.sessions
    .filter(session => members.has(session.sessionId) && !archived.has(session.sessionId))
    .sort((left, right) => {
      const leftPin = pinned.indexOf(left.sessionId)
      const rightPin = pinned.indexOf(right.sessionId)
      if (leftPin >= 0 || rightPin >= 0) {
        if (leftPin < 0) return 1
        if (rightPin < 0) return -1
        return leftPin - rightPin
      }
      return right.updatedAt - left.updatedAt
    })
}

export function applyRenamed(
  sessions: SessionSummary[],
  sessionId: string,
  title: string,
): SessionSummary[] {
  return sessions.map(item => item.sessionId === sessionId ? {...item, title} : item)
}

export function applyPinned(
  sessions: SessionSummary[],
  pinnedSessionIds: string[],
): SessionSummary[] {
  const order = new Map(pinnedSessionIds.map((id, index) => [id, index]))
  return sessions.slice().sort((left, right) => {
    const leftIndex = order.get(left.sessionId)
    const rightIndex = order.get(right.sessionId)
    if (leftIndex === undefined && rightIndex === undefined) return 0
    if (leftIndex === undefined) return 1
    if (rightIndex === undefined) return -1
    return leftIndex - rightIndex
  })
}

export function parseArchived(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
}

export function parsePinned(value: unknown): string[] {
  return parseArchived(value)
}

export function parseWorkspaces(items: unknown[]): Workspace[] {
  return items.flatMap(item => {
    const value = objectValue(item)
    const workspaceId = stringValue(value?.workspaceId)
    if (!value || !workspaceId) return []
    return [{
      workspaceId,
      path: stringValue(value.path) ?? '',
      title: stringValue(value.title) ?? workspaceId,
      sessionIds: arrayValue(value.sessionIds).filter((id): id is string => typeof id === 'string'),
    }]
  })
}

export function parseSessions(items: unknown[]): SessionSummary[] {
  return items.flatMap(item => {
    const value = objectValue(item)
    const sessionId = stringValue(value?.sessionId)
    if (!value || !sessionId) return []
    const projections = objectValue(value.projections)
    const values = objectValue(projections?.values)
    return [{
      sessionId,
      title: stringValue(values?.title) ?? '',
      updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
      running: value.running === true,
      blank: value.blank === true,
      cwd: stringValue(value.cwd),
      agentPreset: stringValue(values?.agentPreset) ?? stringValue(value.agentPreset),
    }]
  })
}
