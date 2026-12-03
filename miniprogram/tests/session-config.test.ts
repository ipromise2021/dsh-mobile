import { describe, expect, it } from 'vitest'
import {
  commandOptionsRequest, commandsRequest, parseCommandOptions, parseCommands,
  parseModels, parsePermissionOptions, parsePresets, permissionRequest,
  selectCommandOption, selectModel,
} from '../src/domain/session-config'

describe('会话配置请求', () => {
  it('模型选择携带思考等级', () => {
    expect(selectModel('s1', 'deepseek', 'v4', 'high'))
      .toEqual({type: 'select-model', sessionId: 's1', provider: 'deepseek', model: 'v4', reasoningEffort: 'high'})
    expect(selectModel('s1', 'deepseek', 'v4', null))
      .toEqual({type: 'select-model', sessionId: 's1', provider: 'deepseek', model: 'v4'})
  })

  it('权限、命令与选项字段精确', () => {
    expect(permissionRequest('s1', 'workspace-write'))
      .toEqual({type: 'permission', sessionId: 's1', name: 'workspace-write'})
    expect(commandsRequest('s1', 'zh-CN'))
      .toEqual({type: 'commands', sessionId: 's1', locale: 'zh-CN'})
    expect(commandOptionsRequest('s1', 'model'))
      .toEqual({type: 'command-options', sessionId: 's1', command: 'model'})
    expect(selectCommandOption('s1', 'model', 'opt-1'))
      .toEqual({type: 'command-select', sessionId: 's1', command: 'model', optionId: 'opt-1'})
  })
})

describe('会话配置解析', () => {
  it('解析模型分组与思考等级', () => {
    const catalog = parseModels({
      current: {provider: 'deepseek', model: 'v4', reasoningEffort: 'high'},
      routable: true,
      groups: [{
        id: 'g1', name: 'DeepSeek',
        models: [{id: 'v4', name: 'V4', reasoning: {efforts: [{id: 'high', name: 'High'}], defaultEffort: 'high'}}],
      }],
    })
    expect(catalog.current).toEqual({provider: 'deepseek', model: 'v4', reasoningEffort: 'high'})
    expect(catalog.groups[0].models[0].reasoning?.efforts[0]).toEqual({id: 'high', name: 'High'})
  })

  it('不可路由时标记', () => {
    expect(parseModels({routable: false, groups: []}).routable).toBe(false)
  })

  it('解析权限选项与当前值', () => {
    const permissions = parsePermissionOptions({
      options: [
        {value: 'read-only', name: '只读'},
        {value: 'workspace-write', name: '工作区写入', description: '允许修改文件'},
      ],
      currentValue: 'workspace-write',
    })
    expect(permissions.options).toHaveLength(2)
    expect(permissions.currentValue).toBe('workspace-write')
  })

  it('解析 Agent 预设并标记默认', () => {
    const presets = parsePresets({presets: [
      {id: 'standard', name: '标准', isDefault: true},
      {id: 'broken', name: '损坏', broken: true, brokenReason: '缺少依赖'},
    ], agentPresetDefault: 'standard'})
    expect(presets.defaultId).toBe('standard')
    expect(presets.items[1]).toMatchObject({id: 'broken', broken: true})
  })

  it('解析命令目录并区分命令与技能', () => {
    const groups = parseCommands({groups: [
      {id: 'commands', title: '命令', items: [
        {id: 'command:compact', name: 'compact', description: '压缩历史', source: 'host',
          ui: {kind: 'immediate', submitRequest: 'command-execute', submitText: '/compact'}},
      ]},
      {id: 'skills', title: '技能', items: [
        {id: 'skill:x', name: 'x', description: '技能说明', source: 'skill',
          ui: {kind: 'input', insertText: '/x '}},
      ]},
    ]})
    expect(groups[0].items[0]).toMatchObject({name: 'compact', source: 'host', uiKind: 'immediate'})
    expect(groups[1].items[0]).toMatchObject({source: 'skill', uiKind: 'input', insertText: '/x '})
  })

  it('解析选项并保留选中态', () => {
    expect(parseCommandOptions({options: [
      {id: 'a', label: 'A', selected: true}, {id: 'b', label: 'B'},
    ]})).toEqual([{id: 'a', label: 'A', description: undefined, selected: true},
      {id: 'b', label: 'B', description: undefined, selected: false}])
  })
})

