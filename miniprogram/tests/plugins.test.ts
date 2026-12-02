import { describe, expect, it } from 'vitest'
import {
  applyPluginToggle, buildPluginSetEnabled, buildPluginCatalog, canMutatePlugin,
  parsePluginCatalog, pluginGrouped, runtimeLabel,
} from '../src/domain/plugins'

const catalog = {
  managementAvailable: true,
  settingsWritable: true,
  bundles: [
    {name: 'bundle-a', enabled: true, experimental: false},
    {name: 'bundle-b', enabled: false, experimental: true},
  ],
  plugins: [
    {name: 'p1', enabled: true, version: '1.0.0', runtime: {state: 'running'}},
  ],
  officialItems: [{name: 'p2', enabled: false}],
}

describe('插件目录', () => {
  it('解析可用性与分组', () => {
    const parsed = parsePluginCatalog(catalog)
    expect(parsed.managementAvailable).toBe(true)
    expect(parsed.bundles).toHaveLength(2)
    const groups = pluginGrouped(parsed)
    expect(groups.official.map(item => item.name)).toEqual(['p2'])
    expect(groups.installed.map(item => item.name)).toEqual(['p1'])
  })

  it('管理不可用时禁止写入', () => {
    const parsed = parsePluginCatalog({...catalog, managementAvailable: false})
    expect(canMutatePlugin(parsed)).toBe(false)
  })

  it('运行时状态文案', () => {
    expect(runtimeLabel('running')).toBe('运行中')
    expect(runtimeLabel('stopped')).toBe('已停止')
    expect(runtimeLabel('weird')).toBe('weird')
  })

  it('启停请求字段精确', () => {
    expect(buildPluginCatalog('r1')).toEqual({type: 'plugin-catalog', requestId: 'r1'})
    expect(buildPluginSetEnabled('r1', 'bundle-a', true))
      .toEqual({type: 'plugin-bundle-set-enabled', requestId: 'r1', name: 'bundle-a', enabled: true})
  })

  it('applyPluginToggle 只改目标项', () => {
    const parsed = parsePluginCatalog(catalog)
    const next = applyPluginToggle(parsed, 'bundle-b', true)
    expect(next.bundles[1].enabled).toBe(true)
    expect(next.bundles[0].enabled).toBe(true)
    expect(next.plugins[0].enabled).toBe(true)
    // 原对象不被修改
    expect(parsed.bundles[1].enabled).toBe(false)
  })

  it('空目录不抛错', () => {
    const parsed = parsePluginCatalog({})
    expect(parsed.bundles).toEqual([])
    expect(parsed.plugins).toEqual([])
  })
})
