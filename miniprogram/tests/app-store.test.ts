import { describe, expect, it, vi } from 'vitest'
import { AppStore } from '../src/store/app-store'
import { ConversationStore } from '../src/domain/conversation'
import type { SocketLike } from '../src/gateway/connection'

class SilentSocket implements SocketLike {
  onOpen?: () => void
  onMessage?: (data: string) => void
  onClose?: (code: number) => void
  onError?: () => void
  onSend?: (frame: Record<string, unknown>) => void
  sent: string[] = []
  send(data: string) {
    this.sent.push(data)
    this.onSend?.(JSON.parse(data))
  }
  close() {}
}

function createStore() {
  const sockets: SilentSocket[] = []
  const store = new AppStore({
    createSocket: () => { const socket = new SilentSocket(); sockets.push(socket); return socket },
    installationId: 'install-1',
    deviceName: '微信小程序',
    credential: {
      endpoint: 'wss://gateway.example.com/ws/mobile',
      token: 'test-token',
      deviceName: '微信小程序',
    },
  })
  return {store, socket: () => sockets.at(-1)!}
}

function hello(socket: SilentSocket) {
  socket.onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true, capabilities: []}))
}

describe('AppStore', () => {
  it('取消旧网关连接后重新配对可恢复前台同步', async () => {
    const {store, socket} = createStore()
    await store.connectStored()
    store.disconnect()
    expect(store.credential?.token).toBe('test-token')
    await store.pair({
      version: 2, publicUrl: 'wss://next.example.com/ws/mobile', pairingCode: 'new-code', expiresAt: Date.now() + 60_000,
    })
    socket().onMessage?.(JSON.stringify({kind: 'paired', token: 'new-token'}))
    hello(socket())
    socket().sent.length = 0
    store.resume()
    expect(socket().sent.map(line => JSON.parse(line).type)).toEqual(expect.arrayContaining(['workspaces', 'sessions']))
  })

  it('连接后同时请求工作区与会话', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    const sent = socket().sent.map(line => JSON.parse(line).type)
    expect(sent).toEqual(expect.arrayContaining(['workspaces', 'sessions']))
  })

  it('精简小程序网关只请求首版会话接口', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['miniprogram-gateway-v1', 'session-create', 'assistant-stream-v1']}))
    expect(socket().sent.map(line => JSON.parse(line).type)).toEqual(['workspaces', 'sessions'])

    socket().sent.length = 0
    store.selectSession('s1')
    expect(socket().sent.map(line => JSON.parse(line).type)).toEqual(['subscribe', 'history'])
    expect(store.listFiles()).toBe(false)
    socket().onMessage?.(JSON.stringify({kind: 'history', sessionId: 's1', historyFormatVersion: 4,
      events: [{type: 'workspace/changes', seq: 5, time: 1, data: {turn: 1}}]}))
    expect(socket().sent.map(line => JSON.parse(line).type)).toEqual(['subscribe', 'history'])

    socket().sent.length = 0
    store.resume()
    expect(socket().sent.map(line => JSON.parse(line).type)).toEqual(['workspaces', 'sessions', 'subscribe', 'history'])
  })

  it('升级的小程序网关可请求模型和文件，并忽略上一会话的结果', () => {
    const {store, socket} = createStore()
    store.connectStored()
    const receive = (frame: object) => socket().onMessage?.(JSON.stringify(frame))
    receive({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['miniprogram-gateway-v1', 'session-model-catalog', 'file-downloads']})
    socket().sent.length = 0
    store.selectSession('s1')
    expect(store.listFiles()).toBe(true)
    const sent = socket().sent.map(line => JSON.parse(line))
    expect(sent.map(f => f.type)).toEqual(['subscribe', 'history', 'models', 'file-list'])
    const requestId = sent.at(-1).requestId
    receive({kind: 'file-list', sessionId: 'old', requestId, entries: [{name: 'old', path: 'old', kind: 'file'}]})
    expect(store.snapshot.files).toEqual([])
    receive({kind: 'file-list', sessionId: 's1', requestId, entries: [{name: 'a.md', path: 'a.md', kind: 'file'}]})
    expect(store.snapshot.files[0].path).toBe('a.md')
    store.listFiles('missing')
    const failedId = JSON.parse(socket().sent.at(-1)!).requestId
    expect(store.snapshot.filesLoading).toBe(true)
    receive({kind: 'error', sessionId: 's1', requestId: failedId, requestType: 'file-list', message: '文件不存在'})
    expect(store.snapshot.filesLoading).toBe(false)
    expect(store.snapshot.filesError).toBe('文件不存在')
    receive({kind: 'models', sessionId: 'old', current: {provider: 'old', model: 'old'}})
    expect(store.snapshot.model).toBeNull()
    receive({kind: 'models', sessionId: 's1', current: {provider: 'p', model: 'm1'}})
    expect(store.snapshot.model).toMatchObject({provider: 'p', model: 'm1'})
    expect(store.selectModel('p', 'm2', 'high')).toBe(true)
    receive({kind: 'select-model', sessionId: 's1', selected: {provider: 'p', model: 'm2', reasoningEffort: 'high'}})
    expect(store.snapshot.model).toEqual({provider: 'p', model: 'm2', reasoningEffort: 'high'})
  })

  it('小程序网关未声明 commands 能力时不请求命令目录', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['miniprogram-gateway-v1', 'session-model-catalog', 'session-config-v1',
        'session-stats-v1', 'file-downloads']}))
    socket().sent.length = 0

    store.selectSession('s1')

    const types = socket().sent.map(line => JSON.parse(line).type)
    expect(types).toContain('models')
    expect(types).toContain('permission-options')
    expect(types).toContain('session-stats')
    expect(types).not.toContain('commands')
  })

  it('打开会话时不预取独立的定时任务和插件页面数据', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['miniprogram-gateway-v1', 'session-model-catalog', 'session-config-v1',
        'session-stats-v1', 'schedule-management-v2', 'plugin-management-v1']}))
    socket().sent.length = 0

    store.selectSession('s1')

    const types = socket().sent.map(line => JSON.parse(line).type)
    expect(types).not.toContain('schedule-list')
    expect(types).not.toContain('plugin-catalog')
  })

  it('工作区与会话到达后生成可见目录', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    socket().onMessage?.(JSON.stringify({kind: 'workspaces', items: [
      {workspaceId: 'w1', path: '/a', title: '项目 A', sessionIds: ['s1']},
    ]}))
    socket().onMessage?.(JSON.stringify({kind: 'sessions', items: [
      {sessionId: 's1', updatedAt: 100, running: false, blank: false,
        projections: {values: {title: '排查网关'}}},
    ]}))
    expect(store.snapshot.workspaces).toHaveLength(1)
    expect(store.snapshot.sessions[0]).toMatchObject({sessionId: 's1', title: '排查网关'})
  })

  it('未选会话时先创建会话，收到 session-created 后才发送消息', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectWorkspace('w1')
    expect(store.sendText('你好')).toBe(true)

    const firstBatch = socket().sent.map(line => JSON.parse(line))
    const create = firstBatch.find(frame => frame.type === 'session-create')
    expect(create).toMatchObject({workspaceId: 'w1'})
    expect(firstBatch.some(frame => frame.type === 'message')).toBe(false)

    socket().onMessage?.(JSON.stringify({
      kind: 'session-created', requestId: create.requestId, sessionId: 's-new',
    }))
    const secondBatch = socket().sent.map(line => JSON.parse(line))
    const message = secondBatch.find(frame => frame.type === 'message')
    expect(message).toMatchObject({type: 'message', sessionId: 's-new', text: '你好'})
    expect(store.snapshot.selectedSessionId).toBe('s-new')
  })

  it('已选会话时直接发送并关联 requestId', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().sent.length = 0
    expect(store.sendText('继续')).toBe(true)
    const message = socket().sent.map(line => JSON.parse(line)).find(frame => frame.type === 'message')
    expect(message).toMatchObject({type: 'message', sessionId: 's1', text: '继续'})

    socket().onMessage?.(JSON.stringify({kind: 'sent', sessionId: 's1', requestId: message.requestId}))
    expect(store.snapshot.draft).toBe('')
  })

  it('选择会话会订阅并请求历史', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    const sent = socket().sent.map(line => JSON.parse(line))
    expect(sent.some(frame => frame.type === 'subscribe' && frame.sessionId === 's1')).toBe(true)
  })

  it('断线时保留草稿并标记未连接', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.setDraft('未发送的草稿')
    socket().onClose?.(1006)
    expect(store.snapshot.draft).toBe('未发送的草稿')
    expect(store.snapshot.connected).toBe(false)
  })

  it('草稿发送失败时不静默丢弃', () => {
    const {store} = createStore()
    store.setDraft('你好')
    const result = store.sendText('你好')
    expect(result).toBe(false)
    expect(store.snapshot.draft).toBe('你好')
  })

  it('搜索响应只采用最新请求', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.search('网关')
    socket().onMessage?.(JSON.stringify({kind: 'search', items: [{sessionId: 's1', snippet: 'x'}]}))
    expect(store.snapshot.searchResultIds).toEqual(['s1'])
  })

  it('会话状态复用同一 ConversationStore', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    expect(store.conversation).toBeInstanceOf(ConversationStore)
  })
})

