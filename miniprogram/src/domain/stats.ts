import {objectValue} from '../gateway/types'

export interface SessionStatsState {
  turns: number | null
  steps: number | null
  tokPerSec: number | null
  cacheHitPercent: number | null
  contextPercent: number | null
  totalTokens: number | null
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function mergeSessionStats(
  current: SessionStatsState | null,
  frame: Record<string, unknown>,
): SessionStatsState | null {
  const stats = objectValue(frame.sessionStats)
  const tokenUsage = objectValue(frame.tokenUsage)
  const totals = objectValue(tokenUsage?.totals) ?? tokenUsage
  const pressure = objectValue(frame.contextPressure)

  const turns = numberValue(stats?.turns) ?? current?.turns ?? null
  const steps = numberValue(stats?.steps) ?? current?.steps ?? null

  const decodeMs = numberValue(stats?.decodeMs)
  const decodeTokens = numberValue(stats?.decodeTokens)
  const tokPerSec = decodeMs !== null && decodeMs > 0 && decodeTokens !== null && decodeTokens > 0
    ? Math.round((decodeTokens / (decodeMs / 1000)) * 10) / 10
    : (current?.tokPerSec ?? null)

  const input = numberValue(totals?.inputTokens) ?? numberValue(totals?.uncachedInputTokens)
  const output = numberValue(totals?.outputTokens)
  const cacheRead = numberValue(totals?.cacheReadTokens)
  const cacheWrite = numberValue(totals?.cacheWriteTokens)

  let cacheHitPercent = current?.cacheHitPercent ?? null
  if (cacheRead !== null) {
    const sum = [input, output, cacheRead, cacheWrite]
      .filter((v): v is number => v !== null)
      .reduce((acc, v) => acc + v, 0)
    if (sum > 0) {
      cacheHitPercent = Math.min(100, Math.max(0, Math.round((cacheRead / sum) * 100)))
    }
  }

  let totalTokens = current?.totalTokens ?? null
  if (input !== null || output !== null) {
    totalTokens = (input ?? 0) + (output ?? 0)
  }

  const used = numberValue(pressure?.projectedTokens) ?? numberValue(pressure?.pressureTokens)
  const windowSize = numberValue(pressure?.contextWindow)
  const contextPercent = used !== null && windowSize !== null && windowSize > 0
    ? Math.min(100, Math.max(0, Math.round((used / windowSize) * 100)))
    : (current?.contextPercent ?? null)

  if (tokPerSec === null && cacheHitPercent === null && contextPercent === null && totalTokens === null) {
    return current
  }

  return {turns, steps, tokPerSec, cacheHitPercent, contextPercent, totalTokens}
}

export function formatCompactTokens(value: number): string {
  if (value >= 1_000_000) {
    const m = value / 1_000_000
    return Number.isInteger(m) ? `${m}M` : `${m.toFixed(1)}M`
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`
  }
  return `${value}`
}
