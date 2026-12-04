import type { GatewayFrame, JsonObject, RawSessionEvent } from '../gateway/types'
import { arrayValue, objectValue, stringValue } from '../gateway/types'
import {
  mergeEvent, normalizeEpochSeconds, normalizeRawEvent, type ConversationItem,
} from './events'

interface StreamChunk { time: number; chunk: JsonObject }

function formatChanged(frame: GatewayFrame, current: number | null): boolean {
  const version = typeof frame.historyFormatVersion === 'number' ? frame.historyFormatVersion : null
  return version !== null && current !== null && version !== current
}

export class ConversationStore {
  sessionId: string | null = null
  items: ConversationItem[] = []
  running = false
  activeTurnStartedAt: number | null = null
  hasMore = false
  nextBeforeSeq: number | null = null
  historyFormatVersion: number | null = null
  loadingOlder = false
  historyError: string | null = null
  streamError: string | null = null

  private subscriptionId: string | null = null
  private retiredSubscriptions = new Set<string>()
  private streamId: string | null = null
  private revision = -1
  private nextIndex = 0
  private attemptId: string | null = null
  private attemptTurn: number | undefined
  private chunks: StreamChunk[] = []
  private transientItemId: string | null = null

  selectSession(sessionId: string | null) {
    if (this.sessionId === sessionId) return
    this.sessionId = sessionId
    this.resetConversation()
  }

  private resetConversation() {
    this.items = []
    this.running = false
    this.activeTurnStartedAt = null
    this.hasMore = false
    this.nextBeforeSeq = null
    this.historyFormatVersion = null
    this.loadingOlder = false
    this.historyError = null
    this.streamError = null
    this.subscriptionId = null
    this.retiredSubscriptions = new Set()
    this.streamId = null
    this.revision = -1
    this.nextIndex = 0
    this.clearAttempt()
  }

  private clearAttempt() {
    this.attemptId = null
    this.attemptTurn = undefined
    this.chunks = []
    this.nextIndex = 0
    this.clearTransientItems()
  }

  private clearTransientItems() {
    this.transientItemId = null
    this.items = this.items.filter(item => !item.streaming)
  }

  acceptFrame(frame: GatewayFrame): boolean {
    switch (frame.kind) {
      case 'subscribed': return this.acceptSubscribed(frame)
      case 'session-snapshot': return this.acceptSnapshot(frame)
      case 'assistant-stream': return this.acceptStream(frame)
      case 'session-stream-reset': return this.acceptReset(frame)
      case 'event': return this.acceptEvent(frame)
      case 'history': return this.acceptHistory(frame)
      default: return false
    }
  }

  private acceptSubscribed(frame: GatewayFrame): boolean {
    if (frame.sessionId !== this.sessionId) return false
    const incoming = stringValue(frame.subscriptionId) ?? null
    // 旧连接的 subscribed 迟到时不能复活；退休后的 ID 永久忽略。
    if (incoming && this.retiredSubscriptions.has(incoming)) return false
    if (this.subscriptionId && incoming !== this.subscriptionId) {
      this.retiredSubscriptions.add(this.subscriptionId)
    }
    this.subscriptionId = incoming
    this.streamId = null
    this.revision = -1
    this.clearAttempt()
    return true
  }

  private acceptSnapshot(frame: GatewayFrame): boolean {
    if (frame.sessionId !== this.sessionId || !this.subscriptionId) return false
    if (stringValue(frame.subscriptionId) !== this.subscriptionId) return false
    // 不支持 assistant-stream 的宿主可能不带 streamId：仍要应用快照事件。
    const streamId = stringValue(frame.streamId)
    this.streamId = streamId ?? null
    this.streamError = null
    this.clearAttempt()

    const events = arrayValue(frame.events) as RawSessionEvent[]
    const version = typeof frame.historyFormatVersion === 'number' ? frame.historyFormatVersion : null
    // 快照是订阅的权威基线：整体替换历史，避免旧条目或旧格式残留。
    if (formatChanged(frame, this.historyFormatVersion)) this.items = []
    if (version !== null) this.historyFormatVersion = version
    this.items = []
    this.applyEvents(events)
    if (typeof frame.hasMore === 'boolean') {
      this.hasMore = frame.hasMore
      this.nextBeforeSeq = typeof frame.nextBeforeSeq === 'number' ? frame.nextBeforeSeq : null
      this.loadingOlder = false
    }

    // 历史装好后再挂活动流，二者必须同时呈现；快照的流携带独立游标。
    const stream = objectValue(frame.assistantStream)
    this.revision = typeof stream?.revision === 'number' ? stream.revision : 0
    const active = objectValue(stream?.activeAttempt)
    if (active) {
      this.attemptId = stringValue(active.attemptId) ?? null
      this.attemptTurn = typeof active.turn === 'number' ? active.turn : undefined
      this.nextIndex = typeof active.nextIndex === 'number' ? active.nextIndex : 0
      this.chunks = expandStream(arrayValue(active.stream))
      this.renderTransient()
    }
    return true
  }