describe('回执兼容', () => {
  it('sent 未回显 requestId 时仍清空草稿', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.setDraft('你好')
    store.sendText('你好')
    socket().onMessage?.(JSON.stringify({kind: 'sent', sessionId: 's1', mode: 'queue'}))
    expect(store.snapshot.draft).toBe('')
  })
})

describe('请求关联', () => {
  it('旧搜索响应不覆盖新搜索', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.search('第一次')
    const first = socket().sent.map(line => JSON.parse(line)).at(-1).requestId
    store.search('第二次')
    const second = socket().sent.map(line => JSON.parse(line)).at(-1).requestId
    socket().onMessage?.(JSON.stringify({kind: 'search', requestId: second,
      items: [{sessionId: 'new', snippet: 'x'}]}))
    socket().onMessage?.(JSON.stringify({kind: 'search', requestId: first,
      items: [{sessionId: 'old', snippet: 'y'}]}))
    expect(store.snapshot.searchResultIds).toEqual(['new'])
  })

  it('新建会话后的消息使用新的 requestId', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectWorkspace('w1')
    store.sendText('你好')
    const create = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'session-create')
    socket().onMessage?.(JSON.stringify({kind: 'session-created', requestId: create.requestId, sessionId: 's-new'}))
    const message = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'message')
    expect(message.requestId).not.toBe(create.requestId)
    expect(message.requestId).toBeTruthy()
  })

  it('历史请求带 requestId，旧页响应不覆盖新页状态', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    const first = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'history')
    expect(first.requestId).toBeTruthy()
    socket().onMessage?.(JSON.stringify({kind: 'history', requestId: 'stale', sessionId: 's1',
      historyFormatVersion: 4, hasMore: true, nextBeforeSeq: 5, events: []}))
    expect(store.conversation.hasMore).toBe(false)
    socket().onMessage?.(JSON.stringify({kind: 'history', requestId: first.requestId, sessionId: 's1',
      historyFormatVersion: 4, hasMore: true, nextBeforeSeq: 9, events: []}))
    expect(store.conversation.nextBeforeSeq).toBe(9)
  })
})

describe('会话草稿', () => {
  it('切换会话后恢复各自的草稿', () => {
    const {store} = createStore()
    store.selectSession('s1')
    store.setDraft('会话一')
    store.selectSession('s2')
    expect(store.snapshot.draft).toBe('')
    store.setDraft('会话二')
    store.selectSession('s1')
    expect(store.snapshot.draft).toBe('会话一')
    store.selectSession('s2')
    expect(store.snapshot.draft).toBe('会话二')
  })

  it('发送回执只清除提交时的草稿版本，即使后来改回相同文本', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.setDraft('第一条')
    store.sendText('第一条')
    const message = socket().sent.map(line => JSON.parse(line)).find(frame => frame.type === 'message')
    store.setDraft('第二条')
    store.setDraft('第一条')
    socket().onMessage?.(JSON.stringify({kind: 'sent', requestId: message.requestId, sessionId: 's1'}))
    expect(store.snapshot.draft).toBe('第一条')
  })

  it('其他会话的回执只清除原会话提交的草稿', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.setDraft('第一条')
    store.sendText('第一条')
    const message = socket().sent.map(line => JSON.parse(line)).find(frame => frame.type === 'message')
    store.selectSession('s2')
    store.setDraft('第二条')
    socket().onMessage?.(JSON.stringify({kind: 'sent', requestId: message.requestId, sessionId: 's1'}))
    expect(store.snapshot.draft).toBe('第二条')
    store.selectSession('s1')
    expect(store.snapshot.draft).toBe('')
  })

  it('新建回执转移草稿且不夺回已经切换的会话', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.startNewSession()
    store.setDraft('提交内容')
    store.sendText('提交内容')
    const create = socket().sent.map(line => JSON.parse(line)).find(frame => frame.type === 'session-create')
    store.setDraft('下一条消息')
    store.selectSession('s2')
    store.setDraft('其他会话的内容')
    socket().onMessage?.(JSON.stringify({
      kind: 'session-created', requestId: create.requestId, sessionId: 's-new',
    }))
    expect(store.snapshot.selectedSessionId).toBe('s2')
    expect(store.snapshot.draft).toBe('其他会话的内容')
    const message = socket().sent.map(line => JSON.parse(line)).find(frame => frame.type === 'message')
    expect(message).toMatchObject({sessionId: 's-new', text: '提交内容'})
    socket().onMessage?.(JSON.stringify({
      kind: 'sent', requestId: message.requestId, sessionId: 's-new',
    }))
    store.selectSession('s-new')
    expect(store.snapshot.draft).toBe('下一条消息')
  })

  it('收到对应的新建错误后保留草稿并允许重试', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.setDraft('待提交')
    store.sendText('待提交')
    const requests = () => socket().sent.map(line => JSON.parse(line))
      .filter(frame => frame.type === 'session-create')
    const reply = (requestId: string) => socket().onMessage?.(JSON.stringify({
      kind: 'error', requestType: 'session-create', requestId, message: '无法创建会话',
    }))
    reply('stale')
    expect(store.sendText('待提交')).toBe(false)
    reply(requests()[0].requestId)
    expect(store.snapshot.draft).toBe('待提交')
    expect(store.sendText('待提交')).toBe(true)
    expect(requests()).toHaveLength(2)
  })

  it('发送回执消耗实际提交的附件，并保留新增附件和其他会话的附件', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    const reply = (frame: object) => socket().onMessage?.(JSON.stringify(frame))
    socket().onSend = frame => {
      if (frame.type === 'file-upload-open') {
        reply({kind: 'file-upload-opened', requestId: frame.requestId, uploadId: frame.name, size: 0})
      }
      if (frame.type === 'file-upload-finish') {
        reply({kind: 'file-upload-completed', requestId: frame.requestId,
          receiptId: `receipt-${frame.uploadId}`, sha256: 'abc'})
      }
    }
    const upload = (name: string) => store.uploadFile({
      name, size: 0, sha256: 'abc', readChunk: async offset => ({offset, data: ''}),
    })
    store.selectSession('s1')
    await upload('first.txt')
    store.setDraft('发送附件')
    store.sendText('发送附件')
    const message = socket().sent.map(line => JSON.parse(line)).find(frame => frame.type === 'message')
    expect(message.files).toEqual([{receiptId: 'receipt-first.txt'}])
    await upload('second.txt')
    store.selectSession('s2')
    await upload('other.txt')
    reply({kind: 'sent', requestId: message.requestId, sessionId: 's1'})
    expect(store.snapshot.uploads.map(file => file.name)).toEqual(['other.txt'])
    store.selectSession('s1')
    expect(store.snapshot.uploads.map(file => file.name)).toEqual(['second.txt'])
  })

  it('发送超时后的无 ID 旧回执不会清空新版本的草稿', async () => {
    vi.useFakeTimers()
    try {
      const {store, socket} = createStore()
      store.connectStored()
      hello(socket())
      store.selectSession('s1')
      store.setDraft('第一条')
      store.sendText('第一条')
      await vi.advanceTimersByTimeAsync(15_000)
      store.setDraft('第二条')
      store.sendText('第二条')
      socket().onMessage?.(JSON.stringify({kind: 'sent', sessionId: 's1'}))
      expect(store.snapshot.draft).toBe('第二条')
      const messages = socket().sent.map(line => JSON.parse(line)).filter(frame => frame.type === 'message')
      socket().onMessage?.(JSON.stringify({kind: 'sent', sessionId: 's1', requestId: messages[1].requestId}))
      expect(store.snapshot.draft).toBe('')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('转写草稿关联', () => {
  it('回填发起会话的最新草稿，即使已切到了另一个会话', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.setDraft('原草稿')
    expect(store.transcribe('record-1', 'd2F2')).toBe(true)
    store.setDraft('最新草稿')
    store.selectSession('s2')
    store.setDraft('另一个草稿')
    socket().onMessage?.(JSON.stringify({kind: 'speech-transcript', requestId: 'record-1', text: '转写文字'}))
    expect(store.snapshot.draft).toBe('另一个草稿')
    expect(store.snapshot.transcribing).toBe(false)
    store.selectSession('s1')
    expect(store.snapshot.draft).toBe('最新草稿\n转写文字')
  })

  it('忽略无 ID 的回包和已取消的迟到回包', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.setDraft('草稿')
    store.transcribe('record-1', 'd2F2')
    socket().onMessage?.(JSON.stringify({kind: 'speech-transcript', text: '无 ID'}))
    expect(store.snapshot.transcribing).toBe(true)
    expect(store.snapshot.draft).toBe('草稿')
    store.cancelTranscription('record-1')
    socket().onMessage?.(JSON.stringify({kind: 'speech-transcript', requestId: 'record-1', text: '迟到结果'}))
    expect(store.snapshot.transcribing).toBe(false)
    expect(store.snapshot.draft).toBe('草稿')
  })

  it('只用对应的错误回执结束转写', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.transcribe('record-1', 'd2F2')
    const reply = (requestId: string) => socket().onMessage?.(JSON.stringify({
      kind: 'error', requestType: 'speech-transcribe', requestId, message: '识别失败',
    }))
    reply('stale')
    expect(store.snapshot.transcribing).toBe(true)
    expect(store.snapshot.error).toBeNull()
    reply('record-1')
    expect(store.snapshot.transcribing).toBe(false)
    expect(store.snapshot.error).toBe('识别失败')
  })

  it('会话创建后转写跟随迁移的草稿', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.setDraft('提交内容')
    store.transcribe('record-1', 'd2F2')
    store.sendText('提交内容')
    const create = socket().sent.map(line => JSON.parse(line)).find(frame => frame.type === 'session-create')
    store.selectSession('s-other')
    socket().onMessage?.(JSON.stringify({
      kind: 'session-created', requestId: create.requestId, sessionId: 's-new',
    }))
    socket().onMessage?.(JSON.stringify({kind: 'speech-transcript', requestId: 'record-1', text: '转写文字'}))
    expect(store.snapshot.draft).toBe('')
    store.selectSession('s-new')
    expect(store.snapshot.draft).toBe('提交内容\n转写文字')
  })

  it('显式开始新会话后丢弃之前未创建草稿的转写结果', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.transcribe('record-1', 'd2F2')
    store.startNewSession()
    store.setDraft('新草稿')
    socket().onMessage?.(JSON.stringify({kind: 'speech-transcript', requestId: 'record-1', text: '迟到结果'}))
    expect(store.snapshot.draft).toBe('新草稿')
    expect(store.snapshot.transcribing).toBe(false)
    expect(socket().sent.map(line => JSON.parse(line))).toContainEqual(
      expect.objectContaining({type: 'speech-cancel', targetRequestId: 'record-1'}),
    )
  })
})

