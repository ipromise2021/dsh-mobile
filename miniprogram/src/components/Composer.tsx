import {useMemo, useState} from 'react'
import {Button, Textarea, View} from '@tarojs/components'
import {appStore} from '../store/instance'
import {
  activeSlashToken, commandIsImmediate, commandSubmitRequest, commandToDraft, filterCommands,
} from '../domain/slash-menu'
import VoiceInput from './VoiceInput'
import './Composer.scss'

export default function Composer({running, draft}: {running: boolean; draft: string}) {
  const [focused, setFocused] = useState(false)
  const groups = appStore.snapshot.commandGroups
  const token = useMemo(() => activeSlashToken(draft), [draft])
  const matches = useMemo(
    () => token === null ? [] : filterCommands(groups, token),
    [groups, token],
  )

  const send = () => {
    if (!draft.trim()) return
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

  const readyUploads = appStore.snapshot.uploads.filter(draft => draft.status === 'ready')

  return <View className={`composer ${focused ? 'focused' : ''}`}>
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
      placeholder='描述你想要构建的内容，输入 / 使用命令' placeholderClass='composer-placeholder'
      showConfirmBar={false} adjustPosition cursorSpacing={24}
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
      onInput={event => appStore.setDraft(event.detail.value)} />
    <View className='composer-footer'>
      <View className='composer-hint'>
        <VoiceInput disabled={!appStore.snapshot.connected} />
      </View>
      <View className='composer-actions'>
        {running &&
          <View className={`queue-button ${draft.trim() ? 'active' : ''}`}
            onClick={() => { if (draft.trim()) send() }}>排队</View>}
        {running
          ? <View className='stop-button' onClick={() => appStore.stop()}>■</View>
          : <View className={`send-button ${draft.trim() ? 'active' : ''}`}
            onClick={() => { if (draft.trim()) send() }}>↑</View>}
      </View>
    </View>
  </View>
}
