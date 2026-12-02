import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface PluginBundle {
  name: string
  enabled: boolean
  experimental: boolean
}

export interface PluginEntry {
  name: string
  enabled: boolean
  version: string
  runtime: string
}

export interface PluginCatalog {
  managementAvailable: boolean
  settingsWritable: boolean
  bundles: PluginBundle[]
  plugins: PluginEntry[]
  official: PluginEntry[]
}

const RUNTIME_LABELS: Record<string, string> = {
  running: '运行中',
  stopped: '已停止',
  starting: '启动中',
  failed: '失败',
  idle: '空闲',
}

export function runtimeLabel(runtime: string): string {
  return RUNTIME_LABELS[runtime] ?? runtime
}

export function buildPluginCatalog(requestId: string) {
  return {type: 'plugin-catalog', requestId}
}

export function buildPluginSetEnabled(requestId: string, name: string, enabled: boolean) {
  return {type: 'plugin-bundle-set-enabled', requestId, name, enabled}
}

function parseEntries(items: unknown[]): PluginEntry[] {
  return items.flatMap(item => {
    const value = objectValue(item)
    const name = stringValue(value?.name)
    if (!value || !name) return []
    const runtime = objectValue(value.runtime)
    return [{
      name,
      enabled: value.enabled === true,
      version: stringValue(value.version) ?? '',
      runtime: stringValue(runtime?.state) ?? stringValue(value.runtime) ?? 'idle',
    }]
  })
}

export function parsePluginCatalog(frame: unknown): PluginCatalog {
  const value = objectValue(frame) ?? {}
  return {
    managementAvailable: value.managementAvailable === true,
    settingsWritable: value.settingsWritable === true,
    bundles: arrayValue(value.bundles).flatMap(item => {
      const entry = objectValue(item)
      const name = stringValue(entry?.name)
      if (!entry || !name) return []
      return [{name, enabled: entry.enabled === true, experimental: entry.experimental === true}]
    }),
    plugins: parseEntries(arrayValue(value.plugins)),
    official: parseEntries(arrayValue(value.officialItems)),
  }
}

/** 官方条目与已安装条目分开呈现，避免把"可安装"误当"已启用"。 */
export function pluginGrouped(catalog: PluginCatalog): {installed: PluginEntry[]; official: PluginEntry[]} {
  return {installed: catalog.plugins, official: catalog.official}
}

/** 宿主不支持管理时不能暴露可点击的启停入口。 */
export function canMutatePlugin(catalog: PluginCatalog): boolean {
  return catalog.managementAvailable && catalog.settingsWritable
}

/**
 * 启停结果以宿主回执为准：result.applied === false 表示未生效，必须保留原状态。
 */
export function applyPluginToggle(
  catalog: PluginCatalog, name: string, enabled: boolean,
): PluginCatalog {
  return {
    ...catalog,
    bundles: catalog.bundles.map(bundle =>
      bundle.name === name ? {...bundle, enabled} : bundle),
    plugins: catalog.plugins.map(plugin =>
      plugin.name === name ? {...plugin, enabled} : plugin),
  }
}
