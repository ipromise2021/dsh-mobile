import {useMemo, useState, useSyncExternalStore} from 'react'
import {Button, Image, Input, ScrollView, Text, View} from '@tarojs/components'
import Taro, {useDidShow} from '@tarojs/taro'
import {appStore} from '../../store/instance'
import {usePageLayout} from '../../platform/page-layout'
import AppIcon from '../../components/AppIcon'
import BottomSheet from '../../components/BottomSheet'
import WorkPanels from '../../components/WorkPanels'
import logoMiniapp from '../../assets/logo-miniapp.png'
import type {SessionSummary} from '../../gateway/types'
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

function shortFolder(cwd?: string): string {
  if (!cwd) return ''
  const parts = cwd.split(/[\\/]/).filter(Boolean)
  return parts[parts.length - 1] ?? ''
}

export default function WorkspacePage() {
  const snapshot = useSyncExternalStore(appStore.subscribe, () => appStore.snapshot)
  const [query, setQuery] = useState('')
  const [workspacePicker, setWorkspacePicker] = useState(false)
  const [workTab, setWorkTab] = useState<'schedule' | 'plugins' | null>(null)
  const [menuSession, setMenuSession] = useState<SessionSummary | null>(null)
  const [renameSession, setRenameSession] = useState<SessionSummary | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const layout = usePageLayout(snapshot.fontScale, snapshot.theme)

  useDidShow(() => { appStore.resume() })

  const sessions = useMemo(() => {
    if (snapshot.searchState === 'idle') return snapshot.sessions
    const allowed = new Set(snapshot.searchResultIds)
    return snapshot.sessions.filter(item => allowed.has(item.sessionId))
  }, [snapshot])

  const pinnedSet = useMemo(() => new Set(snapshot.pinnedSessionIds), [snapshot.pinnedSessionIds])
  const workspace = snapshot.workspaces.find(item => item.workspaceId === snapshot.selectedWorkspaceId)
  const sheetOpen = Boolean(workspacePicker || workTab || menuSession || renameSession)

  const openSession = (sessionId: string) => {
    appStore.selectSession(sessionId)
    Taro.navigateTo({url: `/pages/conversation/index?sessionId=${encodeURIComponent(sessionId)}`})
  }

  const clearSearch = () => {
    setQuery('')
    appStore.search('')
  }

  const archiveSession = async (target: SessionSummary) => {
    setMenuSession(null)
    const result = await Taro.showModal({
      title: '归档会话？',
      content: `「${appStore.titleFor(target)}」将从列表隐藏，历史记录会保留。`,
      confirmText: '归档',
    })
    if (result.confirm) appStore.archiveSession(target.sessionId)
  }

  const statusText = snapshot.connected ? '已连接'
    : snapshot.connectionState === 'reconnecting' ? '重连中'
      : snapshot.connectionState === 'connecting' ? '连接中'
        : snapshot.connectionState === 'failed' ? '连接失败' : '未连接'

  const scrollSessionsToTop = () => {
    Taro.createSelectorQuery?.().select('#workspace-session-scroll').node(res => {
      const node = (Array.isArray(res) ? res[0]?.node : res?.node) as Taro.ScrollViewContext | undefined
      node?.scrollTo?.({top: 0, animated: true, duration: 220})
    }).exec()
  }

  return <View className={`workspace-page theme-${snapshot.theme}`} style={layout}>
    <View className='ocean-grid' /><View className='ocean-orb workspace-orb' />
    <View className='ocean-whale' aria-hidden />

    <View className='workspace-topbar'>
      <View className='topbar-brand' onClick={scrollSessionsToTop}>
        <View className='topbar-logo'><Image className='topbar-logo-img' src={logoMiniapp} mode='aspectFit' /></View>
        <View className='topbar-title-group'>
          <View className='topbar-title'>随手鲸Tap<Text className='brand-mini-tag'>mini</Text></View>
          <View className='topbar-status'>
            <Text className={`host-dot ${snapshot.connected ? 'online' : ''}`} />
            <Text className='topbar-gateway'>{snapshot.gatewayName || '个人电脑'}</Text>
            <Text className='topbar-state'>· {statusText}</Text>
          </View>
        </View>
      </View>
      <Button className='nav-circle-button' aria-label='设置'
        onClick={() => Taro.navigateTo({url: '/pages/settings/index'})}>
        <AppIcon name='settings' />
      </Button>
    </View>

    <View className='workspace-body'>
      {!snapshot.connected && appStore.credential &&
        <View className='reconnect-banner'>
          <View className='reconnect-text'>与主机连接已断开</View>
          <Button className='reconnect-btn' onClick={() => void appStore.connectStored()}>重新连接</Button>
        </View>}
      {snapshot.error &&
        <View className='inline-error' onClick={() => appStore.clearError()}>{snapshot.error}</View>}

      <View className='workspace-columns'>
        <View className='workspace-column-left'>
          <View className='glass-card workspace-card' hoverClass='workspace-card-hover' hoverStayTime={120}
            onClick={() => setWorkspacePicker(true)}>
            <View className='workspace-icon-box'><AppIcon name='workspace' /></View>
            <View className='workspace-info'>
              <View className='workspace-label'>当前工作区</View>
              <View className='workspace-title'>{workspace?.title ?? '选择工作区'}</View>
              <View className='workspace-path'>{workspace?.path ?? '点击切换项目目录'}</View>
            </View>
            <AppIcon name='chevronDown' className='chevron-icon' />
          </View>

          <Button className='new-session-button' onClick={() => {
            appStore.startNewSession()
            Taro.navigateTo({url: '/pages/conversation/index'})
          }}>
            <AppIcon name='plus' className='new-session-icon' />
            <Text>新建会话</Text>
          </Button>

          {(snapshot.capabilities.schedule || snapshot.capabilities.plugins) &&
            <View className='quick-tools'>
              {snapshot.capabilities.schedule &&
                <Button className='quick-tool-chip' onClick={() => {
                  setWorkTab('schedule')
                  appStore.requestSchedules()
                }}>
                  <AppIcon name='schedule' className='quick-tool-icon' />
                  <Text>定时任务</Text>
                </Button>}
              {snapshot.capabilities.plugins &&
                <Button className='quick-tool-chip' onClick={() => {
                  setWorkTab('plugins')
                  appStore.requestPlugins()
                }}>
                  <AppIcon name='plugin' className='quick-tool-icon' />
                  <Text>插件管理</Text>
                </Button>}
            </View>}
        </View>

        <View className='workspace-column-right'>
          <View className='section-header'>
            <View className='section-title'>最近会话</View>
            <View className='section-count'>{sessions.length} 个</View>
          </View>

          <View className='search-box'>
            <AppIcon name='search' className='search-icon' />
            <Input className='search-input' value={query} placeholder='搜索会话标题或内容'
              placeholderClass='search-placeholder'
              onInput={event => {setQuery(event.detail.value); appStore.search(event.detail.value)}} />
            {query &&
              <Button className='search-clear' aria-label='清空搜索' onClick={clearSearch}>
                <AppIcon name='close' className='search-clear-icon' />
              </Button>}
          </View>

          <ScrollView id='workspace-session-scroll' enhanced bounces enableBackToTop scrollY={!sheetOpen}
            className='session-scroll'>
            <View className='session-list'>
              {snapshot.searchState === 'searching' && <View className='empty-state'>正在搜索…</View>}
              {snapshot.searchState === 'failed' && <View className='empty-state'>搜索失败，请重试</View>}
              {snapshot.searchState === 'empty' && <View className='empty-state'>没有匹配的会话</View>}
              {sessions.length === 0 && snapshot.searchState === 'idle'
                ? <View className='empty-state'>{snapshot.connected ? '这里还没有会话，点击上方新建开始' : '连接网关后显示会话'}</View>
                : sessions.map(session => {
                  const pinned = pinnedSet.has(session.sessionId)
                  const folder = shortFolder(session.cwd)
                  return <View key={session.sessionId} className={`session-card ${session.running ? 'running' : ''}`}>
                    <View className='session-card-main' hoverClass='session-card-main-hover' hoverStayTime={120}
                      onClick={() => openSession(session.sessionId)}
                      onLongPress={() => setMenuSession(session)}>
                      <View className='session-title-row'>
                        {session.running && <Text className='running-dot' />}
                        {pinned && <AppIcon name='pin' className='pin-badge-icon' />}
                        <View className='session-title'>{appStore.titleFor(session)}</View>
                      </View>
                      <View className='session-meta-row'>
                        <Text className={`session-state ${session.running ? 'running' : ''}`}>
                          {session.running ? '运行中' : relativeTime(session.updatedAt)}
                        </Text>
                        {folder && <Text className='session-folder'>· {folder}</Text>}
                      </View>
                    </View>
                    <Button className='session-more' hoverClass='session-more-hover' hoverStopPropagation hoverStayTime={120}
                      aria-label='会话操作'
                      onClick={event => {event.stopPropagation(); setMenuSession(session)}}>
                      <AppIcon name='more' className='session-more-icon' />
                    </Button>
                  </View>
                })}
            </View>
          </ScrollView>
        </View>
      </View>
    </View>

    {workspacePicker &&
      <BottomSheet onClose={() => setWorkspacePicker(false)} sheetClassName='sheet'>
        <View className='sheet-head'>
          <View className='sheet-title'>切换工作区</View>
          <Button className='sheet-close-pill' onClick={() => setWorkspacePicker(false)}>完成</Button>
        </View>
        <ScrollView scrollY className='workspace-picker-list'>
          {snapshot.workspaces.map(item => <View key={item.workspaceId}
            className={`sheet-row ${item.workspaceId === snapshot.selectedWorkspaceId ? 'selected' : ''}`}
            onClick={() => {appStore.selectWorkspace(item.workspaceId); setWorkspacePicker(false)}}>
            <View className='sheet-row-main'>
              <View className='sheet-row-title'>{item.title}</View>
              <View className='sheet-row-detail'>{item.path}</View>
            </View>
            {item.workspaceId === snapshot.selectedWorkspaceId && <AppIcon name='check' className='check-icon' />}
          </View>)}
          {snapshot.workspaces.length === 0 && <View className='empty-state'>网关尚未返回工作区</View>}
        </ScrollView>
      </BottomSheet>}

    {menuSession &&
      <BottomSheet onClose={() => setMenuSession(null)} sheetClassName='sheet'>
        <View className='sheet-title'>{appStore.titleFor(menuSession)}</View>
        <View className='session-sheet-actions'>
          <Button className='session-sheet-btn' onClick={() => {
            appStore.togglePinned(menuSession.sessionId)
            setMenuSession(null)
          }}>
            <AppIcon name='pin' className='session-sheet-icon' />
            <Text>{pinnedSet.has(menuSession.sessionId) ? '取消置顶' : '置顶会话'}</Text>
          </Button>
          <Button className='session-sheet-btn' onClick={() => {
            setRenameSession(menuSession)
            setRenameValue(appStore.titleFor(menuSession))
            setMenuSession(null)
          }}>
            <AppIcon name='edit' className='session-sheet-icon' />
            <Text>重命名</Text>
          </Button>
          <Button className='session-sheet-btn danger' onClick={() => void archiveSession(menuSession)}>
            <AppIcon name='archive' className='session-sheet-icon' />
            <Text>归档会话</Text>
          </Button>
        </View>
        <Button className='sheet-close' onClick={() => setMenuSession(null)}>取消</Button>
      </BottomSheet>}

    {renameSession &&
      <BottomSheet onClose={() => setRenameSession(null)} sheetClassName='sheet'>
        <View className='sheet-title'>重命名会话</View>
        <Input className='rename-input' value={renameValue} focus placeholder='会话名称'
          placeholderClass='search-placeholder'
          onInput={event => setRenameValue(event.detail.value)} />
        <View className='sheet-actions'>
          <Button className='sheet-close' onClick={() => setRenameSession(null)}>取消</Button>
          <Button className='sheet-close primary' disabled={!renameValue.trim()} onClick={() => {
            if (appStore.renameSession(renameSession.sessionId, renameValue)) setRenameSession(null)
          }}>保存</Button>
        </View>
      </BottomSheet>}

    {workTab &&
      <WorkPanels tab={workTab} snapshot={snapshot} actions={{
        refresh: () => {
          appStore.requestTasks()
          appStore.requestGoal()
          if (snapshot.capabilities.team) appStore.requestTeam()
          if (snapshot.capabilities.subagents) appStore.requestSubagents()
        },
        runSchedule: id => appStore.runSchedule(id),
        togglePlugin: (name, enabled) => appStore.setPluginEnabled(name, enabled),
        editGoal: patch => appStore.editGoal(patch),
        goalAction: action => appStore.goalAction(action),
        createSchedule: draft => appStore.createSchedule(draft),
        editSchedule: (item, draft) => appStore.editSchedule(item, draft),
        deleteSchedule: item => appStore.deleteSchedule(item),
        openSubagent: () => {},
        close: () => setWorkTab(null),
      }} />}
  </View>
}
