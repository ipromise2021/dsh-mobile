import { arrayValue, objectValue, stringValue } from '../gateway/types'

export function buildChangesSummaryRequest(sessionId: string, seq: number, requestId: string) {
  return {type: 'workspace-changes-summary', sessionId, seq, requestId}
}

export function buildChangesDiffRequest(
  sessionId: string, seq: number, index: number, requestId: string,
) {
  return {type: 'workspace-changes-diff', sessionId, seq, index, requestId}
}

export interface ChangedFile {
  path: string
  display: string
  added: number
  deleted: number
  binary: boolean
  oversized: boolean
  /** diff 请求必须用原始数组下标，不能用排序后的位置。 */
  originalIndex: number
}

export interface ChangesSummary {
  turn: number | null
  total: number
  added: number
  deleted: number
  files: ChangedFile[]
}

export function parseChangesSummary(frame: unknown): ChangesSummary {
  const value = objectValue(frame) ?? {}
  const files = arrayValue(value.files).flatMap((file, index) => {
    const item = objectValue(file)
    const path = stringValue(item?.path)
    if (!item || !path) return []
    return [{
      path,
      display: stringValue(item.display) ?? path,
      added: typeof item.added === 'number' ? item.added : 0,
      deleted: typeof item.deleted === 'number' ? item.deleted : 0,
      binary: item.binary === true,
      oversized: item.oversized === true,
      originalIndex: index,
    }]
  })
  return {
    turn: typeof value.turn === 'number' ? value.turn : null,
    total: typeof value.total === 'number' ? value.total : files.length,
    added: typeof value.added === 'number' ? value.added : 0,
    deleted: typeof value.deleted === 'number' ? value.deleted : 0,
    files,
  }
}

export interface DiffHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

export interface TextDiff {
  kind: 'text'
  path: string
  display: string
  before: boolean
  after: boolean
  coarse: boolean
  hunks: DiffHunk[]
}

export interface UnavailableDiff {
  kind: 'binary' | 'oversized'
  path: string
  display: string
}

export type ParsedDiff = TextDiff | UnavailableDiff

export function parseChangesDiff(frame: unknown): ParsedDiff {
  const value = objectValue(frame) ?? {}
  const path = stringValue(value.path) ?? ''
  const display = stringValue(value.display) ?? path
  const kind = stringValue(value.kind)
  if (kind === 'binary' || kind === 'oversized') {
    return {kind, path, display}
  }
  const hunks = arrayValue(value.hunks).flatMap(hunk => {
    const item = objectValue(hunk)
    if (!item) return []
    return [{
      oldStart: typeof item.oldStart === 'number' ? item.oldStart : 1,
      oldLines: typeof item.oldLines === 'number' ? item.oldLines : 0,
      newStart: typeof item.newStart === 'number' ? item.newStart : 1,
      newLines: typeof item.newLines === 'number' ? item.newLines : 0,
      lines: arrayValue(item.lines).filter((line): line is string => typeof line === 'string'),
    }]
  })
  return {
    kind: 'text', path, display,
    before: value.before === true,
    after: value.after === true,
    coarse: value.coarse === true,
    hunks,
  }
}

export interface DiffRow {
  kind: 'add' | 'del' | 'context' | 'annotation'
  oldLine: number | null
  newLine: number | null
  text: string
  key: string
}

/** 按 hunk 计算行号：空格同时推进，`-` 只推进旧行，`+` 只推进新行。 */
export function formatHunk(hunk: DiffHunk, hunkIndex: number): DiffRow[] {
  let oldLine = hunk.oldStart
  let newLine = hunk.newStart
  return hunk.lines.map((line, lineIndex) => {
    const prefix = line[0] ?? ' '
    const text = line.slice(1)
    const key = `${hunkIndex}-${lineIndex}`
    if (prefix === '-') {
      const row: DiffRow = {kind: 'del', oldLine, newLine: null, text, key}
      oldLine += 1
      return row
    }
    if (prefix === '+') {
      const row: DiffRow = {kind: 'add', oldLine: null, newLine, text, key}
      newLine += 1
      return row
    }
    if (prefix === ' ') {
      const row: DiffRow = {kind: 'context', oldLine, newLine, text, key}
      oldLine += 1
      newLine += 1
      return row
    }
    // 其它前缀（如 "\ No newline at end of file"）是注释：保留原文本、不推进行号。
    return {kind: 'annotation', oldLine: null, newLine: null, text: line, key}
  })
}

export function summarizeDiffStats(diff: TextDiff): {added: number; deleted: number} {
  let added = 0
  let deleted = 0
  diff.hunks.forEach(hunk => {
    hunk.lines.forEach(line => {
      if (line.startsWith('+')) added += 1
      else if (line.startsWith('-')) deleted += 1
    })
  })
  return {added, deleted}
}
