import type { ConversationItem, ConversationKind } from './events'

export interface TrajectoryNode {
  id: string
  itemId: string
  kind: ConversationKind
  title: string
  text: string
  epochSeconds: number
  isError: boolean
}

export interface TrajectoryGroup {
  turn: number | null
  nodes: TrajectoryNode[]
  startedAt: number
  endedAt: number
}

export interface TrajectorySummary {
  turns: number
  toolCalls: number
  failedTools: number
  durationSeconds: number
}

/** 只投影已有条目，不重新解释协议；turn 缺失时归入最近一轮。 */
export function buildTrajectory(items: ConversationItem[]): TrajectoryGroup[] {
  const groups: TrajectoryGroup[] = []
  let current: TrajectoryGroup | null = null

  let lastTurn: number | null = null
  for (const item of items) {
    const startsNewGroup = item.turn !== undefined && item.turn !== lastTurn
    if (groups.length === 0 || startsNewGroup) {
      lastTurn = item.turn ?? lastTurn
      const group: TrajectoryGroup = {
        turn: lastTurn,
        nodes: [],
        startedAt: item.epochSeconds,
        endedAt: item.epochSeconds,
      }
      groups.push(group)
    }
    const group = groups[groups.length - 1]
    group.nodes.push({
      id: `trajectory-${item.id}`,
      itemId: item.id,
      kind: item.kind,
      title: item.title,
      text: item.text,
      epochSeconds: item.epochSeconds,
      isError: item.isError === true,
    })
    group.endedAt = Math.max(group.endedAt, item.epochSeconds)
    group.startedAt = Math.min(group.startedAt, item.epochSeconds)
  }

  return groups
}

export function summarizeTrajectory(items: ConversationItem[]): TrajectorySummary {
  if (items.length === 0) {
    return {turns: 0, toolCalls: 0, failedTools: 0, durationSeconds: 0}
  }
  const groups = buildTrajectory(items)
  const tools = items.filter(item => item.kind === 'tool')
  const timestamps = items.map(item => item.epochSeconds).filter(value => value > 0)
  const durationSeconds = timestamps.length > 1
    ? Math.max(...timestamps) - Math.min(...timestamps)
    : 0
  return {
    turns: groups.length,
    toolCalls: tools.length,
    failedTools: tools.filter(item => item.isError).length,
    durationSeconds,
  }
}
