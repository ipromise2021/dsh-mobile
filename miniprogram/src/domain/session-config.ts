import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface ModelSelection { provider: string; model: string; reasoningEffort?: string }
export interface ReasoningEffort { id: string; name: string }
export interface ModelItem {
  id: string
  name: string
  reasoning?: {efforts: ReasoningEffort[]; defaultEffort?: string}
}
export interface ModelGroup { id: string; name: string; models: ModelItem[] }
export interface ModelCatalog { current: ModelSelection | null; routable: boolean; groups: ModelGroup[] }

export interface PermissionOption { value: string; name: string; description?: string }
export interface SessionPermissions { options: PermissionOption[]; currentValue: string | null }

export interface AgentPreset {
  id: string
  name: string
  description?: string
  isDefault: boolean
  broken: boolean
  brokenReason?: string
}
export interface PresetCatalog {
  items: AgentPreset[]
  defaultId: string | null
  modeSelectionEnabled?: boolean
}
export interface SessionPresetState {
  sessionId: string | null
  agentPreset: string | null
  locked: boolean
  saving: boolean
  canSelect: boolean
}

export interface SlashCommandItem {
  id: string
  name: string
  description: string
  source: string
  uiKind: string
  insertText?: string
  submitRequest?: string
  submitText?: string
  optionsRequest?: string
  selectionRequest?: string
  supportsImages: boolean
}
export interface SlashCommandGroup { id: string; title: string; items: SlashCommandItem[] }

export interface CommandOption { id: string; label: string; description?: string; selected: boolean }

/**
 * 原生行为：切换模型时若当前思考等级仍在新模型能力内则保留，否则回退新模型默认值。
 */
export function resolveReasoningEffort(
  model: ModelItem,
  currentEffort: string | null | undefined,
): string | null {
  const efforts = model.reasoning?.efforts ?? []
  if (currentEffort && efforts.some(effort => effort.id === currentEffort)) return currentEffort
  return model.reasoning?.defaultEffort ?? null
}

export function selectModel(
  sessionId: string, provider: string, model: string, reasoningEffort: string | null,
) {
  return {
    type: 'select-model', sessionId, provider, model,
    ...(reasoningEffort ? {reasoningEffort} : {}),
  }
}

export function permissionRequest(sessionId: string, name: string) {
  return {type: 'permission', sessionId, name}
}

export function isFullAccessPermission(value?: string | null, name?: string | null): boolean {
  const v = (value ?? '').trim().toLowerCase()
  const n = (name ?? '').trim().toLowerCase()
  return v === 'danger-full-access' || v === 'full-access' || v === 'full_access'
    || v.includes('full-access') || v.includes('bypass')
    || n.includes('完全权限') || n.includes('完全访问') || n.includes('full access')
}

export function permissionDisplayLabel(
  currentValue: string | null | undefined,
  options: PermissionOption[],
): string | undefined {
  if (!currentValue) return undefined
  const matched = options.find(option => option.value === currentValue)
  const rawName = matched?.name?.trim()
  const isBuiltinAlias = !rawName || rawName === currentValue || [
    'Ask', 'Ask every time',
    'Read', 'Read-only', 'Read Only',
    'Workspace write', 'Workspace Write',
    'Full access', 'Full Access',
  ].includes(rawName)
  if (!isBuiltinAlias) return rawName
  switch (currentValue) {
    case 'ask': return '每次询问'
    case 'read-only': return '只读'
    case 'workspace-write': return '工作区写入'
    case 'danger-full-access': return '完全权限'
    default: return rawName ?? currentValue
  }
}

export function commandsRequest(sessionId: string, locale: string) {
  return {type: 'commands', sessionId, locale}
}

export function commandOptionsRequest(sessionId: string, command: string) {
  return {type: 'command-options', sessionId, command}
}

export function selectCommandOption(sessionId: string, command: string, optionId: string) {
  return {type: 'command-select', sessionId, command, optionId}
}

export function commandExecute(sessionId: string, line: string) {
  return {type: 'command-execute', sessionId, line, images: []}
}

function parseSelection(value: unknown): ModelSelection | null {
  const object = objectValue(value)
  const provider = stringValue(object?.provider)
  const model = stringValue(object?.model)
  if (!provider || !model) return null
  return {provider, model, reasoningEffort: stringValue(object?.reasoningEffort)}
}

