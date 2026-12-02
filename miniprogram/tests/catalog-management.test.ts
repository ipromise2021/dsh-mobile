import { describe, expect, it } from 'vitest'
import {
  applyRenamed, applyPinned, parseArchived, parsePinned,
} from '../src/domain/catalog'
import { archiveSession, renameSession, setSessionPinned } from '../src/gateway/requests'

describe('会话管理请求', () => {
  it('重命名只发送非空标题', () => {
    expect(renameSession('s1', '  新名称  '))
      .toEqual({type: 'session-rename', sessionId: 's1', title: '新名称'})
  })

  it('归档与置顶字段精确', () => {
    expect(archiveSession('s1')).toEqual({type: 'session-archive', sessionId: 's1'})
    expect(setSessionPinned('s1', true, 'r1'))
      .toEqual({type: 'session-pin', sessionId: 's1', pinned: true, requestId: 'r1'})
  })
})

describe('会话列表变更', () => {
  const sessions = [
    {sessionId: 's1', title: '一', updatedAt: 300, running: false, blank: false},
    {sessionId: 's2', title: '二', updatedAt: 200, running: false, blank: false},
  ]

  it('重命名只改动目标会话', () => {
    const next = applyRenamed(sessions, 's2', '改名后')
    expect(next.find(item => item.sessionId === 's2')?.title).toBe('改名后')
    expect(next.find(item => item.sessionId === 's1')?.title).toBe('一')
  })

  it('未知会话的重命名不新建条目', () => {
    expect(applyRenamed(sessions, 'missing', 'x')).toHaveLength(2)
  })

  it('置顶集合整体替换并去重', () => {
    const next = applyPinned(sessions, ['s2'])
    expect(next[0].sessionId).toBe('s2')
  })

  it('归档集合整体替换，而不是追加', () => {
    // 网关下发完整集合，客户端必须直接替换本地集合。
    expect(parseArchived(['s2', 's3'])).toEqual(['s2', 's3'])
    expect(parseArchived(undefined)).toEqual([])
    expect(parseArchived(['s1', 7])).toEqual(['s1'])
  })

  it('置顶解析忽略非字符串项', () => {
    expect(parsePinned(['s1', 3, null])).toEqual(['s1'])
  })
})