describe('阶段1 底座缺陷', () => {
  it('新建会话不沿用旧选中会话', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().sent.length = 0

    store.startNewSession()
    expect(store.snapshot.selectedSessionId).toBeNull()

    expect(store.sendText('新任务')).toBe(true)
    const frames = socket().sent.map(line => JSON.parse(line))
    expect(frames.some(frame => frame.type === 'message')).toBe(false)
    expect(frames.find(frame => frame.type === 'session-create')).toBeTruthy()
  })

  it('切换工作区后新建也只进入新会话', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.selectWorkspace('w2')
    store.startNewSession()
    store.sendText('另一个任务')
    const send = socket().sent.map(line => JSON.parse(line)).find(frame => frame.type === 'session-create')
    expect(send.workspaceId).toBe('w2')
  })

  it('清除配对应删除凭证并停止重连', () => {
    const {store} = createStore()
    expect(store.credential).not.toBeNull()
    store.forgetHost()
    expect(store.credential).toBeNull()
    expect(store.snapshot.connectionState).toBe('closed')
  })

  it('运行中可以追加排队指令，停止仍独立', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'event', sessionId: 's1', seq: 1, time: 1800000000,
      event: {type: 'turn/start', turn: 1}}))
    expect(store.snapshot.running).toBe(true)
    socket().sent.length = 0

    expect(store.sendText('补充一句')).toBe(true)
    const frames = socket().sent.map(line => JSON.parse(line))
    const message = frames.find(frame => frame.type === 'message')
    expect(message).toMatchObject({type: 'message', sessionId: 's1', mode: 'queue', text: '补充一句'})
    expect(frames.some(frame => frame.type === 'session-cancel')).toBe(false)
  })

  it('重复点击发送不会重复入队', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().sent.length = 0
    store.sendText('一次')
    expect(store.sendText('一次')).toBe(false)
    const messages = socket().sent.map(line => JSON.parse(line)).filter(frame => frame.type === 'message')
    expect(messages).toHaveLength(1)
  })
})

describe('搜索状态', () => {
  it('零命中显示空结果而不是全量列表', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    socket().onMessage?.(JSON.stringify({kind: 'workspaces', items: [
      {workspaceId: 'w1', path: '/a', title: 'A', sessionIds: ['s1']},
    ]}))
    socket().onMessage?.(JSON.stringify({kind: 'sessions', items: [
      {sessionId: 's1', updatedAt: 1, running: false, blank: false, projections: {values: {title: '旧'}}},
    ]}))
    store.search('不存在的关键词')
    expect(store.snapshot.searchState).toBe('searching')
    socket().onMessage?.(JSON.stringify({kind: 'search', items: []}))
    expect(store.snapshot.searchState).toBe('empty')
    expect(store.snapshot.searchResultIds).toEqual([])
  })

  it('清空关键词回到完整列表', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.search('关键词')
    store.search('')
    expect(store.snapshot.searchState).toBe('idle')
    expect(store.snapshot.searchResultIds).toEqual([])
  })

  it('旧网关无 requestId 时串行：迟到旧响应不覆盖新查询', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.search('第一次')
    store.search('第二次')
    // 串行策略：第二次在第一次响应到达前不发出。
    const searches = () => socket().sent.map(line => JSON.parse(line)).filter(f => f.type === 'search')
    expect(searches()).toHaveLength(1)
    // 第一次响应（无 requestId）回来后，才发出第二次。
    socket().onMessage?.(JSON.stringify({kind: 'search', items: [{sessionId: 'old'}]}))
    expect(searches()).toHaveLength(2)
    expect(searches().at(-1).query).toBe('第二次')
    socket().onMessage?.(JSON.stringify({kind: 'search', items: [{sessionId: 'new'}]}))
    expect(store.snapshot.searchResultIds).toEqual(['new'])
  })
})