export function parseModels(frame: unknown): ModelCatalog {
  const value = objectValue(frame) ?? {}
  return {
    current: parseSelection(value.current) ?? parseSelection(value.selection)
      ?? parseSelection(value.selected),
    routable: value.routable !== false,
    groups: arrayValue(value.groups).flatMap(group => {
      const item = objectValue(group)
      const id = stringValue(item?.id)
      const name = stringValue(item?.name)
      if (!item || !id) return []
      return [{
        id, name: name ?? id,
        models: arrayValue(item.models).flatMap(model => {
          const modelValue = objectValue(model)
          const modelId = stringValue(modelValue?.id)
          if (!modelValue || !modelId) return []
          const reasoning = objectValue(modelValue.reasoning)
          return [{
            id: modelId, name: stringValue(modelValue.name) ?? modelId,
            ...(reasoning ? {reasoning: {
              efforts: arrayValue(reasoning.efforts).flatMap(effort => {
                const effortValue = objectValue(effort)
                const effortId = stringValue(effortValue?.id)
                return effortValue && effortId
                  ? [{id: effortId, name: stringValue(effortValue.name) ?? effortId}]
                  : []
              }),
              defaultEffort: stringValue(reasoning.defaultEffort),
            }} : {}),
          }]
        }),
      }]
    }),
  }
}

export function parsePermissionOptions(frame: unknown): SessionPermissions {
  const root = objectValue(frame) ?? {}
  // 真实帧把选项放在 sessionPermissions 下；permission 回执用 set 表示新值。
  const value = objectValue(root.sessionPermissions) ?? root
  return {
    options: arrayValue(value.options).flatMap(option => {
      const item = objectValue(option)
      const optionValue = stringValue(item?.value)
      if (!item || !optionValue) return []
      return [{
        value: optionValue,
        name: stringValue(item.name) ?? optionValue,
        description: stringValue(item.description),
      }]
    }),
    currentValue: stringValue(value.currentValue) ?? stringValue(root.set) ?? null,
  }
}

const PRESET_NAMES: Record<string, string> = {
  standard: '标准模式',
  code: 'PTC 模式',
  minimal: '极简模式',
  cordis: '创造模式',
}

const PRESET_DESCRIPTIONS: Record<string, string> = {
  standard: '完整工具，适合日常开发',
  code: '用代码组合多步工具操作',
  minimal: '仅用 Shell，轻量直接',
  cordis: '创建和调试自定义 Agent',
}

export function presetDisplayName(id: string | null | undefined, catalog?: PresetCatalog | null): string | null {
  if (!id) return null
  if (id in PRESET_NAMES) return PRESET_NAMES[id]
  const matched = catalog?.items.find(item => item.id === id)
  return matched?.name?.trim() || id
}

export function presetCompactDescription(preset: AgentPreset): string {
  if (preset.broken) return preset.brokenReason ?? '缺少依赖'
  return PRESET_DESCRIPTIONS[preset.id]
    ?? (preset.description?.replace(/\s+/g, ' ').trim() || '自定义 Agent 模式')
}

export function parsePresets(frame: unknown): PresetCatalog {
  const value = objectValue(frame) ?? {}
  const items = arrayValue(value.presets).flatMap(preset => {
    const item = objectValue(preset)
    const id = stringValue(item?.id)
    if (!item || !id) return []
    const brokenText = typeof item.broken === 'string' && item.broken.trim() ? item.broken.trim() : undefined
    return [{
      id,
      name: stringValue(item.name) ?? id,
      description: stringValue(item.description),
      isDefault: item.isDefault === true,
      broken: item.broken === true || brokenText !== undefined,
      brokenReason: stringValue(item.brokenReason) ?? brokenText,
    }]
  })
  return {
    items,
    defaultId: stringValue(value.agentPresetDefault)
      ?? items.find(item => item.isDefault)?.id ?? null,
    modeSelectionEnabled: value.modeSelectionEnabled !== false,
  }
}

export function parseCommands(frame: unknown): SlashCommandGroup[] {
  const value = objectValue(frame) ?? {}
  return arrayValue(value.groups).flatMap(group => {
    const item = objectValue(group)
    const id = stringValue(item?.id)
    if (!item || !id) return []
    return [{
      id,
      title: stringValue(item.title) ?? id,
      items: arrayValue(item.items).flatMap(command => {
        const entry = objectValue(command)
        const name = stringValue(entry?.name)
        if (!entry || !name) return []
        const ui = objectValue(entry.ui) ?? {}
        return [{
          id: stringValue(entry.id) ?? name,
          name,
          description: stringValue(entry.description) ?? '',
          source: stringValue(entry.source) ?? 'host',
          uiKind: stringValue(ui.kind) ?? 'immediate',
          insertText: stringValue(ui.insertText),
          submitRequest: stringValue(ui.submitRequest),
          submitText: stringValue(ui.submitText),
          optionsRequest: stringValue(ui.optionsRequest),
          selectionRequest: stringValue(ui.selectionRequest),
          supportsImages: ui.images === true,
        }]
      }),
    }]
  })
}

export function parseCommandOptions(frame: unknown): CommandOption[] {
  const value = objectValue(frame) ?? {}
  return arrayValue(value.options).flatMap(option => {
    const item = objectValue(option)
    const id = stringValue(item?.id)
    if (!item || !id) return []
    return [{
      id,
      label: stringValue(item.label) ?? id,
      description: stringValue(item.description),
      selected: item.selected === true,
    }]
  })
}
