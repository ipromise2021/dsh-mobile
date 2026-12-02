import { describe, expect, it } from 'vitest'
import { parseMarkdown, inlineSegments } from '../src/domain/markdown'

describe('安全 Markdown 解析', () => {
  it('识别标题、段落和有序列表', () => {
    const blocks = parseMarkdown('# 验证\n\n正文一段\n\n1. 第一\n2. 第二')
    expect(blocks.map(block => block.type)).toEqual(['heading', 'paragraph', 'list'])
    expect(blocks[0]).toMatchObject({type: 'heading', level: 1, text: '验证'})
    expect(blocks[2]).toMatchObject({type: 'list', ordered: true})
    expect(blocks[2].type === 'list' && blocks[2].items).toEqual(['第一', '第二'])
  })

  it('识别围栏代码并保留语言', () => {
    const blocks = parseMarkdown('```bash\ndsh --profile web\ntail -f /tmp/log\n```')
    expect(blocks).toEqual([
      {type: 'code', language: 'bash', code: 'dsh --profile web\ntail -f /tmp/log'},
    ])
  })

  it('未闭合围栏按代码块降级且不丢失内容', () => {
    const blocks = parseMarkdown('```js\nconst a = 1')
    expect(blocks[0]).toEqual({type: 'code', language: 'js', code: 'const a = 1'})
  })

  it('引用块合并相邻行', () => {
    const blocks = parseMarkdown('> 第一行\n> 第二行')
    expect(blocks[0]).toEqual({type: 'quote', text: '第一行\n第二行'})
  })

  it('HTML 与脚本原样作为文本，不生成可执行节点', () => {
    const blocks = parseMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>')
    expect(blocks.every(block => block.type === 'paragraph')).toBe(true)
    expect(blocks[0].type === 'paragraph' && blocks[0].text).toContain('<script>')
  })

  it('行内只解析粗体、斜体与行内代码', () => {
    expect(inlineSegments('这是 **粗体** 与 `代码` 和 [链接](javascript:alert(1))')).toEqual([
      {type: 'text', text: '这是 '},
      {type: 'strong', text: '粗体'},
      {type: 'text', text: ' 与 '},
      {type: 'code', text: '代码'},
      {type: 'text', text: ' 和 [链接](javascript:alert(1))'},
    ])
  })

  it('长无空格内容不抛出', () => {
    const long = 'a'.repeat(2000)
    expect(parseMarkdown(long)[0]).toMatchObject({type: 'paragraph', text: long})
  })
})
