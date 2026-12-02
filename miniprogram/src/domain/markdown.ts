export type MarkdownBlock =
  | {type: 'heading'; level: number; text: string}
  | {type: 'paragraph'; text: string}
  | {type: 'list'; ordered: boolean; items: string[]}
  | {type: 'quote'; text: string}
  | {type: 'code'; language: string; code: string}

export type InlineSegment =
  | {type: 'text'; text: string}
  | {type: 'strong'; text: string}
  | {type: 'em'; text: string}
  | {type: 'code'; text: string}

const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([A-Za-z0-9_+-]*)\s*$/
const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/
const ORDERED = /^ {0,3}\d+[.)]\s+(.*)$/
const UNORDERED = /^ {0,3}[-*+]\s+(.*)$/

/**
 * 只产出结构化数据，不生成 HTML，也绝不解析链接或脚本。
 * 消息内容一律视为不可信文本。
 */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: MarkdownBlock[] = []
  let index = 0

  while (index < lines.length) {
    const line = lines[index]

    const fence = FENCE.exec(line)
    if (fence) {
      const marker = fence[1]
      const language = fence[2] || ''
      const buffer: string[] = []
      index += 1
      while (index < lines.length) {
        const closing = FENCE.exec(lines[index])
        if (closing && closing[1][0] === marker[0] && closing[1].length >= marker.length) {
          index += 1
          break
        }
        buffer.push(lines[index])
        index += 1
      }
      blocks.push({type: 'code', language, code: buffer.join('\n')})
      continue
    }

    if (line.trim() === '') { index += 1; continue }

    const heading = HEADING.exec(line)
    if (heading) {
      blocks.push({type: 'heading', level: heading[1].length, text: heading[2].trim()})
      index += 1
      continue
    }

    if (/^ {0,3}>/.test(line)) {
      const buffer: string[] = []
      while (index < lines.length && /^ {0,3}>/.test(lines[index])) {
        buffer.push(lines[index].replace(/^ {0,3}>\s?/, ''))
        index += 1
      }
      blocks.push({type: 'quote', text: buffer.join('\n')})
      continue
    }

    const ordered = ORDERED.test(line)
    if (ordered || UNORDERED.test(line)) {
      const items: string[] = []
      const pattern = ordered ? ORDERED : UNORDERED
      while (index < lines.length) {
        const match = pattern.exec(lines[index])
        if (!match) break
        items.push(match[1].trim())
        index += 1
      }
      blocks.push({type: 'list', ordered, items})
      continue
    }

    const buffer: string[] = []
    while (index < lines.length && lines[index].trim() !== '' && !FENCE.test(lines[index])
      && !HEADING.test(lines[index]) && !/^ {0,3}>/.test(lines[index])
      && !ORDERED.test(lines[index]) && !UNORDERED.test(lines[index])) {
      buffer.push(lines[index])
      index += 1
    }
    if (buffer.length > 0) blocks.push({type: 'paragraph', text: buffer.join('\n')})
  }

  return blocks
}

/** 行内只支持粗体、斜体与行内代码；其他标记原样保留为文本。 */
export function inlineSegments(text: string): InlineSegment[] {
  const segments: InlineSegment[] = []
  let buffer = ''
  let index = 0

  const flush = () => {
    if (buffer) { segments.push({type: 'text', text: buffer}); buffer = '' }
  }

  while (index < text.length) {
    const character = text[index]
    if (character === '`') {
      const end = text.indexOf('`', index + 1)
      if (end > index + 1) {
        flush()
        segments.push({type: 'code', text: text.slice(index + 1, end)})
        index = end + 1
        continue
      }
    }
    if (character === '*' && text[index + 1] === '*') {
      const end = text.indexOf('**', index + 2)
      if (end > index + 2) {
        flush()
        segments.push({type: 'strong', text: text.slice(index + 2, end)})
        index = end + 2
        continue
      }
    }
    if (character === '*' && text[index + 1] !== '*') {
      const end = text.indexOf('*', index + 1)
      if (end > index + 1) {
        flush()
        segments.push({type: 'em', text: text.slice(index + 1, end)})
        index = end + 1
        continue
      }
    }
    buffer += character
    index += 1
  }
  flush()
  return segments
}
