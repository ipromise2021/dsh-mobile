import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface TeamMember {
  id: string
  name: string
  role: string
  identityName?: string
  sessionId?: string
}

export interface TeamTask {
  id: string
  subject: string
  description: string
  status: string
  ownerId?: string
  ownerName?: string
  blockedBy: string[]
  ready: boolean
  writeScopes: string[]
}

export interface Team {
  enabled: boolean
  leadSessionId: string
  members: TeamMember[]
  tasks: TeamTask[]
}

export interface TeamProjection {
  seq: number | null
  team: Team
}

const STATUS_LABELS: Record<string, string> = {
  pending: '待处理',
  ready: '可开始',
  in_progress: '进行中',
  blocked: '被阻塞',
  completed: '已完成',
  cancelled: '已取消',
  failed: '失败',
}

export function taskStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status
}

export function parseTeam(frame: unknown): Team {
  const value = objectValue(frame) ?? {}
  return {
    enabled: value.enabled === true,
    leadSessionId: stringValue(value.leadSessionId) ?? '',
    members: arrayValue(value.members).flatMap(member => {
      const item = objectValue(member)
      const id = stringValue(item?.id)
      if (!item || !id) return []
      return [{
        id,
        name: stringValue(item.name) ?? id,
        role: stringValue(item.role) ?? 'member',
        identityName: stringValue(item.identityName),
        sessionId: stringValue(item.sessionId),
      }]
    }),
    tasks: arrayValue(value.tasks).flatMap(task => {
      const item = objectValue(task)
      const id = stringValue(item?.id)
      if (!item || !id) return []
      return [{
        id,
        subject: stringValue(item.subject) ?? id,
        description: stringValue(item.description) ?? '',
        status: stringValue(item.status) ?? 'pending',
        ownerId: stringValue(item.ownerId),
        ownerName: stringValue(item.ownerName),
        blockedBy: arrayValue(item.blockedBy).filter((v): v is string => typeof v === 'string'),
        ready: item.ready === true,
        writeScopes: arrayValue(item.writeScopes).filter((v): v is string => typeof v === 'string'),
      }]
    }),
  }
}

/** 负责人优先按 ownerId 匹配，其次按 identityName / name 唯一匹配。 */
export function ownerDisplayName(task: TeamTask, members: TeamMember[]): string | null {
  if (task.ownerId) {
    const matched = members.find(member => member.id === task.ownerId)
    if (matched) return matched.name
  }
  if (task.ownerName) {
    const matched = members.filter(member =>
      (member.identityName ?? member.name) === task.ownerName)
    if (matched.length === 1) return matched[0].name
    return task.ownerName
  }
  return task.ownerId ?? null
}

export function unassignedTasks(team: Team): TeamTask[] {
  return team.tasks.filter(task => !task.ownerId && !task.ownerName)
}

export function teamTasks(team: Team, ownerId: string): TeamTask[] {
  const member = team.members.find(item => item.id === ownerId)
  return team.tasks.filter(task => {
    if (task.ownerId) return task.ownerId === ownerId
    if (!task.ownerName || !member) return false
    return (member.identityName ?? member.name) === task.ownerName
  })
}

export interface SubagentEntry {
  sessionId: string
  name: string
  mode: string
  parentSessionId?: string
  resumable: boolean
}

export function parseSubagents(frame: unknown): SubagentEntry[] {
  const value = objectValue(frame) ?? {}
  const parentSessionId = stringValue(value.sessionId)
  const items = arrayValue(value.subagents ?? value.items ?? value.subagentCatalog)
  return items.flatMap(entry => {
    const item = objectValue(entry)
    const sessionId = stringValue(item?.sessionId) ?? stringValue(item?.id)
    if (!item || !sessionId) return []
    const mode = stringValue(item.mode) ?? 'unknown'
    return [{
      sessionId,
      name: stringValue(item.name) ?? sessionId,
      mode,
      parentSessionId: parentSessionId ?? stringValue(item.parentSessionId),
      // 只有 continuable 才能继续对话与停止。
      resumable: mode === 'continuable',
    }]
  })
}

/**
 * 投影按 asOfSeq 单调推进；null 表示该投影失效，但不回退水位。
 */
export function applyTeamProjection(
  current: TeamProjection,
  incoming: {seq: number | null; team: Team | null},
): TeamProjection {
  const seq = incoming.seq
  if (seq !== null && current.seq !== null && seq < current.seq) return current
  return {
    seq: seq ?? current.seq,
    team: incoming.team ?? {enabled: false, leadSessionId: '', members: [], tasks: []},
  }
}