describe('阶段2 会话配置与轨迹', () => {
  it('选择会话时请求命令目录与模型能力', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    socket().sent.length = 0
    store.selectSession('s1')
    const types = socket().sent.map(line => JSON.parse(line).type)
    expect(types).toEqual(expect.arrayContaining([
      'subscribe', 'history', 'models', 'permission-options', 'commands',
    ]))
  })

  it('模型与权限回执更新当前配置', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    socket().onMessage?.(JSON.stringify({kind: 'models', routable: true,
      current: {provider: 'deepseek', model: 'v4', reasoningEffort: 'high'}, groups: []}))
    socket().onMessage?.(JSON.stringify({kind: 'permission-options',
      options: [{value: 'workspace-write', name: '工作区写入'}], currentValue: 'workspace-write'}))
    expect(store.snapshot.model?.model).toBe('v4')
    expect(store.snapshot.permissions?.currentValue).toBe('workspace-write')
  })

  it('重命名与置顶走宿主回执', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    socket().onMessage?.(JSON.stringify({kind: 'workspaces', items: [
      {workspaceId: 'w1', path: '/a', title: 'A', sessionIds: ['s1']},
    ]}))
    socket().onMessage?.(JSON.stringify({kind: 'sessions', items: [
      {sessionId: 's1', updatedAt: 1, running: false, blank: false, projections: {values: {title: '旧'}}},
    ]}))
    store.renameSession('s1', '新名称')
    const rename = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'session-rename')
    expect(rename).toMatchObject({type: 'session-rename', sessionId: 's1', title: '新名称'})

    socket().onMessage?.(JSON.stringify({kind: 'session-renamed', sessionId: 's1', title: '新名称'}))
    expect(store.snapshot.sessions[0].title).toBe('新名称')
  })

  it('轨迹统计来自当前对话', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'event', sessionId: 's1', seq: 1, time: 100,
      event: {type: 'user/message', text: '指令'}}))
    socket().onMessage?.(JSON.stringify({kind: 'event', sessionId: 's1', seq: 2, time: 110,
      event: {type: 'tool/call', name: 'bash', arguments: {command: 'ls'}}}))
    expect(store.snapshot.trajectory?.turns).toBe(1)
  })
})

describe('审查修复', () => {
  it('发送回执丢失后超时释放，不会永久卡住', async () => {
    vi.useFakeTimers()
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    expect(store.sendText('第一次')).toBe(true)
    expect(store.sendText('第二次')).toBe(false)
    vi.advanceTimersByTime(20_000)
    socket().sent.length = 0
    expect(store.sendText('第三次')).toBe(true)
    expect(store.snapshot.draft).toBe('')  // setDraft 未调用，仍为空
    vi.useRealTimers()
  })

  it('其他会话的 sent 不清空当前草稿', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.setDraft('保留我')
    store.sendText('保留我')
    socket().onMessage?.(JSON.stringify({kind: 'sent', sessionId: 'other', requestId: 'unknown'}))
    expect(store.snapshot.draft).toBe('保留我')
  })

  it('forgetHost 复位发送中状态，重新配对后可发送', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.sendText('卡住')
    store.forgetHost()
    // 重新注入凭证并连接
    const restored = createStore()
    restored.store.connectStored()
    hello(restored.socket())
    restored.store.selectSession('s1')
    expect(restored.store.sendText('恢复')).toBe(true)
  })

  it('清空搜索后迟到的旧回包不写回', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.search('关键词')
    store.search('')
    socket().onMessage?.(JSON.stringify({kind: 'search', items: [{sessionId: 'late'}]}))
    expect(store.snapshot.searchState).toBe('idle')
    expect(store.snapshot.searchResultIds).toEqual([])
  })

  it('切换会话清空上一会话的模型与权限选中态', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    socket().onMessage?.(JSON.stringify({kind: 'models', routable: true,
      current: {provider: 'p', model: 'm'}, groups: []}))
    store.selectSession('s1')
    store.startNewSession()
    expect(store.snapshot.model).toBeNull()
    expect(store.snapshot.permissions).toBeNull()
  })

  it('置顶基于宿主回执的 pinnedSessionIds', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    socket().onMessage?.(JSON.stringify({kind: 'workspaces', items: [
      {workspaceId: 'w1', path: '/a', title: 'A', sessionIds: ['s1']},
    ]}))
    socket().onMessage?.(JSON.stringify({kind: 'sessions', items: [
      {sessionId: 's1', updatedAt: 1, running: false, blank: false, projections: {values: {title: 'X'}}},
    ]}))
    store.togglePinned('s1')
    socket().onMessage?.(JSON.stringify({kind: 'session-pin-set', sessionId: 's1', pinned: true}))
    socket().onMessage?.(JSON.stringify({kind: 'session-pins', pinnedSessionIds: ['s1']}))
    expect(store.snapshot.sessions).toHaveLength(1)
  })

  it('加载更早出错后按钮可再次点击', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'history', sessionId: 's1', historyFormatVersion: 4,
      hasMore: true, nextBeforeSeq: 5, events: []}))
    store.loadOlder()
    expect(store.conversation.loadingOlder).toBe(true)
    socket().onMessage?.(JSON.stringify({kind: 'error', message: 'boom', requestType: 'history'}))
    expect(store.conversation.loadingOlder).toBe(false)
  })
})

describe('恢复与隔离', () => {
  it('resyncSession 在相同会话上也会重新订阅', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().sent.length = 0
    store.resyncSession('s1')
    const types = socket().sent.map(line => JSON.parse(line).type)
    expect(types).toContain('subscribe')
    expect(types).toContain('history')
  })

  it('主动断开后前台恢复不再自动重连，但保留凭证供手动重连', async () => {
    const {store, socket} = createStore()
    await store.connectStored()
    hello(socket())
    expect(store.snapshot.userDisconnected).toBe(false)
    store.disconnect()
    expect(store.snapshot.userDisconnected).toBe(true)
    expect(store.credential).not.toBeNull()
    socket().sent.length = 0
    store.resume()
    expect(socket().sent).toHaveLength(0)

    expect(await store.connectStored()).toBe(true)
    expect(store.snapshot.userDisconnected).toBe(false)
    store.disconnect()
    store.forgetHost()
    expect(store.snapshot.userDisconnected).toBe(false)
    expect(store.credential).toBeNull()
  })
})

