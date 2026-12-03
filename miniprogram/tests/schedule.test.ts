import { describe, expect, it } from 'vitest'
import {
  buildScheduleCreate, buildScheduleEdit, buildScheduleList, buildScheduleRun, buildScheduleView,
  canEditSchedule, describeRule, linkedSessionId, parseScheduleList, scheduleStatusLabel,
  schedulePatchFromDraft,
} from '../src/domain/schedule'

describe('定时任务请求', () => {
  it('列表带分页参数', () => {
    expect(buildScheduleList('r1', true, 50, 0))
      .toEqual({type: 'schedule-list', requestId: 'r1', active: true, limit: 50, offset: 0})
  })

  it('查看、运行、编辑字段精确', () => {
    expect(buildScheduleView('r1', 'id1')).toEqual({type: 'schedule-view', requestId: 'r1', id: 'id1'})
    expect(buildScheduleRun('r1', 'id1')).toEqual({type: 'schedule-run', requestId: 'r1', id: 'id1'})
    expect(buildScheduleEdit('r1', 'id1', 1700000000000, {title: '新标题'}))
      .toEqual({type: 'schedule-edit', requestId: 'r1', id: 'id1', action: 'update',
        expectedUpdatedAt: 1700000000000, patch: {title: '新标题'}})
  })

  it('删除动作不带 patch', () => {
    expect(buildScheduleEdit('r1', 'id1', null, null, true))
      .toEqual({type: 'schedule-edit', requestId: 'r1', id: 'id1', action: 'delete',
        expectedUpdatedAt: null})
  })

  it('创建使用网关的类型化 iCalendar 规则', () => {
    const rule = 'DTSTART;TZID=Asia/Shanghai:20261203T090000\nRRULE:FREQ=DAILY'
    expect(buildScheduleCreate('r1', {title: '日报', prompt: '汇总', rule}))
      .toMatchObject({timing: {kind: 'rrule', rrule: rule}})
  })

  it('编辑读取并更新宿主返回的 iCalendar 规则', () => {
    const oldRule = 'DTSTART;TZID=Asia/Shanghai:20261203T090000\nRRULE:FREQ=DAILY'
    const newRule = 'DTSTART;TZID=Asia/Shanghai:20261203T100000\nRRULE:FREQ=WEEKLY'
    const list = parseScheduleList({items: [{id: 'id1', kind: 'rrule', title: '报告', rrule: oldRule}]})
    const item = list.items[0]
    expect(item.rule).toBe(oldRule)
    expect(schedulePatchFromDraft(item, {title: '报告', rule: oldRule})).toBeNull()
    expect(schedulePatchFromDraft(item, {title: '报告', rule: newRule}))
      .toEqual({timing: {kind: 'rrule', rrule: newRule}})
  })
})

describe('定时任务展示', () => {
  it('只允许编辑活动或暂停的任务', () => {
    expect(canEditSchedule('active')).toBe(true)
    expect(canEditSchedule('paused')).toBe(true)
    expect(canEditSchedule('ended')).toBe(false)
  })

  it('状态文案', () => {
    expect(scheduleStatusLabel('active')).toBe('进行中')
    expect(scheduleStatusLabel('ended')).toBe('已结束')
    expect(scheduleStatusLabel('x')).toBe('x')
  })

  it('按 targetKind 推导关联会话', () => {
    expect(linkedSessionId('new', 's1', null)).toBeNull()
    expect(linkedSessionId('session', 's1', null)).toBe('s1')
    expect(linkedSessionId(undefined, null, 'legacy')).toBe('legacy')
  })

  it('重复规则可读化', () => {
    const text = describeRule('DTSTART;TZID=Asia/Shanghai:20261201T090000\nRRULE:FREQ=DAILY;COUNT=3')
    expect(text).toContain('每天')
    expect(text).toContain('09:00')
    expect(text).toContain('3 次')
  })

  it('解析列表保留 nextRun 与投递信息', () => {
    const list = parseScheduleList({items: [
      {id: 'id1', title: '日报', status: 'active', nextRunAt: 1700000000000,
        timing: {rule: 'FREQ=DAILY'}, target: {kind: 'session', sessionId: 's1'}},
    ], hasMore: true})
    expect(list.items[0]).toMatchObject({id: 'id1', title: '日报', status: 'active'})
    expect(list.items[0].target).toEqual({kind: 'session', sessionId: 's1'})
    expect(list.hasMore).toBe(true)
  })

  it('conflict 错误可识别用于保留草稿', () => {
    const list = parseScheduleList({items: [], error: 'schedule_conflict'})
    expect(list.conflict).toBe(true)
  })
})
