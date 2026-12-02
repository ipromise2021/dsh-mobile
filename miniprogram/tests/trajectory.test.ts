import { describe, expect, it } from 'vitest'
import { buildTrajectory, summarizeTrajectory } from '../src/domain/trajectory'
import type { ConversationItem } from '../src/domain/events'

const items: ConversationItem[] = [
  {id: 'a', kind: 'user', title: '你', text: '统计一下', seq: 10, turn: 1, epochSeconds: 100},
  {id: 'b', kind: 'assistant', title: 'DeepSeek', text: '好的', seq: 11, turn: 1, epochSeconds: 101},
  {id: 'c', kind: 'tool', title: 'bash', text: '{"command":"ls"}', seq: 12, turn: 1, epochSeconds: 102},
  {id: 'd', kind: 'tool', title: '工具失败', text: 'boom', seq: 13, turn: 1, epochSeconds: 103, isError: true},
  {id: 'e', kind: 'reasoning', title: '思考', text: '推理', seq: 14, turn: 1, epochSeconds: 104},
  {id: 'f', kind: 'user', title: '你', text: '再来一轮', seq: 20, turn: 2, epochSeconds: 200},
]

describe('轨迹构建', () => {
  it('按轮次分组，工具调用计入统计', () => {
    const groups = buildTrajectory(items)
    expect(groups.map(group => group.turn)).toEqual([1, 2])
    expect(groups[0].nodes.map(node => node.kind))
      .toEqual(['user', 'assistant', 'tool', 'tool', 'reasoning'])
  })

  it('工具失败被标记且仍可定位到原始条目', () => {
    const groups = buildTrajectory(items)
    const failed = groups[0].nodes.filter(node => node.kind === 'tool')[1]
    expect(failed.itemId).toBe('d')
    expect(failed.isError).toBe(true)
  })

  it('统计包含轮次、工具数与耗时', () => {
    const summary = summarizeTrajectory(items)
    expect(summary.turns).toBe(2)
    expect(summary.toolCalls).toBe(2)
    expect(summary.failedTools).toBe(1)
    expect(summary.durationSeconds).toBe(100)
  })

  it('空对话返回空分组而不是抛错', () => {
    expect(buildTrajectory([])).toEqual([])
    expect(summarizeTrajectory([])).toMatchObject({turns: 0, toolCalls: 0})
  })

  it('缺少 turn 的条目归入最近一轮', () => {
    const groups = buildTrajectory([
      {id: 'x', kind: 'user', title: '你', text: '开始', seq: 1, turn: 1, epochSeconds: 10},
      {id: 'y', kind: 'tool', title: 'bash', text: '', seq: 2, epochSeconds: 11},
    ])
    expect(groups).toHaveLength(1)
    expect(groups[0].nodes).toHaveLength(2)
  })
})
