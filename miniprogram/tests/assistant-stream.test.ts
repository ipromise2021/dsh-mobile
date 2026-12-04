import { describe, expect, it } from 'vitest'
import { ConversationStore } from '../src/domain/conversation'

function subscribed() {
  const conversation = new ConversationStore()
  conversation.selectSession('s1')
  conversation.acceptFrame({kind: 'subscribed', sessionId: 's1', subscriptionId: 'sub-1'})
  conversation.acceptFrame({
    kind: 'session-snapshot', sessionId: 's1', subscriptionId: 'sub-1',
    streamId: 'stream-1', cursor: 10, historyFormatVersion: 4,
    events: [], assistantStream: {revision: 0, activeAttempt: null},
  })
  return conversation
}

function streamFrame(revision: number, type: string, extra: Record<string, unknown> = {}) {
  return {
    kind: 'assistant-stream', sessionId: 's1', subscriptionId: 'sub-1', streamId: 'stream-1',
    historyFormatVersion: 4,
    frame: {revision, type, attemptId: 'attempt-1', ...(type === 'start' ? {} : {index: revision - 2}), ...extra},
  }
}

describe('临时流式状态', () => {
  it('按 revision 追加文本增量', () => {
    const conversation = subscribed()
    conversation.acceptFrame(streamFrame(1, 'start'))
    conversation.acceptFrame(streamFrame(2, 'chunk', {chunk: {type: 'text-delta', text: '你'}}))
    conversation.acceptFrame(streamFrame(3, 'chunk', {chunk: {type: 'text-delta', text: '好'}}))
    expect(conversation.items).toEqual([
      expect.objectContaining({kind: 'assistant', text: '你好', streaming: true}),
    ])
  })

  it('revision 缺口时丢弃临时内容并要求重订阅', () => {
    const conversation = subscribed()
    conversation.acceptFrame(streamFrame(1, 'start'))
    conversation.acceptFrame(streamFrame(3, 'chunk', {chunk: {type: 'text-delta', text: '跳号'}}))
    expect(conversation.items).toEqual([])
    expect(conversation.streamError).toBeTruthy()
  })

  it('其他订阅或流的帧被忽略', () => {
    const conversation = subscribed()
    conversation.acceptFrame({...streamFrame(1, 'start'), subscriptionId: 'sub-old'})
    conversation.acceptFrame({...streamFrame(1, 'start'), streamId: 'stream-old'})
    conversation.acceptFrame(streamFrame(1, 'start'))
    conversation.acceptFrame(streamFrame(2, 'chunk', {chunk: {type: 'text-delta', text: '有效'}}))
    expect(conversation.items[0].text).toBe('有效')
  })

  it('最终助手消息终结临时流，不产生重复回复', () => {
    const conversation = subscribed()
    conversation.acceptFrame(streamFrame(1, 'start'))
    conversation.acceptFrame(streamFrame(2, 'chunk', {chunk: {type: 'text-delta', text: '完成的回复'}}))
    conversation.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 11, time: 1_800_000_010,
      event: {type: 'assistant/message', turn: 1, step: 0, data: {
        message: {content: [{type: 'text', text: '完成的回复'}]},
      }},
    })
    const assistants = conversation.items.filter(item => item.kind === 'assistant')
    expect(assistants).toHaveLength(1)
    expect(assistants[0]).toMatchObject({text: '完成的回复'})
    expect(assistants[0].streaming).toBeFalsy()
  })

  it('持久回复提交后可以接收结算帧和下一轮流式回复', () => {
    const conversation = subscribed()
    conversation.acceptFrame(streamFrame(1, 'start', {turn: 1}))
    conversation.acceptFrame(streamFrame(2, 'chunk', {chunk: {type: 'text-delta', text: '第一轮'}}))
    conversation.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 11, time: 1,
      event: {type: 'assistant/message', data: {turn: 1, message: {content: [{type: 'text', text: '第一轮'}]}}},
    })
    expect(conversation.acceptFrame(streamFrame(3, 'end', {outcome: {kind: 'committed', seq: 11}}))).toBe(true)
    conversation.acceptFrame(streamFrame(4, 'start', {turn: 2, attemptId: 'attempt-2'}))
    conversation.acceptFrame(streamFrame(5, 'chunk', {attemptId: 'attempt-2', index: 0,
      chunk: {type: 'text-delta', text: '第二轮'}}))
    expect(conversation.items.map(item => item.text)).toEqual(['第一轮', '第二轮'])
    expect(conversation.streamError).toBeNull()
  })

  it('重新取得的快照同步其历史分页边界', () => {
    const conversation = subscribed()
    conversation.acceptFrame({kind: 'history', sessionId: 's1', historyFormatVersion: 4,
      hasMore: true, nextBeforeSeq: 2, events: []})
    conversation.acceptFrame({kind: 'session-snapshot', sessionId: 's1', subscriptionId: 'sub-1',
      streamId: 'stream-2', cursor: 12, historyFormatVersion: 4, hasMore: true, nextBeforeSeq: 10,
      events: [], assistantStream: {revision: 0}})
    expect(conversation.nextBeforeSeq).toBe(10)
  })

  it('快照恢复紧凑流分片', () => {
    const conversation = new ConversationStore()
    conversation.selectSession('s1')
    conversation.acceptFrame({kind: 'subscribed', sessionId: 's1', subscriptionId: 'sub-1'})
    conversation.acceptFrame({
      kind: 'session-snapshot', sessionId: 's1', subscriptionId: 'sub-1',
      streamId: 'stream-1', cursor: 10, historyFormatVersion: 4, events: [],
      assistantStream: {
        revision: 3,
        activeAttempt: {
          attemptId: 'attempt-1', turn: 1, step: 0, nextIndex: 2,
          stream: [{type: 'text-chunks', index: 0, time0: 1_800_000_000, texts: ['恢', '复'], dt: [0.1]}],
        },
      },
    })
    expect(conversation.items).toEqual([
      expect.objectContaining({kind: 'assistant', text: '恢复', streaming: true}),
    ])
  })

  it('reset 清空临时内容', () => {
    const conversation = subscribed()
    conversation.acceptFrame(streamFrame(1, 'start'))
    conversation.acceptFrame(streamFrame(2, 'chunk', {chunk: {type: 'text-delta', text: '中断'}}))
    conversation.acceptFrame({kind: 'session-stream-reset', sessionId: 's1', subscriptionId: 'sub-1', streamId: 'stream-1'})
    expect(conversation.items).toEqual([])
  })
})