  private acceptStream(frame: GatewayFrame): boolean {
    if (frame.sessionId !== this.sessionId || !this.subscriptionId) return false
    if (stringValue(frame.subscriptionId) !== this.subscriptionId) return false
    const value = objectValue(frame.frame)
    if (!value || !this.streamId) return false
    const incomingRevision = typeof value.revision === 'number' ? value.revision : null
    if (incomingRevision === null) return this.failStream('流帧缺少 revision')
    if (incomingRevision <= this.revision) return false
    if (incomingRevision !== this.revision + 1) return this.failStream('流帧序号缺口，请重新订阅')
    const incomingAttempt = stringValue(value.attemptId)
    if (!incomingAttempt) return this.failStream('流帧缺少 attemptId')

    const index = typeof value.index === 'number' ? value.index : null
    if (value.type !== 'start') {
      if (index === null) return this.failStream('流帧缺少 index')
      if (index < this.nextIndex) return false
      if (index !== this.nextIndex) return this.failStream('流块序号缺口，请重新订阅')
    }
    this.revision = incomingRevision

    if (value.type === 'start') {
      this.clearAttempt()
      this.attemptId = incomingAttempt
      this.attemptTurn = typeof value.turn === 'number' ? value.turn : undefined
      return true
    }
    if (incomingAttempt !== this.attemptId) return this.failStream('流身份不匹配，请重新订阅')

    if (value.type === 'end') {
      this.clearAttempt()
      return true
    }
    if (value.type !== 'chunk') return this.failStream('未知流帧')
    const chunk = objectValue(value.chunk)
    if (!chunk) return this.failStream('流块缺少内容')
    this.chunks.push({time: typeof value.time === 'number' ? value.time : 0, chunk})
    this.nextIndex += 1
    this.renderTransient()
    return true
  }

  private acceptReset(frame: GatewayFrame): boolean {
    if (frame.sessionId !== this.sessionId) return false
    if (stringValue(frame.subscriptionId) && stringValue(frame.subscriptionId) !== this.subscriptionId) return false
    if (stringValue(frame.streamId) && stringValue(frame.streamId) !== this.streamId) return false
    this.streamId = null
    this.revision = -1
    this.clearAttempt()
    return true
  }

  private acceptEvent(frame: GatewayFrame): boolean {
    if (frame.sessionId !== this.sessionId) return false
    const event = objectValue(frame.event)
    if (!event) return false
    const type = stringValue(event.type)
    if (!type) return false
    // 实时帧可能是扁平的，历史帧是 {type,seq,time,data}；统一构造 RawSessionEvent。
    const record: RawSessionEvent = {
      type,
      seq: typeof frame.seq === 'number' ? frame.seq : -1,
      time: typeof frame.time === 'number' ? frame.time : 0,
      data: objectValue(event.data) ?? {...event},
    }
    if (record.seq < 0) return false

    if ((type === 'assistant/message' || type === 'assistant/attempt') && this.attemptId) {
      const turn = record.data?.turn
      // 持久回复接管显示，流身份和索引保留到后续 end 帧完成结算。
      if (typeof turn !== 'number' || this.attemptTurn === undefined || turn === this.attemptTurn) {
        this.clearTransientItems()
      }
    }
    this.applyEvents([record])
    return true
  }

  private applyEvents(events: RawSessionEvent[]) {
    const incoming: ConversationItem[] = []
    for (const record of events) {
      const normalized = normalizeRawEvent(record)
      incoming.push(...normalized.items)
      if (normalized.turnStartedAt !== undefined) {
        this.running = true
        this.activeTurnStartedAt = normalized.turnStartedAt * 1000
      }
      if (normalized.changesSeq !== undefined) {
        this.latestChangesSeq = normalized.changesSeq
      }
      if (normalized.turnEnded) {
        this.running = false
        this.activeTurnStartedAt = null
      }
    }
    this.items = mergeEvent(this.items, incoming)
  }

