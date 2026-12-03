import {describe, expect, it} from 'vitest'
import {formatCompactTokens, mergeSessionStats} from '../src/domain/stats'

describe('session stats formatting and parsing', () => {
  it('parses session-stats throughput, cache hit rate, context pressure and total tokens', () => {
    const result = mergeSessionStats(null, {
      kind: 'session-stats',
      sessionStats: {turns: 3, steps: 8, decodeMs: 2000, decodeTokens: 354},
      tokenUsage: {
        totals: {inputTokens: 100, outputTokens: 200, cacheReadTokens: 9700, cacheWriteTokens: 0},
      },
      contextPressure: {pressureTokens: 19000, projectedTokens: 24320, contextWindow: 128000},
    })
    expect(result).toEqual({
      turns: 3,
      steps: 8,
      tokPerSec: 177,
      cacheHitPercent: 97,
      contextPercent: 19,
      totalTokens: 300,
    })
  })

  it('merges context-usage incrementally without wiping existing throughput', () => {
    const first = mergeSessionStats(null, {
      kind: 'session-stats',
      sessionStats: {decodeMs: 1000, decodeTokens: 120},
    })
    const second = mergeSessionStats(first, {
      kind: 'context-usage',
      contextPressure: {pressureTokens: 50000, contextWindow: 100000},
      tokenUsage: {uncachedInputTokens: 400, outputTokens: 100, cacheReadTokens: 1500},
    })
    expect(second).toEqual({
      turns: null,
      steps: null,
      tokPerSec: 120,
      cacheHitPercent: 75,
      contextPercent: 50,
      totalTokens: 500,
    })
  })

  it('formats compact token counts', () => {
    expect(formatCompactTokens(850)).toBe('850')
    expect(formatCompactTokens(12450)).toBe('12.4K')
    expect(formatCompactTokens(2000000)).toBe('2M')
    expect(formatCompactTokens(1500000)).toBe('1.5M')
  })
})
