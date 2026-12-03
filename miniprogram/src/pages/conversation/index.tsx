import {useEffect, useMemo, useState, useSyncExternalStore} from 'react'
import {Button, Input, ScrollView, Text, View} from '@tarojs/components'
import Taro, {useDidShow, useRouter} from '@tarojs/taro'
import {appStore} from '../../store/instance'
import MarkdownMessage from '../../components/MarkdownMessage'
import Composer from '../../components/Composer'
import TrajectoryView from '../../components/TrajectoryView'
import SessionConfigSheet from '../../components/SessionConfigSheet'
import FileWorkspace from '../../components/FileWorkspace'
import UploadPicker from '../../components/UploadPicker'
import WorkPanels from '../../components/WorkPanels'
import {ApprovalCard, QuestionCard} from '../../components/InteractionCards'
import {fileKind} from '../../domain/files'
import type {SubagentEntry} from '../../domain/team'
import type {TrajectoryNode} from '../../domain/trajectory'
import {usePageLayout} from '../../platform/page-layout'
import './index.scss'

function elapsedLabel(startedAt: number | null, running: boolean): string {
  if (!running || !startedAt) return ''
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

export default function ConversationPage() {
  const router = useRouter()
  const snapshot = useSyncExternalStore(appStore.subscribe, () => appStore.snapshot)
  const [, setTick] = useState(0)
  const [autoFollow, setAutoFollow] = useState(true)
  const [showConfig, setShowConfig] = useState(false)
  const [showActions, setShowActions] = useState(false)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [scrollTarget, setScrollTarget] = useState('')
  const [showFiles, setShowFiles] = useState(false)
  const [showUpload, setShowUpload] = useState(false)
  const [workTab, setWorkTab] = useState<'tasks' | 'team' | 'schedule' | 'plugins' | null>(null)
  const [trajectoryDetail, setTrajectoryDetail] = useState<TrajectoryNode | null>(null)
  const [teamOrigin, setTeamOrigin] = useState<string | null>(null)
  const layout = usePageLayout(snapshot.fontScale)
  const conversation = appStore.conversation
  const items = conversation.items

  useEffect(() => {
    const sessionId = router.params.sessionId
    if (sessionId && snapshot.selectedSessionId !== sessionId) appStore.selectSession(sessionId)
  }, [])

  useEffect(() => {
    if (!snapshot.running) return
    const timer = setInterval(() => setTick(value => value + 1), 1000)
    return () => clearInterval(timer)
  }, [snapshot.running])

  useDidShow(() => { appStore.resume() })

  const session = useMemo(
    () => snapshot.sessions.find(item => item.sessionId === snapshot.selectedSessionId),
    [snapshot.sessions, snapshot.selectedSessionId],
  )
  const title = snapshot.subagent?.name ?? (session ? appStore.titleFor(session) : '新会话')
  // 新建会话时没有明确会话，不能展示其他会话的待办，避免误批。
  const activeSessionId = snapshot.selectedSessionId
  const readOnly = snapshot.subagent !== null && !snapshot.subagent.resumable
  const questions = activeSessionId && !readOnly
    ? snapshot.pendingQuestions.filter(item => item.sessionId === activeSessionId) : []
  const approvals = activeSessionId && !readOnly
    ? snapshot.pendingApprovals.filter(item => item.sessionId === activeSessionId) : []
  const elapsed = elapsedLabel(conversation.activeTurnStartedAt, snapshot.running)

  const openTeam = () => {
    setShowActions(false)
    setWorkTab('team')
    if (snapshot.capabilities.team) appStore.requestTeam()
    if (snapshot.capabilities.subagents) appStore.requestSubagents()
  }

  const openSubagent = (entry: SubagentEntry) => {
    if (!activeSessionId || !appStore.selectSubagent(entry)) return
    setTeamOrigin(activeSessionId)
    setWorkTab(null)
    setAutoFollow(true)
    setScrollTarget('')
  }

  const back = () => {
    if (!teamOrigin) { void Taro.navigateBack(); return }
    appStore.selectSession(teamOrigin)
    setTeamOrigin(null)
    setAutoFollow(true)
    setScrollTarget('')
    openTeam()
  }

  const jumpToItem = (itemId: string) => {
    appStore.setViewMode('conversation')
    setAutoFollow(false)
    setHighlight(itemId)
    setScrollTarget(`item-${itemId}`)
    setTimeout(() => setHighlight(null), 2400)
  }

  const resync = () => {
    if (!snapshot.selectedSessionId) return
    appStore.resyncSession(snapshot.selectedSessionId)
  }

  const renameCurrent = async () => {
    if (!snapshot.selectedSessionId) return
    // showModal 的 editable 能力在部分基础库/类型定义中缺失，这里用自定义输入弹层。
    setRenameOpen(true)
    setRenameValue(title)
    setShowActions(false)
  }

  const archiveCurrent = async () => {
    if (!snapshot.selectedSessionId) return
    const result = await Taro.showModal({
      title: '归档会话？', content: '会话将从列表隐藏，历史记录会保留。',
      confirmText: '归档',
    })
    if (result.confirm && appStore.archiveSession(snapshot.selectedSessionId)) {
      Taro.navigateBack()
    }
    setShowActions(false)
  }

  return <View className={`conversation-page theme-${snapshot.theme}`} style={layout}>
    <View className='conversation-header'>
      <Button className='back-button' aria-label={teamOrigin ? '返回团队' : '返回'} onClick={back}>‹</Button>
      <View className='header-title'>
        <View className='conversation-title'>{title}</View>
        <View className='conversation-status'>
          {snapshot.running
            ? <><Text className='running-dot' /> 深度求索中 {elapsed && <Text className='elapsed'>{elapsed}</Text>}</>
            : snapshot.connected ? '已连接' : '未连接'}
        </View>
      </View>
      {!snapshot.subagent &&
        <Button className='header-more' aria-label='会话操作' onClick={() => setShowActions(true)}>⋯</Button>}
    </View>

    <View className='view-switch'>
      <Button className={`view-tab ${snapshot.viewMode === 'conversation' ? 'active' : ''}`}
        onClick={() => appStore.setViewMode('conversation')}>对话</Button>
      <Button className={`view-tab ${snapshot.viewMode === 'trajectory' ? 'active' : ''}`}
        onClick={() => appStore.setViewMode('trajectory')}>轨迹</Button>
    </View>

    <ScrollView scrollY className='conversation-scroll'
      scrollIntoView={scrollTarget || (autoFollow && snapshot.viewMode === 'conversation' && items.length > 0 ? 'message-end' : '')}
      scrollWithAnimation
      onScroll={event => {
        const {scrollTop, scrollHeight} = event.detail
        setAutoFollow(scrollHeight - scrollTop < 900)
        if (scrollTarget) setScrollTarget('')
      }}>
      <View className='conversation-content'>
        {snapshot.viewMode === 'trajectory'
          ? <TrajectoryView groups={snapshot.trajectoryGroups} summary={snapshot.trajectory}
            onSelectNode={setTrajectoryDetail} />
          : <>
            {conversation.hasMore &&
              <Button className='load-older' onClick={() => appStore.loadOlder()}>
                {conversation.loadingOlder ? '加载中…' : '加载更早的消息'}
              </Button>}

            {items.length === 0
              ? <View className='conversation-empty'>
                <View className='empty-title'>{readOnly ? '暂无对话记录' : '开始一段新的对话'}</View>
                {!readOnly && <View className='empty-text'>在下方描述你想构建的内容，Agent 会在你的工作区中执行。</View>}
              </View>
              : items.map(item => {
                const isHighlighted = highlight === item.id
                if (item.kind === 'user') {
                  return <View key={item.id} id={`item-${item.id}`}
                    className={`message user-message ${isHighlighted ? 'highlight' : ''}`}>
                    <View className='bubble user-bubble'><MarkdownMessage text={item.text} /></View>
                  </View>
                }
                if (item.kind === 'tool' || item.kind === 'status') {
                  return <View key={item.id} id={`item-${item.id}`}
                    className={`tool-row ${item.isError ? 'tool-error' : ''} ${isHighlighted ? 'highlight' : ''}`}>
                    <Text className='tool-badge'>{item.title}</Text>
                    {item.text ? <Text className='tool-text'>{item.text}</Text> : null}
                  </View>
                }
                if (item.kind === 'reasoning') {
                  return <View key={item.id} id={`item-${item.id}`}
                    className={`reasoning-row ${isHighlighted ? 'highlight' : ''}`}>
                    <View className='reasoning-title'>思考</View>
                    <View className='reasoning-text'>{item.text}</View>
                  </View>
                }
                return <View key={item.id} id={`item-${item.id}`}
                  className={`message assistant-message ${isHighlighted ? 'highlight' : ''}`}>
                  <View className='assistant-label'>DeepSeek{item.streaming ? ' · 生成中' : ''}</View>
                  <View className='bubble assistant-bubble'><MarkdownMessage text={item.text} /></View>
                </View>
              })}

            {questions.map(request => <QuestionCard key={request.rpcId} request={request} />)}
            {approvals.map(request => <ApprovalCard key={request.rpcId} request={request} />)}
          </>}

        {conversation.streamError &&
          <View className='inline-error' onClick={resync}>
            输出流已重置：{conversation.streamError}。点击重新同步。
          </View>}
        <View id='message-end' className='message-end' />
      </View>
    </ScrollView>

    {readOnly
      ? <View className='read-only-conversation'>此子会话仅供查看。</View>
      : <Composer snapshot={snapshot}
        onAttach={activeSessionId && !snapshot.subagent && snapshot.capabilities.files ? () => setShowUpload(true) : undefined}
        onConfigure={activeSessionId && !snapshot.subagent ? () => setShowConfig(true) : undefined} />}

    {trajectoryDetail && <View className='sheet-mask' onClick={() => setTrajectoryDetail(null)}>
      <View className='sheet-surface action-sheet' onClick={event => event.stopPropagation()}>
        <View className='sheet-handle' />
        <View className='sheet-title'>{trajectoryDetail.title}</View>
        <ScrollView scrollY className='action-scroll'>
          <View className={`trajectory-detail-status ${trajectoryDetail.isError ? 'failed' : ''}`}>
            {trajectoryDetail.isError ? '执行失败' : '事件详情'}
          </View>
          <MarkdownMessage text={trajectoryDetail.text || '此事件没有附带内容。'} />
        </ScrollView>
        <View className='sheet-actions'>
          <Button className='sheet-close' onClick={() => setTrajectoryDetail(null)}>完成</Button>
          <Button className='sheet-close' onClick={() => {
            setTrajectoryDetail(null)
            jumpToItem(trajectoryDetail.itemId)
          }}>在对话中定位</Button>
        </View>
      </View>
    </View>}

    {showUpload && <UploadPicker onClose={() => setShowUpload(false)} />}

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
        openSubagent,
        close: () => setWorkTab(null),
      }} />}

    {showFiles &&
      <FileWorkspace snapshot={snapshot} actions={{
        openDirectory: path => appStore.listFiles(path),
        openFile: async path => {
          const result = await appStore.downloadFile(path)
          if (!result) return
          if (result.kind === 'text') {
            Taro.showModal({title: path.split('/').pop() ?? path, content: result.preview,
              showCancel: false, confirmText: '关闭'})
            return
          }
          try {
            if (fileKind(path) === 'image') await Taro.previewImage({urls: [result.path]})
            else await Taro.openDocument({filePath: result.path, showMenu: true})
          } catch {
            Taro.showToast({title: '该文件类型暂不支持预览', icon: 'none'})
          }
        },
        openDiff: index => appStore.openChangesDiff(index),
        closeDiff: () => appStore.closeDiff(),
        close: () => { appStore.closeDiff(); setShowFiles(false) },
      }} />}

    {showConfig &&
      <SessionConfigSheet snapshot={snapshot} actions={{
        selectModel: (provider, model, effort) => appStore.selectModel(provider, model, effort),
        selectPermission: value => appStore.selectPermission(value),
        close: () => setShowConfig(false),
      }} />}

    {renameOpen && <View className='sheet-mask' onClick={() => setRenameOpen(false)}>
      <View className='sheet-surface action-sheet' onClick={event => event.stopPropagation()}>
        <View className='sheet-handle' />
        <View className='sheet-title'>重命名会话</View>
        <Input className='rename-input' value={renameValue} focus
          placeholder='会话名称' placeholderClass='custom-placeholder'
          onInput={event => setRenameValue(event.detail.value)} />
        <View className='sheet-actions'>
          <Button className='sheet-close' onClick={() => setRenameOpen(false)}>取消</Button>
          <Button className='sheet-close primary' disabled={!renameValue.trim()} onClick={() => {
            if (activeSessionId && appStore.renameSession(activeSessionId, renameValue)) setRenameOpen(false)
          }}>保存</Button>
        </View>
      </View>
    </View>}

    {showActions && <View className='sheet-mask' onClick={() => setShowActions(false)}>
      <View className='sheet-surface action-sheet' onClick={event => event.stopPropagation()}>
        <View className='sheet-handle' />
        <View className='sheet-title'>{title}</View>
        <ScrollView scrollY className='action-scroll'>
          {activeSessionId && <>
            <Button className='action-row' onClick={() => {
              setShowActions(false); setShowFiles(true); appStore.listFiles()
            }}>工作区文件</Button>
            <Button className='action-row' onClick={() => {
              setShowActions(false); setWorkTab('tasks'); appStore.requestTasks(); appStore.requestGoal()
            }}>任务与目标</Button>
            {(snapshot.capabilities.team || snapshot.capabilities.subagents) &&
              <Button className='action-row' onClick={openTeam}>{snapshot.capabilities.team ? 'Agent 团队' : '子会话'}</Button>}
            <Button className='action-row' onClick={() => {
              if (appStore.togglePinned(activeSessionId)) setShowActions(false)
            }}>置顶 / 取消置顶</Button>
            <Button className='action-row' onClick={renameCurrent}>重命名</Button>
            <Button className='action-row danger' onClick={archiveCurrent}>归档会话</Button>
          </>}
          {snapshot.capabilities.schedule &&
            <Button className='action-row' onClick={() => {
              setShowActions(false); setWorkTab('schedule'); appStore.requestSchedules()
            }}>定时任务</Button>}
          {snapshot.capabilities.plugins &&
            <Button className='action-row' onClick={() => {
              setShowActions(false); setWorkTab('plugins'); appStore.requestPlugins()
            }}>插件</Button>}
        </ScrollView>
        <Button className='sheet-close' onClick={() => setShowActions(false)}>取消</Button>
      </View>
    </View>}
  </View>
}