  historyRequestId: string | null = null
  /** 最近一次声明文件改动的轮次坐标，供界面拉取摘要。 */
  latestChangesSeq: number | null = null

  private acceptHistory(frame: GatewayFrame): boolean {
    if (frame.sessionId !== this.sessionId) return false
    // 网关回显 requestId 时必须匹配当前请求，避免旧页覆盖新页。
    const requestId = stringValue(frame.requestId)
    if (requestId && this.historyRequestId && requestId !== this.historyRequestId) return false
    const version = typeof frame.historyFormatVersion === 'number' ? frame.historyFormatVersion : null
    if (this.historyFormatVersion !== null && version !== this.historyFormatVersion) {
      this.items = []
      this.historyFormatVersion = version
    } else if (version !== null) {
      this.historyFormatVersion = version
    }
    this.hasMore = frame.hasMore === true
    this.nextBeforeSeq = typeof frame.nextBeforeSeq === 'number' ? frame.nextBeforeSeq : null
    this.loadingOlder = false
    const events = arrayValue(frame.events) as RawSessionEvent[]
    this.applyEvents(events)
    return true
  }

  private failStream(message: string): boolean {
    this.streamError = message
    this.streamId = null
    this.revision = -1
    this.clearAttempt()
    return false
  }

  private renderTransient() {
    const parts: string[] = []
    let reasoning = ''
    let toolText = ''
    let toolName = ''
    for (const entry of this.chunks) {
      const type = stringValue(entry.chunk.type)
      if (type === 'text-delta') parts.push(stringValue(entry.chunk.text) ?? '')
      else if (type === 'reasoning-delta') reasoning += stringValue(entry.chunk.text) ?? ''
      else if (type === 'tool-call-delta') {
        toolName = toolName || stringValue(entry.chunk.name) || 'tool'
        toolText += stringValue(entry.chunk.argumentsDelta) ?? ''
      }
    }
    const epochSeconds = this.chunks.length > 0 ? normalizeEpochSeconds(this.chunks.at(-1)!.time) : 0
    const items = this.items.filter(item => !item.streaming)
    if (reasoning) {
      items.push({id: 'stream-reasoning', kind: 'reasoning', title: '思考', text: reasoning,
        epochSeconds, streaming: true, turn: this.attemptTurn})
    }
    if (parts.length > 0) {
      items.push({id: 'stream-assistant', kind: 'assistant', title: 'DeepSeek', text: parts.join(''),
        epochSeconds, streaming: true, turn: this.attemptTurn})
    }
    if (toolText || toolName) {
      items.push({id: 'stream-tool', kind: 'tool', title: toolName || 'tool', text: toolText,
        epochSeconds, streaming: true, turn: this.attemptTurn})
    }
    this.transientItemId = items.at(-1)?.id ?? null
    this.items = items
  }
}

function expandStream(rows: unknown[]): StreamChunk[] {
  const chunks: StreamChunk[] = []
  for (const row of rows) {
    const value = objectValue(row)
    if (!value) continue
    const type = stringValue(value.type)
    if (type === 'chunk') {
      const chunk = objectValue(value.chunk)
      if (chunk) chunks.push({time: typeof value.time === 'number' ? value.time : 0, chunk})
      continue
    }
    const chunkType = type === 'text-chunks' ? 'text-delta'
      : type === 'reasoning-chunks' ? 'reasoning-delta'
        : type === 'tool-call-chunks' ? 'tool-call-delta' : null
    if (!chunkType) continue
    const texts = arrayValue(chunkType === 'tool-call-delta' ? value.args : value.texts)
    const deltas = arrayValue(value.dt)
    let time = typeof value.time0 === 'number' ? value.time0 : 0
    texts.forEach((text, offset) => {
      if (offset > 0) time += typeof deltas[offset - 1] === 'number' ? deltas[offset - 1] as number : 0
      const chunk: JsonObject = {type: chunkType}
      if (value.index !== undefined) chunk.index = value.index
      if (chunkType === 'tool-call-delta') {
        if (value.id !== undefined) chunk.id = value.id
        if (value.name !== undefined) chunk.name = value.name
        chunk.argumentsDelta = text
      } else {
        chunk.text = text
      }
      chunks.push({time, chunk})
    })
  }
  return chunks
}
