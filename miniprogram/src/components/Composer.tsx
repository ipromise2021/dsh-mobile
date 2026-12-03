import {useMemo, useState} from 'react'
import {Button, Textarea, View} from '@tarojs/components'
import {appStore} from '../store/instance'
import type {AppSnapshot} from '../store/app-store'
import {
  activeSlashToken, commandIsImmediate, commandSubmitRequest, commandToDraft, filterCommands,
} from '../domain/slash-menu'
import VoiceInput from './VoiceInput'
import './Composer.scss'

export default function Composer({snapshot, onAttach, onConfigure}: {
  snapshot: AppSnapshot
  onAttach?: () => void
  onConfigure?: () => void
}) {
  const [focused, setFocused] = useState(false)
  const {running, draft, sending, connected, commandGroups: groups, model, permissions} = snapshot
  const token = useMemo(() => activeSlashToken(draft), [draft])
  const matches = useMemo(
    () => token === null ? [] : filterCommands(groups, token),
    [groups, token],
  )

  const send = () => {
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

  const readyUploads = snapshot.uploads.filter(item => item.status === 'ready')
  const permission = permissions?.options.find(option => option.value === permissions.currentValue)?.name
  const modelItem = snapshot.modelCatalog?.groups.find(group => group.id === model?.provider)
    ?.models.find(item => item.id === model?.model)
  const modelText = modelItem?.name ?? model?.model ?? '会话配置'
  const effortText = modelItem?.reasoning?.efforts.find(effort => effort.id === model?.reasoningEffort)?.name
    ?? model?.reasoningEffort

  return <View className='composer-dock'>
    {snapshot.error &&
      <Button className='composer-error' onClick={() => appStore.clearError()}>{snapshot.error}</Button>}
    <View className={`composer ${focused ? 'focused' : ''}`}>
      {readyUploads.length > 0 &&
        <View className='attachment-strip'>
          {readyUploads.map(draft =>
            <View key={`${draft.name}-${draft.receiptId}`} className='attachment-chip'>
              <View className='attachment-name'>{draft.name}</View>
              <View className='attachment-size'>{Math.max(1, Math.round(draft.size / 1024))} KB</View>
            </View>)}
          <View className='attachment-clear' onClick={() => appStore.clearUploads()}>清除</View>
        </View>}
      {matches.length > 0 &&
        <View className='slash-menu'>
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
        onInput={event => appStore.setDraft(event.detail.value)} />
      <View className='composer-footer'>
        <View className='composer-controls'>
          {onAttach &&
            <Button className='composer-attach' aria-label='添加附件' disabled={!connected || sending} onClick={onAttach}>＋</Button>}
          {onConfigure && <Button className='composer-config' onClick={onConfigure} aria-label='配置模型、思考等级和权限'>
            <View className='composer-model'>{modelText}{effortText ? ` · ${effortText}` : ''}</View>
            {permission && <View className='composer-permission'>{permission}</View>}
          </Button>}
        </View>
        <View className='composer-actions'>
          {snapshot.speechAvailable && !snapshot.subagent &&
            <VoiceInput disabled={!connected || sending || snapshot.transcribing} />}
          <Button className={running ? 'queue-button' : 'send-button'} aria-label={running ? '加入队列' : '发送消息'}
            disabled={!draft.trim() || sending} onClick={send}>{running ? '排队' : '↑'}</Button>
          {running && <Button className='stop-button' aria-label='停止当前回合' onClick={() => appStore.stop()}>■</Button>}
        </View>
      </View>
      {sending && <View className='composer-status' aria-live='polite'>正在提交…</View>}
      {snapshot.transcribing && <View className='composer-status' aria-live='polite'>正在转写…</View>}
    </View>
  </View>
}
