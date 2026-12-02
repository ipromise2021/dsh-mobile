import { describe, expect, it } from 'vitest'
import { applyGoal, applyTodos, goalPhaseLabel, parseGoal, parseTodos, taskProgress } from '../src/domain/session-tasks'

describe('会话任务投影', () => {
  it('解析 todo_write 列表并统计进度', () => {
    const todos = parseTodos({todos: [
      {content: '读代码', status: 'completed'},
      {content: '改实现', status: 'in_progress'},
      {content: '跑测试', status: 'pending'},
    ]})
    expect(todos).toHaveLength(3)
    expect(taskProgress(todos)).toEqual({done: 1, total: 3, percent: 33})
  })

  it('空任务进度为 0 而不是 NaN', () => {
    expect(taskProgress([])).toEqual({done: 0, total: 0, percent: 0})
  })

  it('旧 asOfSeq 不覆盖新任务', () => {
    const base = applyTodos({seq: 20, todos: parseTodos({todos: [{content: 'a', status: 'pending'}]})},
      {seq: 10, todos: [{content: 'old', status: 'pending'}]})
    expect(base.todos[0].content).toBe('a')
  })

  it('缺失 todos 字段表示投影不可用，不能被当作空列表覆盖', () => {
    const base = applyTodos({seq: 20, todos: parseTodos({todos: [{content: 'a', status: 'pending'}]})},
      {seq: 25, todos: undefined})
    expect(base.todos[0].content).toBe('a')
  })
})

describe('Goal', () => {
  it('解析 Goal 定义与轮次', () => {
    const goal = parseGoal({goal: {
      id: 'g1', revision: 3, objective: '完成小程序', phase: 'active', maxGoalRounds: 20,
    }, roundsStarted: 2})
    expect(goal).toMatchObject({
      id: 'g1', revision: 3, objective: '完成小程序', phase: 'active', maxGoalRounds: 20, roundsStarted: 2,
    })
  })

  it('阶段文案', () => {
    expect(goalPhaseLabel('active')).toBe('进行中')
    expect(goalPhaseLabel('completed')).toBe('已完成')
    expect(goalPhaseLabel('unknown-x')).toBe('unknown-x')
  })

  it('CAS 引用用于编辑，revision 变化才允许覆盖', () => {
    const applied = applyGoal({seq: 5, goal: parseGoal({goal: {id: 'g1', revision: 1, objective: 'A', phase: 'active'}})},
      {seq: 6, goal: {id: 'g1', revision: 2, objective: 'B', phase: 'active',
        maxGoalRounds: null, roundsStarted: 0}})
    expect(applied.goal?.objective).toBe('B')
  })

  it('清除 Goal 后为 null 且水位保留', () => {
    const cleared = applyGoal(
      {seq: 5, goal: parseGoal({goal: {id: 'g1', revision: 1, objective: 'A', phase: 'active'}})},
      {seq: 7, goal: null})
    expect(cleared.goal).toBeNull()
    expect(cleared.seq).toBe(7)
  })
})
