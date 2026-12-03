import {Button, ScrollView, Text, View} from '@tarojs/components'
import type {AppSnapshot} from '../store/app-store'
import {resolveReasoningEffort, type ModelItem} from '../domain/session-config'

export interface SessionConfigActions {
  selectModel(provider: string, model: string, reasoningEffort: string | null): void
  selectPermission(value: string): void
  close(): void
}

export default function SessionConfigSheet({
  snapshot, actions,
}: {snapshot: AppSnapshot; actions: SessionConfigActions}) {
  const catalog = snapshot.modelCatalog
  const permissions = snapshot.permissions

  return <View className='sheet-mask' onClick={actions.close}>
    <View className='sheet-surface config-sheet' onClick={event => event.stopPropagation()}>
      <View className='sheet-handle' />
      <View className='sheet-title'>会话配置</View>
      <ScrollView scrollY className='config-scroll'>

        <View className='config-section-title'>模型</View>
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
                  {selected && <Text className='config-selected'>✓</Text>}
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

        <View className='config-section-title'>权限</View>
        {!permissions && <View className='config-hint'>宿主尚未返回权限选项。</View>}
        {permissions?.options.map(option =>
          <View key={option.value}
            className={`config-option ${permissions.currentValue === option.value ? 'selected' : ''}`}
            onClick={() => actions.selectPermission(option.value)}>
            <View className='config-option-main'>
              <View className='config-option-label'>{option.name}</View>
              {option.description ? <View className='config-option-detail'>{option.description}</View> : null}
            </View>
            {permissions.currentValue === option.value && <Text className='config-selected'>✓</Text>}
          </View>)}

        {snapshot.presets && snapshot.presets.items.length > 0 &&
          <><View className='config-section-title'>Agent 预设</View>
          {snapshot.presets.items.map(preset =>
            <View key={preset.id} className={`config-option ${preset.broken ? 'broken' : ''}`}>
              <View className='config-option-main'>
                <View className='config-option-label'>{preset.name}</View>
                {preset.broken
                  ? <View className='config-option-detail danger'>不可用：{preset.brokenReason ?? '缺少依赖'}</View>
                  : preset.id === snapshot.presets?.defaultId
                    ? <View className='config-option-detail'>默认</View> : null}
              </View>
            </View>)}</>}

        <View className='config-note'>配置写入以宿主回执为准，切换后界面会按返回值刷新。</View>
      </ScrollView>
      <Button className='sheet-close' onClick={actions.close}>完成</Button>
    </View>
  </View>
}
