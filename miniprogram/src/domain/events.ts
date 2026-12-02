import type { JsonObject, RawSessionEvent } from '../gateway/types'
import { arrayValue, objectValue, stringValue } from '../gateway/types'

export type ConversationKind = 'user' | 'assistant' | 'reasoning' | 'tool' | 'status'

export interface ConversationItem {
  id: string
  kind: ConversationKind
  title: string
  text: string
  seq?: number
  turn?: number
  isError?: boolean
  epochSeconds: number
  streaming?: boolean
}

export function normalizeEpochSeconds(time: number | undefined): number {
  if (typeof time !== 'number' || !Number.isFinite(time)) return 0
  return time > 1e11 ? Math.floor(time / 1000) : Math.floor(time)
}

function failureText(value: unknown): string | undefined {
  const text = stringValue(value)
  if (text) return text
  const object = objectValue(value)
  if (!object) return undefined
  return stringValue(object.reason) ?? stringValue(object.message)
    ?? stringValue(object.code) ?? stringValue(object.name)
}

function textBlocks(value: unknown): string {
  return arrayValue(value).map(block => {
    const blockObject = objectValue(block)
    return blockObject?.type === 'text' ? stringValue(blockObject.text) ?? '' : ''
  }).join('')
}

export interface NormalizedEvents {
  items: ConversationItem[]
  turnStartedAt?: number
  turnEnded?: boolean
  /** workspace/changes 事件只宣布坐标，正文需另行查询。 */
  changesSeq?: number
}

export function normalizeRawEvent(record: RawSessionEvent): NormalizedEvents {
  const data = objectValue(record.data) ?? {}
  const turn = typeof data.turn === 'number' ? data.turn : undefined
  const epochSeconds = normalizeEpochSeconds(record.time)
  const base = {seq: record.seq, turn, epochSeconds}
  const id = `seq-${record.seq}`

  switch (record.type) {
    case 'user/message': {
      // 历史帧把正文放在 content 块，实时帧直接给顶层 text。
      const text = textBlocks(data.content) || stringValue(data.text) || ''
      if (!text) return {items: []}
      return {items: [{id, kind: 'user', title: '你', text, ...base}]}
    }
    case 'assistant/message': {
      const content = arrayValue(objectValue(data.message)?.content)
      const items: ConversationItem[] = []
      const text = content.length > 0
        ? content.filter(block => objectValue(block)?.type === 'text')
          .map(block => stringValue(objectValue(block)!.text) ?? '').join('')
        : stringValue(data.text) ?? ''
      const reasoning = content.length > 0
        ? content.filter(block => objectValue(block)?.type === 'reasoning')
          .map(block => stringValue(objectValue(block)!.text) ?? '').join('')
        : stringValue(data.reasoning) ?? ''
      if (text) items.push({id, kind: 'assistant', title: 'DeepSeek', text, ...base})
      if (reasoning) items.push({id: `${id}-reasoning`, kind: 'reasoning', title: '思考', text: reasoning, ...base})
      let toolIndex = 0
      for (const block of content) {
        const value = objectValue(block)
        if (value?.type !== 'tool-call') continue
        const name = stringValue(value.name) ?? 'tool'
        const args = value.arguments === undefined ? '' : JSON.stringify(value.arguments)
        items.push({
          id: `${id}-tool-${toolIndex++}`, kind: 'tool', title: name,
          text: args, ...base,
        })
      }
      return {items, turnEnded: true}
    }
    case 'tool/call': {
      const name = stringValue(data.name) ?? 'tool'
      return {items: [{
        id, kind: 'tool', title: name,
        text: data.arguments === undefined ? '' : JSON.stringify(data.arguments), ...base,
      }]}
    }
    case 'tool/result': {
      const message = objectValue(data.message)
      const callId = stringValue(data.callId)
        ?? stringValue(message?.toolCallId)
        ?? stringValue(objectValue(message?.source)?.callId) ?? id
      const output = stringValue(data.output) ?? stringValue(data.preview) ?? textBlocks(message?.content)
      const isError = (data.error !== undefined && data.error !== null && data.error !== false)
        || message?.isError === true
      return {items: [{
        id: `result-${record.seq}`, kind: 'tool',
        title: isError ? '工具失败' : '工具结果',
        text: output || failureText(data.error) || '', isError, ...base,
      }]}
    }
    case 'workspace/changes':
      return {items: [], changesSeq: record.seq}
    case 'turn/start':
      return {items: [{id, kind: 'status', title: '开始', text: '', ...base}], turnStartedAt: epochSeconds}
    case 'turn/end':
      return {items: [], turnEnded: true}
    default:
      return {items: []}
  }
}

export function mergeEvent(
  items: ConversationItem[],
  incoming: ConversationItem[],
): ConversationItem[] {
  if (incoming.length === 0) return items
  const result = items.slice()
  for (const item of incoming) {
    const seq = item.seq
    const replaceIndex = seq === undefined ? -1
      : result.findIndex(existing => existing.seq === seq
        && (existing.kind === item.kind || (item.kind === 'tool' && existing.kind === 'tool')))
    if (replaceIndex >= 0) result[replaceIndex] = item
    else if (!result.some(existing => existing.id === item.id)) result.push(item)
  }
  result.sort((left, right) => (left.seq ?? 0) - (right.seq ?? 0))
  return result
}
