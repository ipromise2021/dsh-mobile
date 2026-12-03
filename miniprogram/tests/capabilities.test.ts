import { describe, expect, it } from 'vitest'
import { capabilitiesFor, hasCapability, resolveHostVersion } from '../src/domain/capabilities'

describe('能力门控', () => {
  it('按 hello.capabilities 开启入口', () => {
    const caps = capabilitiesFor(['queue-control', 'plugin-management-v1', 'agent-team-v1'])
    expect(caps.team).toBe(true)
    expect(caps.plugins).toBe(true)
    expect(caps.queue).toBe(true)
    expect(caps.schedule).toBe(false)
  })

  it('没有声明时全部关闭', () => {
    const caps = capabilitiesFor([])
    expect(Object.values(caps).every(value => value === false)).toBe(true)
  })

  it('未知能力不影响已知项', () => {
    const caps = capabilitiesFor(['future-thing-v9'])
    expect(caps.team).toBe(false)
    expect(hasCapability(['future-thing-v9'], 'future-thing-v9')).toBe(true)
  })

  it('Bot 需要专门的 bot-v1 声明', () => {
    expect(capabilitiesFor(['bot-v1']).bot).toBe(true)
    expect(capabilitiesFor(['bot-conversations']).bot).toBe(false)
  })

  it('子会话可以独立于 Agent 团队启用', () => {
    const capabilities = capabilitiesFor(['subagent-conversations-v1'])
    expect(capabilities.subagents).toBe(true)
    expect(capabilities.team).toBe(false)
  })

  it('宿主版本解析', () => {
    expect(resolveHostVersion({dshVersion: '0.2.2-rc.5'})).toBe('0.2.2-rc.5')
    expect(resolveHostVersion({})).toBeNull()
  })
})
