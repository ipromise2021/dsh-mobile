import { describe, expect, it } from 'vitest'
import {
  buildGoalAction, buildGoalEdit, goalEditChanged,
} from '../src/domain/session-tasks'
import {
  buildScheduleCreate, buildScheduleEditPayload, schedulePatchFromDraft,
  validateScheduleDraft, defaultScheduleDraft,
} from '../src/domain/schedule'

describe('Goal 写操作', () => {
  const goal = {id: 'g1', revision: 7, objective: '旧目标', phase: 'active',
    maxGoalRounds: 10, roundsStarted: 2}

  it('编辑必须携带 CAS 引用', () => {
    expect(buildGoalEdit('s1', goal, {objective: '新目标'}))
      .toEqual({type: 'goal-edit', sessionId: 's1',
        ref: {id: 'g1', revision: 7}, objective: '新目标'})
  })

  it('空目标与非法轮次不作为字段发送', () => {
    const request = buildGoalEdit('s1', goal, {objective: '   ', maxGoalRounds: 0})
    expect(request).not.toHaveProperty('objective')
    expect(request).not.toHaveProperty('maxGoalRounds')
  })

  it('暂停/恢复/清除只允许固定动作', () => {
    expect(buildGoalAction('s1', goal, 'pause'))
      .toEqual({type: 'goal-pause', sessionId: 's1', ref: {id: 'g1', revision: 7}})
    expect(buildGoalAction('s1', goal, 'resume').type).toBe('goal-resume')
    expect(buildGoalAction('s1', goal, 'clear').type).toBe('goal-clear')
    // @ts-expect-error 故意传非法动作
    expect(() => buildGoalAction('s1', goal, 'destroy')).toThrow()
  })

  it('没有实际改动时不发请求', () => {
    expect(goalEditChanged(goal, {objective: '旧目标', maxGoalRounds: 10})).toBe(false)
    expect(goalEditChanged(goal, {objective: '新目标'})).toBe(true)
  })
})

describe('定时任务写操作', () => {
  it('创建校验标题与指令', () => {
    expect(validateScheduleDraft({title: '', prompt: 'x', rule: 'FREQ=DAILY'}))
      .toBe('请填写任务名称')
    expect(validateScheduleDraft({title: '日报', prompt: ' ', rule: 'FREQ=DAILY'}))
      .toBe('请填写要执行的内容')
    expect(validateScheduleDraft({title: '日报', prompt: '整理', rule: ''}))
      .toBe('请填写重复规则')
    expect(validateScheduleDraft({title: '日报', prompt: '整理', rule: 'FREQ=DAILY'})).toBeNull()
  })

  it('标题超长被拒绝', () => {
    expect(validateScheduleDraft({title: 'a'.repeat(121), prompt: 'x', rule: 'FREQ=DAILY'}))
      .toBe('任务名称不能超过 120 个字符')
  })

  it('创建请求把规则包成 timing', () => {
    const request = buildScheduleCreate('r1', defaultScheduleDraft({
      title: '日报', prompt: '整理今天的改动', rule: 'DTSTART:20261202T090000\nRRULE:FREQ=DAILY',
    }))
    expect(request.type).toBe('schedule-create')
    expect(request).toMatchObject({type: 'schedule-create', requestId: 'r1', title: '日报',
      prompt: '整理今天的改动'})
    expect(request.timing).toEqual({kind: 'rrule', rrule: 'DTSTART:20261202T090000\nRRULE:FREQ=DAILY'})
  })

  it('编辑用原 updatedAt 做 CAS，不覆盖为当前时间', () => {
    const item = {id: 'id1', title: '旧', status: 'active', nextRunAt: null,
      rule: 'FREQ=DAILY', target: {kind: 'session', sessionId: 's1'},
      updatedAt: null, updatedAtRaw: '2026-12-01T00:00:00.000Z'}
    const payload = buildScheduleEditPayload(item, 'r1', {title: '新标题'})
    expect(payload).toMatchObject({id: 'id1', action: 'update',
      expectedUpdatedAt: '2026-12-01T00:00:00.000Z'})
    expect(payload.patch).toEqual({title: '新标题'})
  })

  it('无改动的编辑返回 null，不发空 patch', () => {
    const item = {id: 'id1', title: '旧', status: 'active', nextRunAt: null,
      rule: 'FREQ=DAILY', target: {kind: 'session', sessionId: 's1'}, updatedAt: null, updatedAtRaw: 'x'}
    expect(schedulePatchFromDraft(item, {title: '旧', prompt: '', rule: 'FREQ=DAILY'})).toBeNull()
  })
})

describe('编辑表单的可见性问题', () => {
  const item = {id: 'id1', title: '旧', status: 'active', nextRunAt: null,
    rule: 'FREQ=DAILY', target: {kind: 'session', sessionId: 's1'},
    updatedAt: null, updatedAtRaw: 'x'}

  it('编辑时未改动 prompt 不产生空 patch，也不误删原指令', () => {
    // 只改标题：prompt 留空表示"不修改"，不应写空字符串覆盖
    const patch = schedulePatchFromDraft(item, {title: '新标题', prompt: '', rule: 'FREQ=DAILY'})
    expect(patch).toEqual({title: '新标题'})
    expect(patch).not.toHaveProperty('prompt')
  })

  it('用户明确填写了新指令才提交 prompt', () => {
    const patch = schedulePatchFromDraft(item, {title: '旧', prompt: '新的执行内容', rule: 'FREQ=DAILY'})
    expect(patch).toEqual({prompt: '新的执行内容'})
  })
})
