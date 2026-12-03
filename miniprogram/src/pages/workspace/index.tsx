import {useMemo, useState, useSyncExternalStore} from 'react'
import {Button, Input, ScrollView, Text, View} from '@tarojs/components'
import Taro, {useDidShow} from '@tarojs/taro'
import {appStore} from '../../store/instance'
import {usePageLayout} from '../../platform/page-layout'
import './index.scss'

function relativeTime(updatedAt: number): string {
  const milliseconds = updatedAt > 1e11 ? updatedAt : updatedAt * 1000
  const diff = Date.now() - milliseconds
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return new Date(milliseconds).toLocaleDateString('zh-CN')
}

export default function WorkspacePage() {
  const snapshot = useSyncExternalStore(appStore.subscribe, () => appStore.snapshot)
  const [query, setQuery] = useState('')
  const [workspacePicker, setWorkspacePicker] = useState(false)
  const layout = usePageLayout(snapshot.fontScale)

  useDidShow(() => { appStore.resume() })

  const sessions = useMemo(() => {
    if (snapshot.searchState === 'idle') return snapshot.sessions
    const allowed = new Set(snapshot.searchResultIds)
    return snapshot.sessions.filter(item => allowed.has(item.sessionId))
  }, [snapshot])
  const workspace = snapshot.workspaces.find(item => item.workspaceId === snapshot.selectedWorkspaceId)

  const openSession = (sessionId: string) => {
    appStore.selectSession(sessionId)
    Taro.navigateTo({url: `/pages/conversation/index?sessionId=${encodeURIComponent(sessionId)}`})
  }

  const statusText = snapshot.connected ? '已连接'
    : snapshot.connectionState === 'reconnecting' ? '重新连接中'
      : snapshot.connectionState === 'connecting' ? '连接中'
        : snapshot.connectionState === 'failed' ? '连接失败' : '未连接'

  return <View className={`workspace-page theme-${snapshot.theme}`} style={layout}>
    <View className='ocean-grid' /><View className='ocean-orb workspace-orb' />
    <View className='ocean-whale' aria-hidden />
    <ScrollView scrollY className='workspace-scroll'>
      <View className='workspace-content'>
        <View className='workspace-header'>
          <View className='brand-row'>
            <View className='brand-name'>whaleness <Text>HARNESS</Text></View>
            <View className='header-actions'>
              <Button className='icon-button' aria-label='设置' onClick={() => Taro.navigateTo({url: '/pages/settings/index'})}>⚙</Button>
            </View>
          </View>
          <View className='host-pill'>
            <Text className={`host-dot ${snapshot.connected ? 'online' : ''}`} />
            {snapshot.gatewayName || snapshot.connectionState}
            <Text className='host-status'>{statusText}</Text>
          </View>
        </View>

        <View className='hero'>
          <View className='hero-title'>探索未至之境</View>
        </View>

        <View className='workspace-columns'>
        <View className='workspace-column-left'>
        <View className='glass-card workspace-card' onClick={() => setWorkspacePicker(true)}>
          <View className='workspace-icon'>▣</View>
          <View className='workspace-info'>
            <View className='workspace-title'>{workspace?.title ?? '选择工作区'}</View>
            <View className='workspace-path'>{workspace?.path ?? '尚未选择项目目录'}</View>
          </View>
          <Text className={`host-dot ${snapshot.connected ? 'online' : ''}`} />
          <Text className='chevron'>⌄</Text>
        </View>

        <Button className='new-session-button' onClick={() => {
          appStore.startNewSession()
          Taro.navigateTo({url: '/pages/conversation/index'})
        }}>
          <Text className='plus'>＋</Text> 新建会话
        </Button>

        </View>
        <View className='workspace-column-right'>
        <View className='section-header'>
          <View className='section-title'>最近会话</View>
          <View className={`section-status ${snapshot.connected ? 'online' : ''}`}>{statusText}</View>
        </View>

        <View className='search-box'>
          <Text className='search-icon'>⌕</Text>
          <Input className='search-input' value={query} placeholder='搜索会话内容' placeholderClass='search-placeholder'
            onInput={event => {setQuery(event.detail.value); appStore.search(event.detail.value)}} />
        </View>

        {snapshot.searchState === 'searching' && <View className='empty-state'>正在搜索…</View>}
        {snapshot.searchState === 'failed' && <View className='empty-state'>搜索失败，请重试</View>}
        {snapshot.searchState === 'empty' && <View className='empty-state'>没有匹配的会话</View>}
        {sessions.length === 0 && snapshot.searchState === 'idle'
          ? <View className='empty-state'>{snapshot.connected ? '这里还没有会话' : '连接网关后显示会话'}</View>
          : sessions.map(session => <View key={session.sessionId} className='session-row'
            onClick={() => openSession(session.sessionId)}>
            <View className='session-main'>
              <View className='session-title'>
                {session.running && <Text className='running-dot' />}
                {appStore.titleFor(session)}
              </View>
              <View className='session-id'>{session.sessionId}</View>
            </View>
            <View className='session-time'>{relativeTime(session.updatedAt)}</View>
          </View>)}

        {!snapshot.connected && appStore.credential &&
          <Button className='retry-button' onClick={() => void appStore.connectStored()}>重新连接</Button>}
        {snapshot.error && <View className='inline-error' onClick={() => appStore.clearError()}>{snapshot.error}</View>}
        </View>
        </View>
      </View>
    </ScrollView>

    {workspacePicker && <View className='sheet-mask' onClick={() => setWorkspacePicker(false)}>
      <View className='sheet sheet-surface' onClick={event => event.stopPropagation()}>
        <View className='sheet-handle' />
        <View className='sheet-title'>切换工作区</View>
        <ScrollView scrollY className='workspace-picker-list'>
          {snapshot.workspaces.map(item => <View key={item.workspaceId}
            className={`sheet-row ${item.workspaceId === snapshot.selectedWorkspaceId ? 'selected' : ''}`}
            onClick={() => {appStore.selectWorkspace(item.workspaceId); setWorkspacePicker(false)}}>
            <View>
              <View className='sheet-row-title'>{item.title}</View>
              <View className='sheet-row-detail'>{item.path}</View>
            </View>
            {item.workspaceId === snapshot.selectedWorkspaceId && <Text className='check'>✓</Text>}
          </View>)}
          {snapshot.workspaces.length === 0 && <View className='empty-state'>网关尚未返回工作区</View>}
        </ScrollView>
        <Button className='sheet-close' onClick={() => setWorkspacePicker(false)}>关闭</Button>
      </View>
    </View>}
  </View>
}