describe('阶段3 文件与改动', () => {
  it('请求文件列表带 requestId 并解析条目', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().sent.length = 0
    store.listFiles()
    const request = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-list')
    expect(request.requestId).toBeTruthy()

    socket().onMessage?.(JSON.stringify({kind: 'file-list', requestId: request.requestId,
      path: '', entries: [
        {name: 'src', path: 'src', kind: 'directory'},
        {name: 'a.ts', path: 'a.ts', kind: 'file', bytes: 2048},
      ]}))
    expect(store.snapshot.files.map(f => f.name)).toEqual(['src', 'a.ts'])
  })

  it('改动摘要按 seq 保存文件清单', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.requestChanges(160)
    const request = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'workspace-changes-summary')
    socket().onMessage?.(JSON.stringify({kind: 'workspace-changes-summary',
      requestId: request.requestId, seq: 160,
      summary: {turn: 3, total: 1, added: 2, deleted: 1,
        files: [{path: 'a.ts', display: 'a.ts', added: 2, deleted: 1}]}}))
    expect(store.snapshot.changes?.files[0].path).toBe('a.ts')
  })

  it('旧 seq 的 diff 回包不覆盖当前文件', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    store.requestChanges(160)
    const summaryRequest = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'workspace-changes-summary')
    socket().onMessage?.(JSON.stringify({kind: 'workspace-changes-summary',
      requestId: summaryRequest.requestId, seq: 160,
      summary: {turn: 3, total: 2, files: [
        {path: 'a.ts', display: 'a.ts'}, {path: 'b.ts', display: 'b.ts'}]}}))
    store.requestChangesDiff(161, 0)
    const first = socket().sent.map(line => JSON.parse(line)).filter(f => f.type === 'workspace-changes-diff').at(-1)
    expect(first).toMatchObject({seq: 160, index: 0})
    store.requestChangesDiff(160, 1)
    socket().onMessage?.(JSON.stringify({kind: 'workspace-changes-diff', requestId: first.requestId,
      seq: 160, index: 0, diff: {kind: 'text', path: 'stale.ts', hunks: []}}))
    expect(store.snapshot.activeDiff).toBeNull()
  })
})

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('下载协议', () => {
  it('小程序专用网关报告过大文件时取消传输，不请求文件内容', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    const reply = (frame: object) => socket().onMessage?.(JSON.stringify(frame))
    reply({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['miniprogram-gateway-v1', 'file-downloads']})
    store.selectSession('s1')
    socket().onSend = frame => {
      if (frame.type === 'file-download-open') {
        reply({kind: 'file-download-opened', requestId: frame.requestId, transferId: 'oversized',
          sessionId: 's1', size: 32 * 1024 * 1024 + 1, chunkBytes: 512 * 1024})
      }
      if (frame.type === 'file-download-read') {
        reply({kind: 'error', requestType: 'file-download-read', transferId: 'oversized', message: '不应读取文件'})
      }
    }
    await expect(store.downloadFile('large.bin')).resolves.toBeNull()
    expect(store.snapshot.error).toContain('32 MB')
    const frames = socket().sent.map(line => JSON.parse(line))
    expect(frames.some(frame => frame.type === 'file-download-read')).toBe(false)
    expect(frames.at(-1)).toEqual({type: 'file-download-cancel', transferId: 'oversized'})
  })

  it('同步收到打开回执，再按无 requestId 的分块响应推进字节偏移', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    const reply = (frame: object) => socket().onMessage?.(JSON.stringify(frame))
    socket().onSend = frame => {
      if (frame.type === 'file-download-open') {
        reply({kind: 'file-download-opened', requestId: frame.requestId, transferId: 't1',
          sessionId: 's1', name: 'a.txt', path: 'a.txt', size: 5, chunkBytes: 3})
      }
      if (frame.type === 'file-download-read' && frame.offset === 0) {
        reply({kind: 'file-download-chunk', transferId: 't1', offset: 3, data: 'bad=', eof: false})
        reply({kind: 'file-download-chunk', transferId: 't1', offset: 0, data: 'aGVs', eof: false})
      }
      if (frame.type === 'file-download-read' && frame.offset === 3) {
        reply({kind: 'file-download-chunk', transferId: 'other', offset: 3, data: 'bad=', eof: true})
        reply({kind: 'file-download-chunk', transferId: 't1', offset: 3, data: 'bG8=', eof: true,
          sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'})
      }
    }
    const result = store.downloadFile('a.txt')
    await flush()
    const reads = socket().sent.map(line => JSON.parse(line)).filter(frame => frame.type === 'file-download-read')
    expect(reads).toEqual([
      {type: 'file-download-read', transferId: 't1', offset: 0},
      {type: 'file-download-read', transferId: 't1', offset: 3},
    ])
    await expect(result).resolves.toEqual({kind: 'text', preview: 'hello'})
  })

  it.each([
    {size: 0, digest: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      result: {kind: 'text', preview: ''}, cancel: false},
    {size: 1, digest: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      result: null, cancel: true},
    {size: 0, digest: '0'.repeat(64), result: null, cancel: true},
  ])('零字节 EOF 仅在大小和摘要匹配时成功（声明大小=$size，取消=$cancel）', async row => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    const reply = (frame: object) => socket().onMessage?.(JSON.stringify(frame))
    socket().onSend = frame => {
      if (frame.type === 'file-download-open') {
        queueMicrotask(() => reply({kind: 'file-download-opened', requestId: frame.requestId,
          transferId: 't1', sessionId: 's1', name: 'a.txt', path: 'a.txt', size: row.size, chunkBytes: 3}))
      }
      if (frame.type === 'file-download-read') {
        reply({kind: 'file-download-chunk', transferId: 't1', offset: 0, data: '', eof: true, sha256: row.digest})
      }
    }
    const result = store.downloadFile('a.txt')
    const settled = vi.fn()
    void result.then(settled)
    await flush()
    expect(settled).toHaveBeenCalledWith(row.result)
    expect(socket().sent.map(line => JSON.parse(line)).some(frame =>
      frame.type === 'file-download-cancel' && frame.transferId === 't1')).toBe(row.cancel)
  })
})

describe('阶段3 上传状态机', () => {
  it('逐块推进并在 finish 校验摘要后才算完成', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')

    const upload = store.uploadFile({name: 'a.bin', size: 4, sha256: 'abc',
      readChunk: async offset => ({offset, data: 'QUJDRA=='})})
    const open = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-open')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-opened', requestId: open.requestId,
      uploadId: 'u1', size: 4, chunkBytes: 1024}))

    await flush()
    const chunk = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-chunk')
    expect(chunk).toMatchObject({uploadId: 'u1', offset: 0, data: 'QUJDRA=='})

    // 偏移不符必须失败，而不是当作成功。
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-chunk-accepted',
      requestId: chunk.requestId, uploadId: 'u1', nextOffset: 999}))
    await expect(upload).rejects.toThrow()

    expect(store.snapshot.uploads[0]?.status).toBe('error')
  })

  it('finish 摘要不一致时判定失败', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')

    const upload = store.uploadFile({name: 'a.bin', size: 4, sha256: 'abc',
      readChunk: async offset => ({offset, data: 'QUJDRA=='})})
    const open = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-open')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-opened', requestId: open.requestId,
      uploadId: 'u1', size: 4}))
    await flush()
    const chunk = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-chunk')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-chunk-accepted',
      requestId: chunk.requestId, uploadId: 'u1', nextOffset: 4}))
    await flush()

    const finish = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-finish')
    expect(finish).toMatchObject({uploadId: 'u1'})
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-completed', requestId: finish.requestId,
      uploadId: 'u1', receiptId: 'rc1', sha256: 'different',
      file: {attachmentId: 'att1', bytes: 4, name: 'a.bin'}}))
    await expect(upload).rejects.toThrow(/摘要|校验/)
  })

  it('完成回执带正确摘要与 receiptId 才算成功', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')

    const upload = store.uploadFile({name: 'a.bin', size: 4, sha256: 'abc',
      readChunk: async offset => ({offset, data: 'QUJDRA=='})})
    const open = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-open')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-opened', requestId: open.requestId,
      uploadId: 'u1', size: 4}))
    await flush()
    const chunk = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-chunk')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-chunk-accepted',
      requestId: chunk.requestId, uploadId: 'u1', nextOffset: 4}))
    await flush()
    const finish = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-finish')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-completed', requestId: finish.requestId,
      uploadId: 'u1', receiptId: 'rc1', sha256: 'abc',
      file: {attachmentId: 'att1', bytes: 4, name: 'a.bin'}}))
    await expect(upload).resolves.toBe('rc1')
    expect(store.snapshot.uploads[0]?.status).toBe('ready')
  })
})

describe('本轮改动自动拉取', () => {
  it('收到 workspace/changes 事件后请求摘要', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().sent.length = 0
    socket().onMessage?.(JSON.stringify({kind: 'event', sessionId: 's1', seq: 160, time: 1,
      event: {type: 'workspace/changes', data: {turn: 3}}}))
    const summary = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'workspace-changes-summary')
    expect(summary).toMatchObject({seq: 160})
  })

  it('同一 seq 不重复拉取', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    const frame = JSON.stringify({kind: 'event', sessionId: 's1', seq: 160, time: 1,
      event: {type: 'workspace/changes', data: {turn: 3}}})
    socket().onMessage?.(frame)
    socket().onMessage?.(frame)
    const requests = socket().sent.map(line => JSON.parse(line)).filter(f => f.type === 'workspace-changes-summary')
    expect(requests).toHaveLength(1)
  })
})

describe('附件随消息发送', () => {
  it('已上传文件在发送时附带回执，发送后清空', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')

    const upload = store.uploadFile({name: 'a.bin', size: 4, sha256: 'abc',
      readChunk: async offset => ({offset, data: 'QUJDRA=='})})
    const open = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-open')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-opened', requestId: open.requestId,
      uploadId: 'u1', size: 4}))
    await flush()
    const chunk = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-chunk')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-chunk-accepted',
      requestId: chunk.requestId, uploadId: 'u1', nextOffset: 4}))
    await flush()
    const finish = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-finish')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-completed', requestId: finish.requestId,
      uploadId: 'u1', receiptId: 'rc1', sha256: 'abc',
      file: {attachmentId: 'att1', bytes: 4, name: 'a.bin'}}))
    await expect(upload).resolves.toBe('rc1')

    socket().sent.length = 0
    store.sendText('看这个文件')
    const message = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'message')
    expect(message.files).toEqual([{receiptId: 'rc1'}])

    socket().onMessage?.(JSON.stringify({kind: 'sent', sessionId: 's1', requestId: message.requestId}))
    expect(store.snapshot.uploads).toEqual([])
  })
})

