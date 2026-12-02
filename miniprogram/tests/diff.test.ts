import { describe, expect, it } from 'vitest'
import {
  buildChangesDiffRequest, buildChangesSummaryRequest, formatHunk,
  parseChangesDiff, parseChangesSummary, summarizeDiffStats,
} from '../src/domain/diff'

describe('改动审阅请求', () => {
  it('摘要与 diff 使用不同帧类型', () => {
    expect(buildChangesSummaryRequest('s1', 160, 'r1'))
      .toEqual({type: 'workspace-changes-summary', sessionId: 's1', seq: 160, requestId: 'r1'})
    expect(buildChangesDiffRequest('s1', 160, 2, 'r2'))
      .toEqual({type: 'workspace-changes-diff', sessionId: 's1', seq: 160, index: 2, requestId: 'r2'})
  })
})

describe('改动摘要', () => {
  it('保留原始下标用于 diff 查询，不随展示排序变化', () => {
    const summary = parseChangesSummary({
      turn: 3, total: 3, added: 10, deleted: 2,
      files: [
        {path: 'b.ts', display: 'b.ts', added: 5, deleted: 1},
        {path: 'a.ts', display: 'a.ts', added: 5, deleted: 1},
      ],
    })
    expect(summary.files.map(file => file.path)).toEqual(['b.ts', 'a.ts'])
    expect(summary.files[0].originalIndex).toBe(0)
    expect(summary.files[1].originalIndex).toBe(1)
  })

  it('标记二进制与超限文件', () => {
    const summary = parseChangesSummary({total: 1, files: [
      {path: 'logo.png', display: 'logo.png', added: 0, deleted: 0, binary: true},
      {path: 'huge.log', display: 'huge.log', added: 0, deleted: 0, oversized: true},
    ]})
    expect(summary.files[0].binary).toBe(true)
    expect(summary.files[1].oversized).toBe(true)
  })

  it('空摘要不抛错', () => {
    const summary = parseChangesSummary({})
    expect(summary.files).toEqual([])
    expect(summary.total).toBe(0)
  })
})

describe('diff', () => {
  it('解析文本 hunk 并按前缀计算行号', () => {
    const diff = parseChangesDiff({
      kind: 'text', path: 'a.ts', display: 'a.ts', before: true, after: true, coarse: false,
      hunks: [{oldStart: 4, oldLines: 1, newStart: 4, newLines: 2,
        lines: ['-旧行', '+新行一', '+新行二']}],
    })
    expect(diff.kind).toBe('text')
    if (diff.kind !== 'text') return
    const rows = formatHunk(diff.hunks[0], 0)
    expect(rows[0]).toMatchObject({kind: 'del', oldLine: 4, newLine: null, text: '旧行'})
    expect(rows[1]).toMatchObject({kind: 'add', oldLine: null, newLine: 4, text: '新行一'})
    expect(rows[2]).toMatchObject({kind: 'add', oldLine: null, newLine: 5, text: '新行二'})
  })

  it('上下文行同时推进新旧行号', () => {
    const diff = parseChangesDiff({kind: 'text', path: 'a', hunks: [
      {oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' 上下文', ' 还有']},
    ]})
    if (diff.kind !== 'text') throw new Error('expected text')
    const rows = formatHunk(diff.hunks[0], 0)
    expect(rows[0]).toMatchObject({kind: 'context', oldLine: 1, newLine: 1})
    expect(rows[1]).toMatchObject({kind: 'context', oldLine: 2, newLine: 2})
  })

  it('保留正文空白，只去掉首个前缀', () => {
    const diff = parseChangesDiff({kind: 'text', path: 'a', hunks: [
      {oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['+  缩进保留  ']},
    ]})
    if (diff.kind !== 'text') throw new Error('expected text')
    expect(formatHunk(diff.hunks[0], 0)[0].text).toBe('  缩进保留  ')
  })

  it('二进制与超限返回状态而非空 hunks', () => {
    expect(parseChangesDiff({kind: 'binary', path: 'x'})).toMatchObject({kind: 'binary'})
    expect(parseChangesDiff({kind: 'oversized', path: 'y'})).toMatchObject({kind: 'oversized'})
  })

  it('统计新增删除行', () => {
    const diff = parseChangesDiff({kind: 'text', path: 'a', hunks: [
      {oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+b', '+c']},
    ]})
    if (diff.kind !== 'text') throw new Error('expected text')
    expect(summarizeDiffStats(diff)).toEqual({added: 2, deleted: 1})
  })
})

describe('注释行语义', () => {
  it('未知前缀视为注释，不推进行号且保留首字符', () => {
    const diff = parseChangesDiff({kind: 'text', path: 'a', hunks: [
      {oldStart: 1, oldLines: 1, newStart: 1, newLines: 1,
        lines: ['-旧', '\\ No newline at end of file', '+新']},
    ]})
    if (diff.kind !== 'text') throw new Error('expected text')
    const rows = formatHunk(diff.hunks[0], 0)
    expect(rows[0]).toMatchObject({kind: 'del', oldLine: 1})
    expect(rows[1]).toMatchObject({kind: 'annotation', oldLine: null, newLine: null,
      text: '\\ No newline at end of file'})
    // 注释行不推进行号：新增行仍是第 1 行
    expect(rows[2]).toMatchObject({kind: 'add', newLine: 1})
  })
})