describe('旧订阅退休', () => {
  it('退休后迟到的 subscribed 不会复活旧订阅', () => {
    const conversation = subscribed()
    // 重新订阅：sub-1 退休，改用 sub-2。
    conversation.acceptFrame({kind: 'subscribed', sessionId: 's1', subscriptionId: 'sub-2'})
    // sub-1 的迟到 subscribed 必须被忽略。
    conversation.acceptFrame({kind: 'subscribed', sessionId: 's1', subscriptionId: 'sub-1'})
    conversation.acceptFrame({
      kind: 'session-snapshot', sessionId: 's1', subscriptionId: 'sub-2',
      streamId: 'stream-2', cursor: 10, historyFormatVersion: 4,
      events: [], assistantStream: {revision: 0, activeAttempt: null},
    })
    conversation.acceptFrame({
      kind: 'assistant-stream', sessionId: 's1', subscriptionId: 'sub-2', streamId: 'stream-2',
      frame: {revision: 1, type: 'start', attemptId: 'attempt-2'},
    })
    conversation.acceptFrame({
      kind: 'assistant-stream', sessionId: 's1', subscriptionId: 'sub-2', streamId: 'stream-2',
      frame: {revision: 2, type: 'chunk', attemptId: 'attempt-2', index: 0,
        chunk: {type: 'text-delta', text: '当前'}},
    })
    expect(conversation.items[0]?.text).toBe('当前')
  })

  it('快照原子替换已有条目而不是追加', () => {
    const conversation = new ConversationStore()
    conversation.selectSession('s1')
    conversation.acceptFrame({kind: 'subscribed', sessionId: 's1', subscriptionId: 'sub-1'})
    conversation.acceptFrame({
      kind: 'history', sessionId: 's1', historyFormatVersion: 4, events: [
        {type: 'user/message', seq: 100, time: 1, data: {content: [{type: 'text', text: '旧'}]}},
      ],
    })
    conversation.acceptFrame({
      kind: 'session-snapshot', sessionId: 's1', subscriptionId: 'sub-1',
      streamId: 'stream-1', cursor: 200, historyFormatVersion: 4,
      events: [{type: 'user/message', seq: 200, time: 2, data: {content: [{type: 'text', text: '新'}]}}],
      assistantStream: {revision: 0, activeAttempt: null},
    })
    expect(conversation.items.map(item => item.text)).toEqual(['新'])
  })
})

describe('快照与活动流同时恢复', () => {
  it('快照恢复历史时不丢失进行中的回复', () => {
    const conversation = new ConversationStore()
    conversation.selectSession('s1')
    conversation.acceptFrame({kind: 'subscribed', sessionId: 's1', subscriptionId: 'sub-1'})
    conversation.acceptFrame({
      kind: 'session-snapshot', sessionId: 's1', subscriptionId: 'sub-1',
      streamId: 'stream-1', cursor: 200, historyFormatVersion: 4,
      events: [
        {type: 'user/message', seq: 199, time: 1, data: {content: [{type: 'text', text: '旧消息'}]}},
        {type: 'user/message', seq: 200, time: 2, data: {content: [{type: 'text', text: '最新指令'}]}},
      ],
      assistantStream: {
        revision: 2,
        activeAttempt: {
          attemptId: 'attempt-1', turn: 2, step: 0, nextIndex: 1,
          stream: [{type: 'text-chunks', index: 0, time0: 3, texts: ['正在回复']}],
        },
      },
    })
    const texts = conversation.items.map(item => item.text)
    expect(texts).toContain('旧消息')
    expect(texts).toContain('最新指令')
    expect(texts).toContain('正在回复')
  })

  it('历史到达后不覆盖进行中的回复', () => {
    const conversation = new ConversationStore()
    conversation.selectSession('s1')
    conversation.acceptFrame({kind: 'subscribed', sessionId: 's1', subscriptionId: 'sub-1'})
    conversation.acceptFrame({
      kind: 'session-snapshot', sessionId: 's1', subscriptionId: 'sub-1',
      streamId: 'stream-1', cursor: 200, historyFormatVersion: 4,
      events: [{type: 'user/message', seq: 200, time: 2, data: {content: [{type: 'text', text: '指令'}]}}],
      assistantStream: {revision: 1, activeAttempt: {attemptId: 'a', turn: 2, step: 0, nextIndex: 1,
        stream: [{type: 'text-chunks', index: 0, time0: 3, texts: ['进行中']}]}},
    })
    conversation.acceptFrame({kind: 'history', sessionId: 's1', historyFormatVersion: 4,
      events: [{type: 'user/message', seq: 200, time: 2, data: {content: [{type: 'text', text: '指令'}]}}]})
    expect(conversation.items.map(item => item.text)).toContain('进行中')
    expect(conversation.items.filter(item => item.text === '指令')).toHaveLength(1)
  })
})