describe('阶段4 投影与能力', () => {
  it('hello 决定能力开关', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['agent-team-v1', 'queue-control']}))
    expect(store.snapshot.capabilities.team).toBe(true)
    expect(store.snapshot.capabilities.plugins).toBe(false)
  })

  it('未声明团队能力时不发送请求', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().sent.length = 0
    expect(store.requestTeam()).toBe(false)
    expect(socket().sent).toHaveLength(0)
  })

  it('任务与 Goal 投影按会话隔离', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'tasks-updated', sessionId: 's1', asOfSeq: 10,
      todos: [{content: '读代码', status: 'completed'}, {content: '改实现', status: 'in_progress'}]}))
    expect(store.snapshot.tasks).toHaveLength(2)

    socket().onMessage?.(JSON.stringify({kind: 'goal-updated', sessionId: 's1', asOfSeq: 11,
      goal: {goal: {id: 'g1', revision: 1, objective: '完成', phase: 'active'}, roundsStarted: 3}}))
    expect(store.snapshot.goal).toMatchObject({id: 'g1', roundsStarted: 3})

    // 切到其他会话后必须清空，不能串会话
    store.selectSession('s2')
    expect(store.snapshot.tasks).toEqual([])
    expect(store.snapshot.goal).toBeNull()
  })

  it('其他会话的投影通知被忽略', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'tasks-updated', sessionId: 'other',
      asOfSeq: 10, todos: [{content: '别处', status: 'pending'}]}))
    expect(store.snapshot.tasks).toEqual([])
  })

  it('定时任务与插件目录解析', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['schedule-management-v2', 'plugin-management-v1']}))
    store.requestSchedules()
    const request = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'schedule-list')
    socket().onMessage?.(JSON.stringify({kind: 'schedule-list', requestId: request.requestId,
      items: [{id: 'id1', title: '日报', status: 'active'}], hasMore: false}))
    expect(store.snapshot.schedules.items[0].title).toBe('日报')

    store.requestPlugins()
    socket().onMessage?.(JSON.stringify({kind: 'plugin-catalog', managementAvailable: false,
      bundles: [], plugins: [], officialItems: []}))
    expect(store.snapshot.plugins?.managementAvailable).toBe(false)
    expect(store.setPluginEnabled('x', true)).toBe(false)
  })
})

describe('插件启停回执', () => {
  it('成功回执后更新状态，失败保留原值', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.requestPlugins()
    socket().onMessage?.(JSON.stringify({kind: 'plugin-catalog', managementAvailable: true,
      settingsWritable: true,
      bundles: [{name: 'b1', enabled: false}], plugins: [], officialItems: []}))

    store.setPluginEnabled('b1', true)
    // 未收到回执前保持原值（不做乐观更新）
    expect(store.snapshot.plugins?.bundles[0].enabled).toBe(false)

    socket().onMessage?.(JSON.stringify({kind: 'plugin-bundle-set-enabled', name: 'b1',
      enabled: true, result: {applied: true}}))
    expect(store.snapshot.plugins?.bundles[0].enabled).toBe(true)
  })

  it('宿主拒绝时保留原状态', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.requestPlugins()
    socket().onMessage?.(JSON.stringify({kind: 'plugin-catalog', managementAvailable: true,
      settingsWritable: true, bundles: [{name: 'b1', enabled: true}], plugins: [], officialItems: []}))
    store.setPluginEnabled('b1', false)
    socket().onMessage?.(JSON.stringify({kind: 'plugin-bundle-set-enabled', name: 'b1',
      enabled: false, result: {applied: false, reason: 'blocked'}}))
    expect(store.snapshot.plugins?.bundles[0].enabled).toBe(true)
  })
})

describe('阶段4 会话隔离与水位', () => {
  it('tasks 通知带 asOfSeq，旧帧不覆盖', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'tasks-updated', sessionId: 's1', asOfSeq: 20,
      todos: [{content: '新任务', status: 'pending'}]}))
    socket().onMessage?.(JSON.stringify({kind: 'tasks-updated', sessionId: 's1', asOfSeq: 10,
      todos: [{content: '旧任务', status: 'pending'}]}))
    expect(store.snapshot.tasks[0].content).toBe('新任务')
  })

  it('缺少 todos 字段的通知不清空任务清单', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'tasks-updated', sessionId: 's1', asOfSeq: 20,
      todos: [{content: '保留', status: 'pending'}]}))
    socket().onMessage?.(JSON.stringify({kind: 'tasks-updated', sessionId: 's1', asOfSeq: 21}))
    expect(store.snapshot.tasks).toHaveLength(1)
  })

  it('其他会话的团队投影不覆盖当前会话', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['agent-team-v1', 'subagent-conversations-v1']}))
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'agent-team-updated', sessionId: 's1', asOfSeq: 5,
      agentTeam: {enabled: true, members: [{id: 'lead', name: 'L'}], tasks: []}}))
    socket().onMessage?.(JSON.stringify({kind: 'agent-team-updated', sessionId: 'other', asOfSeq: 6,
      agentTeam: null}))
    expect(store.snapshot.team.members).toHaveLength(1)
  })

  it('其他会话的子会话目录不覆盖当前会话', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['agent-team-v1', 'subagent-conversations-v1']}))
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'subagents', sessionId: 's1',
      subagents: [{sessionId: 'a', name: 'A', mode: 'continuable'}]}))
    socket().onMessage?.(JSON.stringify({kind: 'subagents', sessionId: 'other',
      subagents: [{sessionId: 'b', name: 'B', mode: 'one-shot'}]}))
    expect(store.snapshot.subagents.map(item => item.sessionId)).toEqual(['a'])
  })

  it('子会话请求需要 subagent-conversations-v1', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['agent-team-v1']}))
    store.selectSession('s1')
    socket().sent.length = 0
    expect(store.requestSubagents()).toBe(false)
    expect(socket().sent).toHaveLength(0)
  })

  it('settingsWritable=false 时不发插件写请求', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.requestPlugins()
    socket().onMessage?.(JSON.stringify({kind: 'plugin-catalog', managementAvailable: true,
      settingsWritable: false, bundles: [{name: 'b1', enabled: true}], plugins: [], officialItems: []}))
    socket().sent.length = 0
    expect(store.setPluginEnabled('b1', false)).toBe(false)
    expect(socket().sent).toHaveLength(0)
  })

  it('定时任务请求失败后不永久丢弃后续列表', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['schedule-management-v2']}))
    store.requestSchedules()
    const first = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'schedule-list')
    socket().onMessage?.(JSON.stringify({kind: 'error', message: 'boom', requestType: 'schedule-list'}))
    // 失败后重新请求，新回执必须被接受
    store.requestSchedules()
    const second = socket().sent.map(line => JSON.parse(line)).filter(f => f.type === 'schedule-list').at(-1)
    socket().onMessage?.(JSON.stringify({kind: 'schedule-list', requestId: second.requestId,
      items: [{id: 'n1', title: '恢复', status: 'active'}]}))
    expect(store.snapshot.schedules.items[0].title).toBe('恢复')
    expect(first.requestId).not.toBe(second.requestId)
  })

  it('baseline 的 Goal 轮次不被清零', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'goal-updated', sessionId: 's1', asOfSeq: 9,
      goal: {goal: {id: 'g1', revision: 1, objective: 'X', phase: 'active'}, roundsStarted: 4}}))
    socket().onMessage?.(JSON.stringify({kind: 'projection-baseline', projections: {
      s1: {asOfSeq: 9, values: {goal: {goal: {id: 'g1', revision: 1, objective: 'X', phase: 'active'},
        roundsStarted: 4}}},
    }}))
    expect(store.snapshot.goal?.roundsStarted).toBe(4)
  })
})

