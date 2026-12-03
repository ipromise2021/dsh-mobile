import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface ScheduleTarget {
  kind: string
  sessionId: string | null
}

export interface ScheduleItem {
  id: string
  title: string
  status: string
  nextRunAt: number | null
  rule: string
  target: ScheduleTarget
  updatedAt: number | null
  /** 原样保留的 updatedAt，用于 schedule-edit 的 CAS。 */
  updatedAtRaw: unknown
}

export interface ScheduleDraft {
  title: string
  prompt: string
  rule: string
  targetSessionId?: string | null
}

export interface ScheduleList {
  items: ScheduleItem[]
  hasMore: boolean
  conflict: boolean
}

const STATUS_LABELS: Record<string, string> = {
  active: '进行中',
  paused: '已暂停',
  ended: '已结束',
}

export function scheduleStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status
}

export function canEditSchedule(status: string): boolean {
  return status === 'active' || status === 'paused'
}

export function linkedSessionId(
  targetKind: string | undefined, targetSessionId: string | null | undefined,
  legacySessionId: string | null | undefined,
): string | null {
  if (targetKind === 'new') return null
  if (targetKind === 'session' || targetKind === 'new_once') return targetSessionId ?? null
  return targetSessionId ?? legacySessionId ?? null
}

export function buildScheduleList(
  requestId: string, active: boolean | undefined, limit: number, offset: number,
) {
  return {
    type: 'schedule-list', requestId,
    ...(active === undefined ? {} : {active}),
    limit, offset,
  }
}

export function buildScheduleView(requestId: string, id: string) {
  return {type: 'schedule-view', requestId, id}
}

export function buildScheduleRun(requestId: string, id: string) {
  return {type: 'schedule-run', requestId, id}
}

export function defaultScheduleDraft(overrides: Partial<ScheduleDraft>): ScheduleDraft {
  return {title: '', prompt: '', rule: '', targetSessionId: null, ...overrides}
}

export function validateScheduleDraft(draft: ScheduleDraft): string | null {
  if (!draft.title.trim()) return '请填写任务名称'
  if (draft.title.trim().length > 120) return '任务名称不能超过 120 个字符'
  if (!draft.prompt.trim()) return '请填写要执行的内容'
  if (!draft.rule.trim()) return '请填写重复规则'
  return null
}

export function buildScheduleCreate(requestId: string, draft: ScheduleDraft) {
  return {
    type: 'schedule-create',
    requestId,
    title: draft.title.trim(),
    prompt: draft.prompt.trim(),
    timing: {kind: 'rrule', rrule: draft.rule.trim()},
    ...(draft.targetSessionId ? {target: {kind: 'session', sessionId: draft.targetSessionId}} : {}),
  }
}

/** expectedUpdatedAt 接受读取到的原值：数字、ISO 字符串或 null。 */
export function buildScheduleEdit(
  requestId: string, id: string, expectedUpdatedAt: unknown,
  patch: Record<string, unknown> | null, remove = false,
) {
  return {
    type: 'schedule-edit',
    requestId,
    id,
    action: remove ? 'delete' : 'update',
    expectedUpdatedAt: expectedUpdatedAt ?? null,
    ...(remove ? {} : {patch}),
  }
}

function _legacyBuildScheduleEdit(
  requestId: string, id: string, expectedUpdatedAt: number | null,
  patch: Record<string, unknown> | null, remove = false,
) {
  return {
    type: 'schedule-edit', requestId, id,
    action: remove ? 'delete' : 'update',
    expectedUpdatedAt,
    ...(remove ? {} : {patch}),
  }
}

/** 把常见 RRULE 子集转成中文说明；无法识别的部分原样保留。 */
/**
 * expectedUpdatedAt 必须用读取到的原值（可能是 ISO 字符串），
 * 客户端不得自己生成时间，否则并发保护失效。
 */
export function buildScheduleEditPayload(
  item: ScheduleItem, requestId: string,
  patch: Record<string, unknown> | null, remove = false,
) {
  return buildScheduleEdit(requestId, item.id, item.updatedAtRaw, patch, remove)
}

export function schedulePatchFromDraft(
  item: ScheduleItem, draft: {title: string; prompt?: string; rule?: string},
): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {}
  const title = draft.title.trim()
  if (title && title !== item.title) patch.title = title
  if (draft.prompt !== undefined && draft.prompt.trim()) patch.prompt = draft.prompt.trim()
  if (draft.rule !== undefined && draft.rule.trim() && draft.rule.trim() !== item.rule) {
    patch.timing = {kind: 'rrule', rrule: draft.rule.trim()}
  }
  return Object.keys(patch).length > 0 ? patch : null
}

export function describeRule(rule: string): string {
  const ruleLine = rule.split('\n').find(line => line.startsWith('RRULE:')) ?? ''
  const startLine = rule.split('\n').find(line => line.startsWith('DTSTART')) ?? ''
  const parts = new Map<string, string>()
  ruleLine.replace(/^RRULE:/, '').split(';').forEach(pair => {
    const [key, value] = pair.split('=')
    if (key && value) parts.set(key, value)
  })

  const freq = parts.get('FREQ')
  const freqLabel = freq === 'DAILY' ? '每天'
    : freq === 'WEEKLY' ? '每周'
      : freq === 'MONTHLY' ? '每月'
        : freq === 'HOURLY' ? '每小时' : freq ?? ''

  const time = /T(\d{2})(\d{2})(\d{2})/.exec(startLine)
  const clock = time ? `${time[1]}:${time[2]}` : ''
  const count = parts.get('COUNT')

  return [freqLabel, clock, count ? `${count} 次` : ''].filter(Boolean).join(' · ')
}

export function parseScheduleList(frame: unknown): ScheduleList {
  const value = objectValue(frame) ?? {}
  const items = arrayValue(value.items).flatMap(item => {
    const entry = objectValue(item)
    const id = stringValue(entry?.id)
    if (!entry || !id) return []
    const target = objectValue(entry.target)
    return [{
      id,
      title: stringValue(entry.title) ?? id,
      status: stringValue(entry.status) ?? 'active',
      nextRunAt: typeof entry.nextRunAt === 'number' ? entry.nextRunAt : null,
      rule: stringValue(entry.rrule) ?? stringValue(entry.rule)
        ?? stringValue(objectValue(entry.timing)?.rrule)
        ?? stringValue(objectValue(entry.timing)?.rule) ?? '',
      target: {
        kind: stringValue(target?.kind) ?? 'session',
        sessionId: stringValue(target?.sessionId) ?? null,
      },
      updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : null,
      updatedAtRaw: entry.updatedAt ?? null,
    }]
  })
  const error = stringValue(value.error) ?? ''
  return {
    items,
    hasMore: value.hasMore === true,
    // 并发冲突必须保留草稿并重新读取，不能被当成普通失败。
    conflict: error === 'schedule_conflict' || value.code === 'schedule_conflict',
  }
}