describe('思考等级保留', () => {
  const withHigh = {id: 'v4', name: 'V4', reasoning: {efforts: [{id: 'high', name: 'High'}], defaultEffort: 'high'}}
  const withLowOnly = {id: 'v4f', name: 'V4F', reasoning: {efforts: [{id: 'low', name: 'Low'}], defaultEffort: 'low'}}
  const noReasoning = {id: 'plain', name: 'Plain'}

  it('新模型支持当前等级时保留', async () => {
    const {resolveReasoningEffort} = await import('../src/domain/session-config')
    expect(resolveReasoningEffort(withHigh, 'high')).toBe('high')
  })

  it('不支持时回退新模型默认值', async () => {
    const {resolveReasoningEffort} = await import('../src/domain/session-config')
    expect(resolveReasoningEffort(withLowOnly, 'high')).toBe('low')
  })

  it('无思考配置时返回 null', async () => {
    const {resolveReasoningEffort} = await import('../src/domain/session-config')
    expect(resolveReasoningEffort(noReasoning, 'high')).toBeNull()
  })
})

describe('真实帧结构', () => {
  it('权限选项位于 sessionPermissions 下', async () => {
    const {parsePermissionOptions} = await import('../src/domain/session-config')
    const result = parsePermissionOptions({kind: 'permission-options', sessionPermissions: {
      options: [{value: 'read-only', name: '只读'}, {value: 'workspace-write', name: '工作区写入'}],
      currentValue: 'read-only',
    }})
    expect(result.options.map(o => o.value)).toEqual(['read-only', 'workspace-write'])
    expect(result.currentValue).toBe('read-only')
  })

  it('permission 回执的 set 字段作为当前值', async () => {
    const {parsePermissionOptions} = await import('../src/domain/session-config')
    expect(parsePermissionOptions({kind: 'permission', set: 'workspace-write'}).currentValue)
      .toBe('workspace-write')
  })

  it('select-model 回执的 selected 作为当前模型', async () => {
    const {parseModels} = await import('../src/domain/session-config')
    expect(parseModels({kind: 'select-model', selected: {provider: 'p', model: 'm'}}).current)
      .toEqual({provider: 'p', model: 'm', reasoningEffort: undefined})
  })

  it('识别完全权限并保留展示名称回退', async () => {
    const {isFullAccessPermission, permissionDisplayLabel} = await import('../src/domain/session-config')
    expect(isFullAccessPermission('danger-full-access', '完全权限')).toBe(true)
    expect(isFullAccessPermission('workspace-write', '工作区写入')).toBe(false)
    expect(permissionDisplayLabel('danger-full-access', [])).toBe('完全权限')
    expect(permissionDisplayLabel('workspace-write', [{value: 'workspace-write', name: '自动写入'}])).toBe('自动写入')
  })

  it('预设模式名称映射与损坏字符串字段兼容', async () => {
    const {parsePresets, presetCompactDescription, presetDisplayName} = await import('../src/domain/session-config')
    const catalog = parsePresets({
      modeSelectionEnabled: true,
      presets: [
        {id: 'standard', name: 'Standard', isDefault: true},
        {id: 'minimal', name: 'Minimal'},
        {id: 'custom', name: '分析助手', broken: '缺少插件'},
      ],
    })
    expect(presetDisplayName('standard', catalog)).toBe('标准模式')
    expect(presetDisplayName('code', catalog)).toBe('PTC 模式')
    expect(presetDisplayName('custom', catalog)).toBe('分析助手')
    expect(catalog.items[2].broken).toBe(true)
    expect(catalog.items[2].brokenReason).toBe('缺少插件')
    expect(presetCompactDescription(catalog.items[2])).toBe('缺少插件')
  })
})