describe('子智能体会话地址', () => {
  it('使用目录里的直接父子地址订阅、分页、查询任务、发送与停止', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['subagent-conversations-v1']}))
    store.selectSession('lead')
    const reply = (frame: object) => socket().onMessage?.(JSON.stringify(frame))
    reply({kind: 'subagents', sessionId: 'lead', projectionState: 'ready', asOfSeq: 12,
      subagentCatalog: [{id: 'child', name: '校对员', mode: 'continuable'}]})
    const entry = store.snapshot.subagents[0]
    expect(entry).toMatchObject({sessionId: 'child', parentSessionId: 'lead', resumable: true})
    socket().sent.length = 0
    expect(store.selectSubagent(entry)).toBe(true)
    expect(store.snapshot.subagent?.sessionId).toBe('child')
    const address = {sessionId: 'child', parentSessionId: 'lead', subagentMode: 'continuable'}
    const frames = () => socket().sent.map(line => JSON.parse(line))
    const history = frames().find(frame => frame.type === 'history')
    expect(history).toMatchObject({type: 'history', ...address})
    reply({kind: 'history', requestId: history.requestId, ...address,
      historyFormatVersion: 4, hasMore: true, nextBeforeSeq: 7, events: []})
    store.loadOlder()
    store.requestTasks()
    store.requestGoal()
    expect(store.sendText('继续校对')).toBe(true)
    store.stop()
    expect(frames()).toEqual(expect.arrayContaining([
      expect.objectContaining({type: 'subscribe', ...address}),
      expect.objectContaining({type: 'history', beforeSeq: 7, ...address}),
      expect.objectContaining({type: 'tasks', ...address}),
      expect.objectContaining({type: 'goal', ...address}),
      expect.objectContaining({type: 'message', text: '继续校对', ...address}),
      expect.objectContaining({type: 'session-cancel', ...address}),
    ]))
    expect(frames().some(frame => ['models', 'permission-options', 'commands'].includes(frame.type))).toBe(false)
    store.selectSession('lead')
    expect(store.snapshot.subagent).toBeNull()
    const lead = frames().filter(frame => frame.type === 'subscribe').at(-1)
    expect(lead).toEqual({type: 'subscribe', sessionId: 'lead', assistantStream: true})
  })

  it.each(['one-shot', 'unknown'])('允许 %s 查看历史，拒绝发送、停止及不支持的会话写入', mode => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['subagent-conversations-v1']}))
    store.selectSession('lead')
    socket().onMessage?.(JSON.stringify({kind: 'subagents', sessionId: 'lead',
      subagents: [{sessionId: 'child', mode}]}))
    const entry = store.snapshot.subagents[0]
    expect(typeof store.selectSubagent).toBe('function')
    expect(store.selectSubagent({...entry, parentSessionId: 'other'})).toBe(false)
    expect(store.selectSubagent(entry)).toBe(true)
    const history = socket().sent.map(line => JSON.parse(line))
      .filter(frame => frame.type === 'history').at(-1)
    expect(history).toMatchObject({sessionId: 'child', parentSessionId: 'lead', subagentMode: mode})
    socket().sent.length = 0
    store.setDraft('草稿')
    expect(store.sendText('草稿')).toBe(false)
    store.stop()
    expect(store.runCommand('/help')).toBe(false)
    expect(store.selectModel('p', 'm', null)).toBe(false)
    expect(store.listFiles()).toBe(false)
    socket().onMessage?.(JSON.stringify({kind: 'question-requested', sessionId: 'child', rpcId: 'question', questions: []}))
    expect(store.cancelQuestion('question')).toBe(false)
    expect(store.snapshot.draft).toBe('草稿')
    expect(socket().sent).toHaveLength(0)
  })
})

describe('阶段4 写操作', () => {
  it('Goal 编辑携带 CAS 并重新拉取', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'goal-updated', sessionId: 's1', asOfSeq: 5,
      goal: {goal: {id: 'g1', revision: 7, objective: '旧', phase: 'active'}, roundsStarted: 1}}))
    socket().sent.length = 0

    expect(store.editGoal({objective: '新目标'})).toBe(true)
    const request = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'goal-edit')
    expect(request).toMatchObject({type: 'goal-edit', sessionId: 's1',
      ref: {id: 'g1', revision: 7}, objective: '新目标'})

    socket().sent.length = 0
    socket().onMessage?.(JSON.stringify({kind: 'goal-edit'}))
    expect(socket().sent.map(line => JSON.parse(line)).some(f => f.type === 'goal')).toBe(true)
  })

  it('无变化的 Goal 编辑不发请求', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'goal-updated', sessionId: 's1', asOfSeq: 5,
      goal: {goal: {id: 'g1', revision: 7, objective: '旧', phase: 'active'}, roundsStarted: 1}}))
    socket().sent.length = 0
    expect(store.editGoal({objective: '旧'})).toBe(false)
    expect(socket().sent).toHaveLength(0)
  })

  it('定时任务冲突标记并保留，不静默丢弃', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['schedule-management-v2']}))
    socket().onMessage?.(JSON.stringify({kind: 'schedule-edit', code: 'schedule_conflict'}))
    expect(store.snapshot.schedules.conflict).toBe(true)
  })

  it('没有定时任务能力时不发创建请求', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    socket().sent.length = 0
    const result = await store.createSchedule({title: 'a', prompt: 'b', rule: 'FREQ=DAILY'})
    expect(result).toBeTruthy()
    expect(socket().sent).toHaveLength(0)
  })

  it('创建前校验草稿', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['schedule-management-v2']}))
    socket().sent.length = 0
    const result = await store.createSchedule({title: '', prompt: 'b', rule: 'FREQ=DAILY'})
    expect(result).toBe('请填写任务名称')
    expect(socket().sent).toHaveLength(0)
  })

  it('创建任务只在匹配的成功回执后完成并刷新列表', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['schedule-management-v2']}))
    const result = Promise.resolve(store.createSchedule({title: '日报', prompt: '汇总', rule: 'FREQ=DAILY'}))
    const settled = vi.fn()
    void result.then(settled)
    const frames = () => socket().sent.map(line => JSON.parse(line))
    const request = frames().find(frame => frame.type === 'schedule-create')
    socket().onMessage?.(JSON.stringify({kind: 'schedule-create', requestId: 'stale', id: 'task-old'}))
    await flush()
    expect(settled).not.toHaveBeenCalled()
    expect(frames().some(frame => frame.type === 'schedule-list')).toBe(false)
    socket().onMessage?.(JSON.stringify({kind: 'schedule-create', requestId: request.requestId, id: 'task-1'}))
    await expect(result).resolves.toBeNull()
    expect(frames().some(frame => frame.type === 'schedule-list')).toBe(true)
  })

  it('编辑冲突返回表单错误，并用原始版本号提交后重新拉取列表', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['schedule-management-v2']}))
    store.requestSchedules()
    const frames = () => socket().sent.map(line => JSON.parse(line))
    const list = frames().find(frame => frame.type === 'schedule-list')
    const revision = '2026-12-03T10:00:00.000Z'
    socket().onMessage?.(JSON.stringify({kind: 'schedule-list', requestId: list.requestId,
      items: [{id: 'task-1', title: '旧标题', updatedAt: revision}]}))
    const result = store.editSchedule(store.snapshot.schedules.items[0], {title: '新标题'})
    const request = frames().find(frame => frame.type === 'schedule-edit')
    expect(request).toMatchObject({id: 'task-1', expectedUpdatedAt: revision, patch: {title: '新标题'}})
    socket().onMessage?.(JSON.stringify({kind: 'schedule-edit', requestId: request.requestId,
      id: 'task-1', code: 'schedule_conflict'}))
    expect(await result).toBeTruthy()
    expect(store.snapshot.schedules.conflict).toBe(true)
    expect(frames().filter(frame => frame.type === 'schedule-list')).toHaveLength(2)
  })

  it('无法发送任务写入时立即返回表单错误', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['schedule-management-v2']}))
    store.disconnect()
    const result = await store.createSchedule({title: '日报', prompt: '汇总', rule: 'FREQ=DAILY'})
    expect(result).toBeTruthy()
  })
})

describe('定时任务冲突（error 帧）', () => {
  it('冲突错误帧置位 conflict 并重新读取', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true,
      capabilities: ['schedule-management-v2']}))
    socket().sent.length = 0
    socket().onMessage?.(JSON.stringify({kind: 'error', message: 'conflict',
      code: 'schedule_conflict', requestType: 'schedule-edit'}))
    expect(store.snapshot.schedules.conflict).toBe(true)
    expect(socket().sent.map(line => JSON.parse(line)).some(f => f.type === 'schedule-list')).toBe(true)
  })
})

