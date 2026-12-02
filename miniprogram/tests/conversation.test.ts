import { describe, expect, it } from 'vitest'
import { ConversationStore } from '../src/domain/conversation'

function store() {
  const conversation = new ConversationStore()
  conversation.selectSession('s1')
  return conversation
}

describe('持久事件归一化', () => {
  it('用户消息取 content 文本块并兼容对象 source', () => {
    const conversation = store()
    conversation.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 1, time: 1_800_000_000,
      event: {
        type: 'user/message',
        data: {
          content: [{type: 'text', text: '你好'}, {type: 'text', text: '，世界'}],
          source: {kind: 'user'},
        },
      },
    })
    expect(conversation.items).toEqual([
      expect.objectContaining({kind: 'user', text: '你好，世界', seq: 1}),
    ])
  })

  it('助手消息同时给出文本与工具调用', () => {
    const conversation = store()
    conversation.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 2, time: 1_800_000_001,
      event: {
        type: 'assistant/message', turn: 1, step: 0,
        data: {
          message: {content: [
            {type: 'text', text: '我先看看'},
            {type: 'reasoning', text: '思考中'},
            {type: 'tool-call', id: 'call-1', name: 'bash', arguments: {command: 'ls'}},
          ]},
        },
      },
    })
    const kinds = conversation.items.map(item => item.kind)
    expect(kinds).toContain('assistant')
    expect(kinds).toContain('tool')
    expect(conversation.items.find(item => item.kind === 'assistant')?.text).toBe('我先看看')
  })

  it('工具结果的字符串或对象错误都能识别', () => {
    const asString = store()
    asString.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 3, time: 1_800_000_002,
      event: {type: 'tool/result', data: {callId: 'c1', name: 'bash', isError: true,
        output: 'boom', error: {message: 'failed'}}},
    })
    expect(asString.items[0]).toMatchObject({kind: 'tool', isError: true, text: 'boom'})
  })

  it('同一 seq 替换而不是追加', () => {
    const conversation = store()
    const frame = (text: string) => ({
      kind: 'event', sessionId: 's1', seq: 5, time: 1_800_000_003,
      event: {type: 'user/message', data: {content: [{type: 'text', text}]}},
    })
    conversation.acceptFrame(frame('第一次'))
    conversation.acceptFrame(frame('修正后'))
    expect(conversation.items).toHaveLength(1)
    expect(conversation.items[0].text).toBe('修正后')
  })

  it('忽略其他会话与未知事件', () => {
    const conversation = store()
    conversation.acceptFrame({
      kind: 'event', sessionId: 'other', seq: 1, time: 1,
      event: {type: 'user/message', data: {content: [{type: 'text', text: '别处'}]}},
    })
    conversation.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 9, time: 1, event: {type: 'unknown/type', data: {}},
    })
    expect(conversation.items).toEqual([])
  })

  it('运行状态由 turn/start 与 turn/end 驱动', () => {
    const conversation = store()
    conversation.acceptFrame({kind: 'event', sessionId: 's1', seq: 10, time: 100, event: {type: 'turn/start', data: {turn: 1}}})
    expect(conversation.running).toBe(true)
    expect(conversation.activeTurnStartedAt).toBe(100_000)
    conversation.acceptFrame({kind: 'event', sessionId: 's1', seq: 11, time: 120, event: {type: 'turn/end', data: {turn: 1}}})
    expect(conversation.running).toBe(false)
  })
})

describe('历史分页', () => {
  it('保留 hasMore 与 nextBeforeSeq，格式版本不一致则放弃缓存', () => {
    const conversation = store()
    conversation.acceptFrame({
      kind: 'history', sessionId: 's1', historyFormatVersion: 4, cursor: 200,
      hasMore: true, nextBeforeSeq: 128,
      events: [{type: 'user/message', seq: 100, time: 1, data: {content: [{type: 'text', text: '旧'}]}}],
    })
    expect(conversation.hasMore).toBe(true)
    expect(conversation.nextBeforeSeq).toBe(128)
    expect(conversation.historyFormatVersion).toBe(4)

    conversation.acceptFrame({kind: 'history', sessionId: 's1', historyFormatVersion: 5, events: []})
    expect(conversation.historyFormatVersion).toBe(5)
    expect(conversation.items).toEqual([])
  })

  it('旧请求的历史响应不覆盖已切换会话', () => {
    const conversation = store()
    conversation.acceptFrame({
      kind: 'history', sessionId: 's1', historyFormatVersion: 4, events: [
        {type: 'user/message', seq: 100, time: 1, data: {content: [{type: 'text', text: '会话一'}]}},
      ],
    })
    expect(conversation.items).toHaveLength(1)

    conversation.selectSession('s2')
    conversation.acceptFrame({
      kind: 'history', sessionId: 's1', historyFormatVersion: 4, events: [
        {type: 'user/message', seq: 200, time: 2, data: {content: [{type: 'text', text: '迟到'}]}},
      ],
    })
    expect(conversation.items).toEqual([])
  })
})

describe('实时扁平事件', () => {
  it('实时用户消息使用顶层 text 字段', () => {
    const conversation = store()
    conversation.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 20, time: 1_800_000_020,
      event: {type: 'user/message', text: '实时输入'},
    })
    expect(conversation.items).toEqual([
      expect.objectContaining({kind: 'user', text: '实时输入'}),
    ])
  })

  it('实时助手消息使用顶层 text 与 reasoning', () => {
    const conversation = store()
    conversation.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 21, time: 1_800_000_021,
      event: {type: 'assistant/message', turn: 1, text: '最终回复', reasoning: '推理内容'},
    })
    const kinds = conversation.items.map(item => item.kind)
    expect(kinds).toContain('assistant')
    expect(kinds).toContain('reasoning')
    expect(conversation.items.find(item => item.kind === 'assistant')?.text).toBe('最终回复')
  })

  it('实时工具结果使用顶层 preview', () => {
    const conversation = store()
    conversation.acceptFrame({
      kind: 'event', sessionId: 's1', seq: 22, time: 1_800_000_022,
      event: {type: 'tool/result', callId: 'c9', isError: false, preview: '命令输出'},
    })
    expect(conversation.items[0]).toMatchObject({kind: 'tool', text: '命令输出'})
  })
})
