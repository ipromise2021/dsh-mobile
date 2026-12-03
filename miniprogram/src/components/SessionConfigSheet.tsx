import {Button, ScrollView, Text, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import type {AppSnapshot} from '../store/app-store'
import {
  isFullAccessPermission, permissionDisplayLabel, presetCompactDescription, presetDisplayName,
  resolveReasoningEffort, type AgentPreset, type ModelItem, type PermissionOption,
} from '../domain/session-config'
import AppIcon from './AppIcon'
import BottomSheet from './BottomSheet'
import './SessionConfigSheet.scss'

export type ConfigSheetMode = 'model' | 'permission' | 'preset' | 'all'

export interface SessionConfigActions {
  selectModel(provider: string, model: string, reasoningEffort: string | null): void
  selectPermission(value: string): void
  selectPreset?(presetId: string): void
  close(): void
}

export default function SessionConfigSheet({
  snapshot, mode = 'all', actions,
}: {
  snapshot: AppSnapshot
  mode?: ConfigSheetMode
  actions: SessionConfigActions
}) {
  const catalog = snapshot.modelCatalog
  const permissions = snapshot.permissions
  const presets = snapshot.presets
  const sessionPreset = snapshot.sessionPreset
  const showModel = mode === 'model' || mode === 'all'
  const showPermission = mode === 'permission' || mode === 'all'
  const showPreset = mode === 'preset' || mode === 'all'
  const sheetTitle = mode === 'model' ? '选择模型'
    : mode === 'permission' ? '工作权限'
      : mode === 'preset' ? '预设模式'
        : '会话配置'

  const handlePermissionSelect = async (option: PermissionOption) => {
    const alreadySelected = permissions?.currentValue === option.value
    if (!alreadySelected && isFullAccessPermission(option.value, option.name)) {
      const result = await Taro.showModal({
        title: '开启完全权限？',
        content: '开启后 Agent 可在不受工作区沙箱限制的情况下读写系统文件并执行命令，请确认信任当前操作。',
        confirmText: '确认开启',
        confirmColor: '#e05b52',
        cancelText: '取消',
      })
      if (!result.confirm) return
    }
    actions.selectPermission(option.value)
    if (mode === 'permission') actions.close()
  }

  return <BottomSheet onClose={actions.close} sheetClassName='config-sheet'>
    <View className='sheet-head'>
      <View className='sheet-title'>{sheetTitle}</View>
      <Button className='sheet-close-pill' onClick={actions.close}>完成</Button>
    </View>
    <ScrollView scrollY className='config-scroll'>
      {showModel && <>
        {mode === 'all' && <View className='config-section-title'>模型</View>}
        {!catalog && <View className='config-hint'>宿主尚未返回模型目录。</View>}
        {catalog && !catalog.routable && <View className='config-hint'>当前宿主不可路由模型，沿用会话默认值。</View>}
        {catalog?.groups.map(group =>
          <View key={group.id} className='config-group'>
            <View className='config-group-title'>{group.name}</View>
            {group.models.map((model: ModelItem) => {
              const selected = snapshot.model?.provider === group.id && snapshot.model.model === model.id
              const effort = resolveReasoningEffort(model, snapshot.model?.reasoningEffort)
              return <View key={model.id}>
                <Button className={`config-option ${selected ? 'selected' : ''}`} disabled={!catalog.routable}
                  onClick={() => actions.selectModel(group.id, model.id, effort)}>
                  <Text className='config-option-label'>{model.name}</Text>
                  {selected && <AppIcon name='check' className='config-selected-icon' />}
                </Button>
                {selected && model.reasoning && model.reasoning.efforts.length > 0 &&
                  <View className='config-efforts' aria-label='思考等级'>
                    {model.reasoning.efforts.map(option =>
                      <Button key={option.id} disabled={!catalog.routable}
                        className={`config-effort ${effort === option.id ? 'selected' : ''}`}
                        onClick={() => actions.selectModel(group.id, model.id, option.id)}>{option.name}</Button>)}
                  </View>}
              </View>
            })}
          </View>)}
      </>}

      {showPermission && <>
        {mode === 'all' && <View className='config-section-title'>权限</View>}
        {!permissions && <View className='config-hint'>宿主尚未返回权限选项。</View>}
        {permissions?.options.map(option => {
          const fullAccess = isFullAccessPermission(option.value, option.name)
          const selected = permissions.currentValue === option.value
          const label = permissionDisplayLabel(option.value, permissions.options) ?? option.name
          return <View key={option.value}
            className={`config-option ${selected ? 'selected' : ''} ${fullAccess ? 'full-access' : ''}`}
            onClick={() => void handlePermissionSelect(option)}>
            <View className='config-option-main'>
              <View className='config-option-title-row'>
                <View className='config-option-label'>{label}</View>
                {fullAccess && <Text className='config-danger-badge'>高风险 · 无沙箱</Text>}
              </View>
              {option.description ? <View className='config-option-detail'>{option.description}</View> : null}
            </View>
            {selected && <AppIcon name='check' className='config-selected-icon' />}
          </View>
        })}
      </>}

      {showPreset && <>
        {mode === 'all' && <View className='config-section-title'>预设模式</View>}
        {(!presets || presets.items.length === 0) && <View className='config-hint'>宿主尚未返回预设模式列表。</View>}
        {mode === 'preset' && sessionPreset.locked &&
          <View className='config-hint'>当前会话已开始，预设模式已锁定（只读）。</View>}
        {presets?.items.map((preset: AgentPreset) => {
          const selected = preset.id === sessionPreset.agentPreset
          const selectable = sessionPreset.canSelect && !preset.broken && Boolean(actions.selectPreset)
          const label = presetDisplayName(preset.id, presets) ?? preset.name
          const desc = presetCompactDescription(preset)
          return <Button key={preset.id}
            disabled={preset.broken}
            className={`config-option ${selected ? 'selected' : ''} ${preset.broken ? 'broken' : ''}`}
            onClick={() => {
              if (!selectable) return
              actions.selectPreset?.(preset.id)
              if (mode === 'preset') actions.close()
            }}>
            <View className='config-option-main'>
              <View className='config-option-title-row'>
                <View className='config-option-label'>{label}</View>
                {preset.id === presets.defaultId && <Text className='config-default-badge'>默认</Text>}
              </View>
              <View className={`config-option-detail ${preset.broken ? 'danger' : ''}`}>{desc}</View>
            </View>
            {selected && <AppIcon name='check' className='config-selected-icon' />}
          </Button>
        })}
      </>}

      <View className='config-note'>切换以宿主回执为准，生效后自动刷新。</View>
    </ScrollView>
  </BottomSheet>
}
