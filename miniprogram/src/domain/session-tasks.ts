import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface SessionTask {
  content: string
  status: string
}

export interface TaskProgress {
  done: number
  total: number
  percent: number
}

export interface SessionTasksProjection {
  seq: number | null
  todos: SessionTask[]
}

export interface Goal {
  id: string
  revision: number
  objective: string
  phase: string
  maxGoalRounds: number | null
  roundsStarted: number
}

export interface GoalProjection {
  seq: number | null
  goal: Goal | null
}

const GOAL_PHASES: Record<string, string> = {
  active: '进行中',
  paused: '已暂停',
  completed: '已完成',
  blocked: '受阻',
  cleared: '已清除',
}

export function goalPhaseLabel(phase: string): string {
  return GOAL_PHASES[phase] ?? phase
}

export function parseTodos(frame: unknown): SessionTask[] {
  const value = objectValue(frame) ?? {}
  return arrayValue(value.todos).flatMap(task => {
    const item = objectValue(task)
    const content = stringValue(item?.content)
    if (!item || !content) return []
    return [{content, status: stringValue(item.status) ?? 'pending'}]
  })
}

export function taskProgress(todos: SessionTask[]): TaskProgress {
  const total = todos.length
  if (total === 0) return {done: 0, total: 0, percent: 0}
  const done = todos.filter(task => task.status === 'completed').length
  return {done, total, percent: Math.round((done / total) * 100)}
}

/** 缺少 todos 字段表示该投影不可用；不能用空数组冒充。 */
export function applyTodos(
  current: SessionTasksProjection,
  incoming: {seq: number | null; todos: SessionTask[] | undefined},
): SessionTasksProjection {
  if (incoming.todos === undefined) return current
  if (incoming.seq !== null && current.seq !== null && incoming.seq < current.seq) return current
  return {seq: incoming.seq ?? current.seq, todos: incoming.todos}
}

export function parseGoal(frame: unknown): Goal | null {
  const root = objectValue(frame) ?? {}
  // 两种结构：{goal: GatewayGoalSnapshot} 与 GatewayGoalSnapshot 本身。
  // GatewayGoalSnapshot = {goal: GatewayGoalDefinition, roundsStarted, ...}
  const snapshot = objectValue(root.goal) ?? root
  const definition = objectValue(snapshot.goal) ?? (snapshot.id !== undefined ? snapshot : null)
  const id = stringValue(definition?.id)
  if (!definition || !id) return null
  const rounds = root.roundsStarted ?? snapshot.roundsStarted
  return {
    id,
    revision: typeof definition.revision === 'number' ? definition.revision : 0,
    objective: stringValue(definition.objective) ?? '',
    phase: stringValue(definition.phase) ?? 'active',
    maxGoalRounds: typeof definition.maxGoalRounds === 'number' ? definition.maxGoalRounds : null,
    roundsStarted: typeof rounds === 'number' ? rounds : 0,
  }
}

export function applyGoal(
  current: GoalProjection,
  incoming: {seq: number | null; goal: Goal | null},
): GoalProjection {
  if (incoming.seq !== null && current.seq !== null && incoming.seq < current.seq) return current
  return {seq: incoming.seq ?? current.seq, goal: incoming.goal}
}

/** Goal 写入必须带 CAS 引用，避免多端用旧版本覆盖。 */
export function goalRef(goal: Goal): {id: string; revision: number} {
  return {id: goal.id, revision: goal.revision}
}

const GOAL_ACTIONS = ['pause', 'resume', 'clear'] as const
export type GoalAction = typeof GOAL_ACTIONS[number]

const GOAL_ACTION_TYPES: Record<GoalAction, string> = {
  pause: 'goal-pause',
  resume: 'goal-resume',
  clear: 'goal-clear',
}

export function buildGoalEdit(
  sessionId: string, goal: Goal, patch: {objective?: string; maxGoalRounds?: number | null},
) {
  const objective = patch.objective?.trim()
  return {
    type: 'goal-edit',
    sessionId,
    ref: goalRef(goal),
    ...(objective ? {objective} : {}),
    ...(typeof patch.maxGoalRounds === 'number' && patch.maxGoalRounds > 0
      ? {maxGoalRounds: patch.maxGoalRounds} : {}),
  }
}

export function buildGoalAction(sessionId: string, goal: Goal, action: GoalAction) {
  if (!GOAL_ACTIONS.includes(action)) throw new Error('不支持的 Goal 动作')
  return {type: GOAL_ACTION_TYPES[action], sessionId, ref: goalRef(goal)}
}

/** 没有实际变化时不提交，避免制造无意义的 CAS 冲突。 */
export function goalEditChanged(
  goal: Goal, patch: {objective?: string; maxGoalRounds?: number | null},
): boolean {
  const objective = patch.objective?.trim()
  if (objective && objective !== goal.objective) return true
  if (typeof patch.maxGoalRounds === 'number' && patch.maxGoalRounds > 0
    && patch.maxGoalRounds !== goal.maxGoalRounds) return true
  return false
}