describe('界面增强所需状态能力', () => {
  it('snapshot 暴露置顶列表并支持单个移除已上传附件', async () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    socket().onMessage?.(JSON.stringify({kind: 'session-pins', pinnedSessionIds: ['s1']}))
    expect(store.snapshot.pinnedSessionIds).toEqual(['s1'])

    const uploadOne = store.uploadFile({
      name: 'first.txt', size: 1, sha256: 'aaa',
      readChunk: async offset => ({offset, data: 'MQ=='}),
    })
    const open1 = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-open')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-opened', requestId: open1.requestId,
      uploadId: 'u1', size: 1}))
    await flush()
    const chunk1 = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-chunk')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-chunk-accepted',
      requestId: chunk1.requestId, uploadId: 'u1', nextOffset: 1}))
    await flush()
    const fin1 = socket().sent.map(line => JSON.parse(line)).find(f => f.type === 'file-upload-finish')
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-completed', requestId: fin1.requestId,
      uploadId: 'u1', receiptId: 'r1', sha256: 'aaa',
      file: {attachmentId: 'a1', bytes: 1, name: 'first.txt'}}))
    await uploadOne

    const uploadTwo = store.uploadFile({
      name: 'second.txt', size: 1, sha256: 'bbb',
      readChunk: async offset => ({offset, data: 'Mg=='}),
    })
    const open2 = socket().sent.map(line => JSON.parse(line)).filter(f => f.type === 'file-upload-open').at(-1)
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-opened', requestId: open2.requestId,
      uploadId: 'u2', size: 1}))
    await flush()
    const chunk2 = socket().sent.map(line => JSON.parse(line)).filter(f => f.type === 'file-upload-chunk').at(-1)
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-chunk-accepted',
      requestId: chunk2.requestId, uploadId: 'u2', nextOffset: 1}))
    await flush()
    const fin2 = socket().sent.map(line => JSON.parse(line)).filter(f => f.type === 'file-upload-finish').at(-1)
    socket().onMessage?.(JSON.stringify({kind: 'file-upload-completed', requestId: fin2.requestId,
      uploadId: 'u2', receiptId: 'r2', sha256: 'bbb',
      file: {attachmentId: 'a2', bytes: 1, name: 'second.txt'}}))
    await uploadTwo

    expect(store.snapshot.uploads.map(item => item.name)).toEqual(['first.txt', 'second.txt'])
    store.removeUpload(0)
    expect(store.snapshot.uploads.map(item => item.name)).toEqual(['second.txt'])
  })

  it('会话打开与运行结束时请求并更新消耗/上下文/缓存统计', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')
    const sentTypes = socket().sent.map(line => JSON.parse(line).type)
    expect(sentTypes).toContain('session-stats')
    expect(sentTypes).toContain('context-usage')

    socket().onMessage?.(JSON.stringify({
      kind: 'session-stats',
      sessionId: 's1',
      sessionStats: {turns: 1, steps: 2, decodeMs: 1000, decodeTokens: 177},
      tokenUsage: {totals: {inputTokens: 10, outputTokens: 90, cacheReadTokens: 9900}},
      contextPressure: {projectedTokens: 19000, contextWindow: 100000},
    }))
    expect(store.snapshot.sessionStats).toEqual({
      turns: 1,
      steps: 2,
      tokPerSec: 177,
      cacheHitPercent: 99,
      contextPercent: 19,
      totalTokens: 100,
    })

    socket().sent.length = 0
    socket().onMessage?.(JSON.stringify({kind: 'session-status', sessionId: 's1', running: true}))
    socket().onMessage?.(JSON.stringify({kind: 'session-status', sessionId: 's1', running: false}))
    expect(socket().sent.map(line => JSON.parse(line).type)).toContain('session-stats')

    store.selectSession('s2')
    expect(store.snapshot.sessionStats).toBeNull()
  })

  it('permission 与 select-model 回执保留已有选项与模型目录', () => {
    const {store, socket} = createStore()
    store.connectStored()
    hello(socket())
    store.selectSession('s1')

    socket().onMessage?.(JSON.stringify({
      kind: 'permission-options',
      sessionId: 's1',
      sessionPermissions: {
        currentValue: 'workspace-write',
        options: [
          {value: 'read-only', name: '只读'},
          {value: 'workspace-write', name: '工作区写入'},
          {value: 'danger-full-access', name: '完全权限'},
        ],
      },
    }))
    socket().onMessage?.(JSON.stringify({kind: 'permission', sessionId: 's1', set: 'danger-full-access'}))
    expect(store.snapshot.permissions?.currentValue).toBe('danger-full-access')
    expect(store.snapshot.permissions?.options).toHaveLength(3)

    socket().onMessage?.(JSON.stringify({
      kind: 'models',
      sessionId: 's1',
      routable: true,
      current: {provider: 'ds', model: 'chat'},
      groups: [{id: 'ds', name: 'DeepSeek', models: [{id: 'chat', name: 'Chat'}, {id: 'reasoner', name: 'Reasoner'}]}],
    }))
    socket().onMessage?.(JSON.stringify({
      kind: 'select-model',
      sessionId: 's1',
      selected: {provider: 'ds', model: 'reasoner'},
    }))
    expect(store.snapshot.model).toEqual({provider: 'ds', model: 'reasoner', reasoningEffort: undefined})
    expect(store.snapshot.modelCatalog?.groups).toHaveLength(1)
  })

  it('连接及打开会话时拉取预设模式并支持未锁定会话切换', () => {
    const {store, socket} = createStore()
    store.connectStored()
    socket().onMessage?.(JSON.stringify({
      kind: 'hello', protocol: 3, authenticated: true, capabilities: ['session-agent-preset', 'commands'],
    }))

    const bootRequests = socket().sent.map(line => JSON.parse(line).type)
    expect(bootRequests).toContain('agent-presets')
    expect(bootRequests).toContain('defaults')

    socket().onMessage?.(JSON.stringify({
      kind: 'agent-presets',
      presets: [
        {id: 'standard', name: '标准模式', isDefault: true},
        {id: 'minimal', name: '极简模式'},
        {id: 'broken', name: '损坏模式', broken: '缺少依赖'},
      ],
      agentPresetDefault: 'standard',
    }))
    socket().onMessage?.(JSON.stringify({
      kind: 'sessions',
      items: [{sessionId: 's1', title: '新会话', updatedAt: 1, running: false, blank: true}],
    }))

    socket().sent.length = 0
    store.selectSession('s1')
    const queryMsg = socket().sent.map(line => JSON.parse(line)).find(item => item.type === 'session-agent-preset')
    expect(queryMsg?.sessionId).toBe('s1')

    socket().onMessage?.(JSON.stringify({
      kind: 'session-agent-preset',
      sessionId: 's1',
      requestId: queryMsg.requestId,
      agentPreset: 'standard',
      locked: false,
    }))
    expect(store.snapshot.sessionPreset).toMatchObject({
      sessionId: 's1', agentPreset: 'standard', locked: false, canSelect: true,
    })

    // 不可用预设不得切换
    expect(store.selectSessionAgentPreset('broken')).toBe(false)

    // 切换合法预设并验证刷新
    socket().sent.length = 0
    expect(store.selectSessionAgentPreset('minimal')).toBe(true)
    const selectMsg = socket().sent.map(line => JSON.parse(line)).find(item => item.type === 'select-agent-preset')
    expect(selectMsg?.agentPreset).toBe('minimal')
    socket().onMessage?.(JSON.stringify({
      kind: 'select-agent-preset',
      sessionId: 's1',
      requestId: selectMsg.requestId,
      agentPreset: 'minimal',
    }))
    expect(store.snapshot.sessionPreset.agentPreset).toBe('minimal')
    expect(store.snapshot.sessionPreset.saving).toBe(false)

    // 会话锁定通知生效后禁止再切换
    socket().onMessage?.(JSON.stringify({
      kind: 'session-agent-preset-updated',
      sessionId: 's1',
      locked: true,
      seq: 5,
    }))
    expect(store.snapshot.sessionPreset.locked).toBe(true)
    expect(store.snapshot.sessionPreset.canSelect).toBe(false)
    expect(store.selectSessionAgentPreset('standard')).toBe(false)
  })
})
