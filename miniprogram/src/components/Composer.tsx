import {useMemo, useState} from 'react'
import {Button, ScrollView, Text, Textarea, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {appStore} from '../store/instance'
import type {AppSnapshot} from '../store/app-store'
import {formatCompactTokens} from '../domain/stats'
import {uploadProgress} from '../domain/files'
import {isFullAccessPermission, permissionDisplayLabel} from '../domain/session-config'
import {
  activeSlashToken, commandIsImmediate, commandSubmitRequest, commandToDraft, filterCommands,
} from '../domain/slash-menu'
import AppIcon from './AppIcon'
import VoiceInput from './VoiceInput'
import './Composer.scss'

function shortDirName(path?: string, fallback?: string): string {
  if (path) {
    const parts = path.split(/[\\/]/).filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  return fallback || ''
}

export default function Composer({
  snapshot, onAttach, onConfigureModel, onConfigurePermission, onOpenFiles, workspacePath, workspaceTitle,
}: {
  snapshot: AppSnapshot
  onAttach?: () => void
  onConfigureModel?: () => void
  onConfigurePermission?: () => void
  onOpenFiles?: () => void
  workspacePath?: string
  workspaceTitle?: string
}) {
  const [focused, setFocused] = useState(false)
  const [slashDismissed, setSlashDismissed] = useState(false)
  const {running, draft, sending, connected, commandGroups: groups, model, permissions, sessionStats} = snapshot
  const token = useMemo(() => activeSlashToken(draft), [draft])
  const matches = useMemo(
    () => (token === null || slashDismissed) ? [] : filterCommands(groups, token),
    [groups, token, slashDismissed],
  )

  const uploads = snapshot.uploads.map((item, index) => ({item, index}))
  const hasUploading = uploads.some(({item}) =>
    item.status === 'opening' || item.status === 'uploading' || item.status === 'committing')
  const send = () => {
    if (hasUploading) {
      void Taro.showToast({title: '附件仍在上传中，请稍候', icon: 'none'})
      return
    }
    if (!draft.trim() || sending) return
    appStore.sendText(draft)
  }

  const choose = (item: Parameters<typeof commandToDraft>[0]) => {
    if (commandIsImmediate(item)) {
      const line = item.submitText ?? commandToDraft(item)
      if (commandSubmitRequest(item) === 'command-execute') appStore.runCommand(line)
      else appStore.sendText(line)
      return
    }
    // select 类命令先插入草稿，等待用户在输入框补参数。
    appStore.setDraft(commandToDraft(item))
  }

  const permission = permissionDisplayLabel(permissions?.currentValue, permissions?.options ?? [])
  const fullAccess = isFullAccessPermission(permissions?.currentValue, permission)
  const modelItem = snapshot.modelCatalog?.groups.find(group => group.id === model?.provider)
    ?.models.find(item => item.id === model?.model)
  const modelText = modelItem?.name ?? model?.model ?? '选择模型'
  const effortText = modelItem?.reasoning?.efforts.find(effort => effort.id === model?.reasoningEffort)?.name
    ?? model?.reasoningEffort
  const dirLabel = shortDirName(workspacePath, workspaceTitle)

  const handleWorkspaceTap = () => {
    if (onOpenFiles) { onOpenFiles(); return }
    if (workspacePath) void Taro.showToast({title: workspacePath, icon: 'none'})
  }

  const hasStats = Boolean(
    sessionStats && (
      sessionStats.tokPerSec !== null
      || sessionStats.cacheHitPercent !== null
      || sessionStats.contextPercent !== null
      || sessionStats.totalTokens !== null
    ),
  )

  return <View className='composer-dock'>
    {snapshot.error &&
      <Button className='composer-error' onClick={() => appStore.clearError()}>{snapshot.error}</Button>}

    {(dirLabel || onConfigureModel) &&
      <View className='composer-meta-bar'>
        {dirLabel &&
          <Button className='meta-pill meta-dir' onClick={handleWorkspaceTap}
            aria-label={workspacePath ? `当前工作区目录 ${workspacePath}` : '当前工作区'}>
            <AppIcon name='files' className='meta-pill-icon' />
            <Text className='meta-pill-text'>{dirLabel}</Text>
          </Button>}
        {onConfigureModel &&
          <Button className='meta-pill meta-model' onClick={onConfigureModel} aria-label='切换模型与思考等级'>
            <AppIcon name='think' className='meta-pill-icon' />
            <Text className='meta-pill-text'>{modelText}{effortText ? ` · ${effortText}` : ''}</Text>
            <AppIcon name='chevronDown' className='meta-pill-chevron' />
          </Button>}
      </View>}

    <View className={`composer ${focused ? 'focused' : ''}`}>
      {uploads.length > 0 &&
        <View className='attachment-strip'>
          {uploads.map(({item, index}) => {
            const isError = item.status === 'error'
            const isReady = item.status === 'ready'
            const statusText = isReady
              ? `${Math.max(1, Math.round(item.size / 1024))} KB`
              : isError
                ? (item.error || '上传失败')
                : item.status === 'committing'
                  ? '校验中…'
                  : item.status === 'uploading'
                    ? `${uploadProgress(item)}%`
                    : '准备中…'
            return <View key={`${item.name}-${item.receiptId ?? index}`}
              className={`attachment-chip ${isError ? 'error' : isReady ? '' : 'uploading'}`}>
              <View className='attachment-name'>{item.name}</View>
              <View className='attachment-size'>{statusText}</View>
              <Button className='attachment-remove' aria-label={`移除 ${item.name}`}
                onClick={() => appStore.removeUpload(index)}>
                <AppIcon name='close' className='attachment-remove-icon' />
              </Button>
            </View>
          })}
          {uploads.length > 1 &&
            <View className='attachment-clear' onClick={() => appStore.clearUploads()}>全部清除</View>}
        </View>}

      {matches.length > 0 &&
        <View className='slash-menu'>
          <View className='slash-menu-head'>
            <Text className='slash-menu-title'>命令与技能</Text>
            <Button className='slash-menu-close' aria-label='收起命令菜单' onClick={() => setSlashDismissed(true)}>
              <AppIcon name='close' className='slash-menu-close-icon' />
            </Button>
          </View>
          {matches.map(group =>
            <View key={group.id} className='slash-group'>
              <View className='slash-group-title'>{group.title}</View>
              {group.items.map(item =>
                <View key={item.id} className='slash-item' onClick={() => choose(item)}>
                  <View className='slash-item-main'>
                    <View className='slash-item-name'>/{item.name}</View>
                    {item.description ? <View className='slash-item-desc'>{item.description}</View> : null}
                  </View>
                  <View className={`slash-item-source ${item.source}`}>
                    {item.source === 'skill' ? '技能' : '命令'}
                  </View>
                </View>)}
            </View>)}
        </View>}

      <Textarea className='composer-input' value={draft} autoHeight maxlength={-1}
        placeholder='输入指令，输入 / 查找命令' placeholderClass='composer-placeholder'
        showConfirmBar={false} adjustPosition cursorSpacing={24}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onInput={event => {
          setSlashDismissed(false)
          appStore.setDraft(event.detail.value)
        }} />

      <View className='composer-footer'>
        <View className='composer-left'>
          {onAttach &&
            <Button className='composer-attach' aria-label='添加附件' disabled={!connected || sending} onClick={onAttach}>
              <AppIcon name='attach' className='composer-btn-icon' />
            </Button>}
          {onConfigurePermission && permission &&
            <Button className={`composer-permission-btn ${fullAccess ? 'full-access' : ''}`}
              onClick={onConfigurePermission} aria-label='切换工作权限'>
              <AppIcon name='shield' className='composer-perm-icon' />
              <Text className='composer-perm-text'>{permission}</Text>
              <AppIcon name='chevronDown' className='composer-perm-chevron' />
            </Button>}
        </View>
        <View className='composer-actions'>
          {snapshot.speechAvailable && !snapshot.subagent &&
            <VoiceInput disabled={!connected || sending || snapshot.transcribing} />}
          <Button className={running ? 'queue-button' : 'send-button'} aria-label={running ? '加入队列' : '发送消息'}
            disabled={!draft.trim() || sending || hasUploading} onClick={send}>
            {running ? <Text>排队</Text> : <AppIcon name='send' className='composer-btn-icon' />}
          </Button>
          {running &&
            <Button className='stop-button' aria-label='停止当前回合' onClick={() => appStore.stop()}>
              <AppIcon name='stop' className='composer-stop-icon' />
            </Button>}
        </View>
      </View>
      {sending && <View className='composer-status' aria-live='polite'>正在提交…</View>}
      {snapshot.transcribing && <View className='composer-status' aria-live='polite'>正在转写语音…</View>}
    </View>

    {hasStats && sessionStats &&
      <ScrollView scrollX className='composer-stats-scroll'>
        <View className='composer-stats-bar' onClick={() => appStore.requestSessionStats()}>
          {sessionStats.tokPerSec !== null &&
            <View className='stats-item'>
              <AppIcon name='bolt' className='stats-icon' />
              <Text>{sessionStats.tokPerSec} tok/s</Text>
            </View>}
          {sessionStats.cacheHitPercent !== null &&
            <View className='stats-item'>
              <AppIcon name='cache' className='stats-icon' />
              <Text>缓存命中 {sessionStats.cacheHitPercent}%</Text>
            </View>}
          {sessionStats.contextPercent !== null &&
            <View className='stats-item'>
              <AppIcon name='pie' className='stats-icon' />
              <Text>上下文 {sessionStats.contextPercent}%</Text>
            </View>}
          {sessionStats.totalTokens !== null &&
            <View className='stats-item'>
              <Text>消耗 {formatCompactTokens(sessionStats.totalTokens)} tok</Text>
            </View>}
        </View>
      </ScrollView>}
  </View>
}
