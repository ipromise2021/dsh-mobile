import { describe, expect, it } from 'vitest'
import { mergeCatalog, sessionTitle, type CatalogState } from '../src/domain/catalog'

const base: CatalogState = {
  workspaces: [
    {workspaceId: 'w1', path: '/a', title: '项目 A', sessionIds: ['s1', 's2']},
    {workspaceId: 'w2', path: '/b', title: '项目 B', sessionIds: ['s3']},
  ],
  sessions: [
    {sessionId: 's1', title: '排查网关', updatedAt: 300, running: false, blank: false},
    {sessionId: 's2', title: '无标题', updatedAt: 100, running: true, blank: true},
    {sessionId: 's3', title: '文档整理', updatedAt: 200, running: false, blank: false},
  ],
  archivedSessionIds: ['s3'],
  selectedWorkspaceId: 'w1',
}

describe('目录归并', () => {
  it('会话标题缺失时回退默认文案', () => {
    expect(sessionTitle({sessionId: 's', title: '  ', updatedAt: 0, running: false, blank: false})).toBe('新会话')
    expect(sessionTitle({sessionId: 's', title: '正常', updatedAt: 0, running: false, blank: false})).toBe('正常')
  })

  it('按工作区筛选并隐藏归档会话，按更新时间倒序', () => {
    const view = mergeCatalog(base, 'w1')
    expect(view.map(item => item.sessionId)).toEqual(['s1', 's2'])
  })

  it('切换到没有归档会话的工作区时不受其他工作区影响', () => {
    const view = mergeCatalog(base, 'w2')
    expect(view).toEqual([])
  })

  it('置顶顺序优先于更新时间', () => {
    const withPins = {...base, pinnedSessionIds: ['s2']}
    const view = mergeCatalog(withPins, 'w1')
    expect(view.map(item => item.sessionId)).toEqual(['s2', 's1'])
  })
})
