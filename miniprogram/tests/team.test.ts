import { describe, expect, it } from 'vitest'
import {
  applyTeamProjection, ownerDisplayName, parseSubagents, parseTeam,
  taskStatusLabel, teamTasks, unassignedTasks,
} from '../src/domain/team'

const teamFrame = {
  enabled: true,
  members: [
    {id: 'lead', name: 'Lead', role: 'lead'},
    {id: 'm2', name: '研究员', role: 'member'},
  ],
  tasks: [
    {id: 't1', subject: '调研', status: 'in_progress', ownerId: 'm2'},
    {id: 't2', subject: '写文档', status: 'pending', ownerName: '研究员'},
    {id: 't3', subject: '未分配', status: 'pending'},
  ],
}

describe('团队解析', () => {
  it('解析成员与共享任务', () => {
    const team = parseTeam(teamFrame)
    expect(team.members.map(m => m.name)).toEqual(['Lead', '研究员'])
    expect(team.tasks).toHaveLength(3)
    expect(team.enabled).toBe(true)
  })

  it('负责人优先按 ownerId 匹配成员', () => {
    const team = parseTeam(teamFrame)
    expect(ownerDisplayName(team.tasks[0], team.members)).toBe('研究员')
  })

  it('没有 ownerId 时回退 ownerName', () => {
    const team = parseTeam(teamFrame)
    expect(ownerDisplayName(team.tasks[1], team.members)).toBe('研究员')
  })

  it('未分配任务可单独筛出', () => {
    const team = parseTeam(teamFrame)
    expect(unassignedTasks(team).map(t => t.id)).toEqual(['t3'])
  })

  it('按负责人过滤共享任务', () => {
    const team = parseTeam(teamFrame)
    expect(teamTasks(team, 'm2').map(t => t.id)).toEqual(['t1', 't2'])
  })

  it('状态文案覆盖已知值并对未知值降级', () => {
    expect(taskStatusLabel('in_progress')).toBe('进行中')
    expect(taskStatusLabel('completed')).toBe('已完成')
    expect(taskStatusLabel('weird')).toBe('weird')
  })

  it('空值不抛错', () => {
    const team = parseTeam({})
    expect(team.members).toEqual([])
    expect(team.tasks).toEqual([])
    expect(team.enabled).toBe(false)
  })
})

describe('子会话目录', () => {
  it('解析父子关系与可继续性', () => {
    const items = parseSubagents({subagents: [
      {sessionId: 's1', name: 'A', mode: 'continuable', parentSessionId: 'lead'},
      {sessionId: 's2', name: 'B', mode: 'one-shot'},
    ]})
    expect(items[0]).toMatchObject({sessionId: 's1', mode: 'continuable', resumable: true})
    expect(items[1]).toMatchObject({sessionId: 's2', mode: 'one-shot', resumable: false})
  })
})

describe('投影水位', () => {
  it('旧 asOfSeq 不覆盖新投影', () => {
    const base = applyTeamProjection(
      {seq: null, team: parseTeam({})},
      {seq: 10, team: parseTeam(teamFrame)})
    const stale = applyTeamProjection(base, {seq: 9, team: parseTeam({enabled: false, tasks: []})})
    expect(stale.team.tasks).toHaveLength(3)
    const fresh = applyTeamProjection(base, {seq: 11, team: parseTeam({enabled: true, tasks: []})})
    expect(fresh.team.tasks).toHaveLength(0)
  })

  it('null 投影表示失效但不丢水位', () => {
    const base = applyTeamProjection(
      {seq: null, team: parseTeam({})},
      {seq: 10, team: parseTeam(teamFrame)})
    const invalidated = applyTeamProjection(base, {seq: 10, team: null})
    expect(invalidated.team.tasks).toEqual([])
    expect(invalidated.seq).toBe(10)
  })
})
