import { describe, expect, it } from 'vitest'
import { activeSlashToken, filterCommands, commandToDraft } from '../src/domain/slash-menu'
import { parseCommands } from '../src/domain/session-config'

const groups = parseCommands({groups: [
  {id: 'commands', title: '命令', items: [
    {id: 'command:compact', name: 'compact', description: '压缩历史', source: 'host',
      ui: {kind: 'immediate', submitRequest: 'command-execute', submitText: '/compact'}},
    {id: 'command:model', name: 'model', description: '切换模型', source: 'host',
      ui: {kind: 'select', insertText: '/model', optionsRequest: 'command-options', selectionRequest: 'command-select'}},
  ]},
  {id: 'skills', title: '技能', items: [
    {id: 'skill:android-cli', name: 'android-cli', description: 'Android 工具', source: 'skill',
      ui: {kind: 'input', insertText: '/android-cli ', images: true}},
  ]},
]})

describe('斜杠命令菜单', () => {
  it('识别行首斜杠 token', () => {
    expect(activeSlashToken('/com')).toBe('com')
    expect(activeSlashToken('/')).toBe('')
    expect(activeSlashToken('你好 /com')).toBeNull()
    expect(activeSlashToken('第一行\n/com')).toBe('com')
  })

  it('参数出现后不再提示菜单', () => {
    expect(activeSlashToken('/compact 现在')).toBeNull()
  })

  it('按名称过滤，空 token 显示全部', () => {
    expect(filterCommands(groups, '').flatMap(g => g.items)).toHaveLength(3)
    const filtered = filterCommands(groups, 'mod')
    expect(filtered.flatMap(g => g.items).map(item => item.name)).toEqual(['model'])
  })

  it('技能插入后补空格，命令保留原文', () => {
    const [commands, skills] = groups
    expect(commandToDraft(skills.items[0])).toBe('/android-cli ')
    expect(commandToDraft(commands.items[0])).toBe('/compact')
    expect(commandToDraft(commands.items[1])).toBe('/model')
  })

  it('无匹配返回空分组', () => {
    expect(filterCommands(groups, 'zzz')).toEqual([])
  })
})
