import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react'
import {Button, Image, Input, ScrollView, Text, View} from '@tarojs/components'
import Taro, {useDidShow, useResize, useRouter} from '@tarojs/taro'
import {appStore} from '../../store/instance'
import AppIcon from '../../components/AppIcon'
import BottomSheet from '../../components/BottomSheet'
import MarkdownMessage from '../../components/MarkdownMessage'
import Composer from '../../components/Composer'
import TrajectoryView from '../../components/TrajectoryView'
import SessionConfigSheet, {type ConfigSheetMode} from '../../components/SessionConfigSheet'
import FileWorkspace from '../../components/FileWorkspace'
import WorkPanels from '../../components/WorkPanels'
import {ApprovalCard, QuestionCard} from '../../components/InteractionCards'
import logoMiniapp from '../../assets/logo-miniapp.png'
import {pickAndUploadAttachments} from '../../platform/upload'
import {fileKind} from '../../domain/files'
import {presetDisplayName} from '../../domain/session-config'
import {taskProgress} from '../../domain/session-tasks'
import type {SubagentEntry} from '../../domain/team'
import type {TrajectoryNode} from '../../domain/trajectory'
import {usePageLayout} from '../../platform/page-layout'
import './index.scss'

function elapsedLabel(startedAt: number | null, running: boolean): string {
  if (!running || !startedAt) return ''
  const seconds = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
  return seconds < 60 ? `${seconds} 秒` : `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`
}

function copyText(data: string, toast = '已复制到剪贴板') {
  void Taro.setClipboardData({
    data,
    success: () => { void Taro.showToast({title: toast, icon: 'none'}) },
  })
}

export default function ConversationPage() {
  const router = useRouter()
  const snapshot = useSyncExternalStore(appStore.subscribe, () => appStore.snapshot)
  const [, setTick] = useState(0)
  const [autoFollow, setAutoFollow] = useState(true)
  const [configMode, setConfigMode] = useState<ConfigSheetMode | null>(null)
  const [showActions, setShowActions] = useState(false)
  const [highlight, setHighlight] = useState<string | null>(null)
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameValue, setRenameValue] = useState('')
  const [showFiles, setShowFiles] = useState(false)
  const [workTab, setWorkTab] = useState<'tasks' | 'team' | 'schedule' | 'plugins' | null>(null)
  const [trajectoryDetail, setTrajectoryDetail] = useState<TrajectoryNode | null>(null)
  const [toolDetail, setToolDetail] = useState<{title: string; text: string; isError?: boolean} | null>(null)
  const [textPreview, setTextPreview] = useState<{title: string; content: string} | null>(null)
  const [expandedReasoning, setExpandedReasoning] = useState<Record<string, boolean>>({})
  const [teamOrigin, setTeamOrigin] = useState<string | null>(null)
  const autoFollowRef = useRef(true)
  const userTouchingRef = useRef(false)
  const viewportHeightRef = useRef(640)
  const scrollHeightRef = useRef(0)
  const layout = usePageLayout(snapshot.fontScale, snapshot.theme)
  const conversation = appStore.conversation
  const items = conversation.items

  const measureViewport = () => {
    Taro.createSelectorQuery?.().select('#conversation-scroll').boundingClientRect(rect => {
      const box = Array.isArray(rect) ? rect[0] : rect
      if (box && box.height > 0) viewportHeightRef.current = box.height
    }).exec()
  }

  const withScrollNode = (fn: (node: Taro.ScrollViewContext) => void) => {
    Taro.createSelectorQuery?.().select('#conversation-scroll').node(res => {
      const node = (Array.isArray(res) ? res[0]?.node : res?.node) as Taro.ScrollViewContext | undefined
      if (node) fn(node)
    }).exec()
  }

  const scrollToEndImperative = (animated: boolean) => {
    const query = Taro.createSelectorQuery?.()
    if (!query) return
    query
      .select('#conversation-scroll').boundingClientRect()
      .select('#conversation-content').boundingClientRect()
      .select('#conversation-scroll').node()
      .exec(res => {
        const scrollRect = res?.[0] as {height?: number} | undefined
        const contentRect = res?.[1] as {height?: number} | undefined
        const node = (res?.[2] as {node?: Taro.ScrollViewContext} | undefined)?.node
        const vh = scrollRect?.height && scrollRect.height > 0 ? scrollRect.height : viewportHeightRef.current
        const ch = contentRect?.height && contentRect.height > 0 ? contentRect.height : scrollHeightRef.current
        viewportHeightRef.current = vh
        if (ch > 0) scrollHeightRef.current = ch
        if (!node?.scrollTo || ch <= vh) return
        const targetTop = Math.max(0, ch - vh)
        node.scrollTo({top: targetTop, animated, duration: animated ? 220 : 0})
      })
  }

  useEffect(() => {
    const sessionId = router.params.sessionId
    if (sessionId && snapshot.selectedSessionId !== sessionId) appStore.selectSession(sessionId)
    const timer = setTimeout(measureViewport, 60)
    return () => { clearTimeout(timer) }
  }, [])

  useResize(() => { measureViewport() })

  useEffect(() => {
    if (!snapshot.running) return
    const timer = setInterval(() => setTick(value => value + 1), 1000)
    return () => clearInterval(timer)
  }, [snapshot.running])

  useEffect(() => {
    if (snapshot.viewMode !== 'conversation' || items.length === 0) return
    if (autoFollowRef.current && !userTouchingRef.current) {
      const timer = setTimeout(() => scrollToEndImperative(false), 32)
      return () => clearTimeout(timer)
    }
  }, [snapshot.conversationRevision, snapshot.selectedSessionId, snapshot.viewMode, items.length])

  useDidShow(() => { appStore.resume() })

  const session = useMemo(
    () => snapshot.sessions.find(item => item.sessionId === snapshot.selectedSessionId),
    [snapshot.sessions, snapshot.selectedSessionId],
  )
  const workspace = useMemo(
    () => snapshot.workspaces.find(item => item.workspaceId === snapshot.selectedWorkspaceId),
    [snapshot.workspaces, snapshot.selectedWorkspaceId],
  )
  const title = snapshot.subagent?.name ?? (session ? appStore.titleFor(session) : '新会话')
  // 新建会话时没有明确会话，不能展示其他会话的待办，避免误批。
  const activeSessionId = snapshot.selectedSessionId
  const readOnly = snapshot.subagent !== null && !snapshot.subagent.resumable
  const questions = activeSessionId && !readOnly
    ? snapshot.pendingQuestions.filter(item => item.sessionId === activeSessionId) : []
  const approvals = activeSessionId && !readOnly
    ? snapshot.pendingApprovals.filter(item => item.sessionId === activeSessionId) : []
  const pendingInteractionCount = questions.length + approvals.length
  const elapsed = elapsedLabel(conversation.activeTurnStartedAt, snapshot.running)
  const pinned = activeSessionId ? snapshot.pinnedSessionIds.includes(activeSessionId) : false
  const progress = taskProgress(snapshot.tasks)
  const changesCount = snapshot.changes?.total ?? 0
  const sheetOpen = Boolean(
    configMode || showActions || renameOpen || showFiles
    || workTab || trajectoryDetail || toolDetail || textPreview,
  )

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
    autoFollowRef.current = true
    setAutoFollow(true)
  }

  const back = () => {
    if (!teamOrigin) { void Taro.navigateBack(); return }
    appStore.selectSession(teamOrigin)
    setTeamOrigin(null)
    autoFollowRef.current = true
    setAutoFollow(true)
    openTeam()
  }

  const scrollToTop = () => {
    withScrollNode(node => {
      node.scrollTo?.({top: 0, animated: true, duration: 220})
    })
  }

  const scrollToBottom = () => {
    appStore.setViewMode('conversation')
    autoFollowRef.current = true
    setAutoFollow(true)
    setTimeout(() => scrollToEndImperative(true), 24)
  }

  const jumpToItem = (itemId: string) => {
    appStore.setViewMode('conversation')
    autoFollowRef.current = false
    setAutoFollow(false)
    setHighlight(itemId)
    setTimeout(() => {
      withScrollNode(node => node.scrollIntoView?.(`#item-${itemId}`))
    }, 32)
    setTimeout(() => setHighlight(null), 2400)
  }

  const resync = () => {
    if (!snapshot.selectedSessionId) return
    appStore.resyncSession(snapshot.selectedSessionId)
  }

  const renameCurrent = () => {
    if (!snapshot.selectedSessionId) return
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

  const toggleReasoning = (id: string) => {
    setExpandedReasoning(current => ({...current, [id]: !current[id]}))
  }

  const presetLabel = presetDisplayName(snapshot.sessionPreset.agentPreset, snapshot.presets)
  const canOpenPreset = Boolean(presetLabel && (snapshot.sessionPreset.canSelect || (snapshot.presets?.items.length ?? 0) > 0))

  return <View className={`conversation-page theme-${snapshot.theme}`} style={layout}>
    <View className='conversation-header'>
      <Button className='nav-circle-button' aria-label={teamOrigin ? '返回团队' : '返回'} onClick={back}>
        <AppIcon name='back' />
      </Button>
      <View className='header-title'>
        <View className='conversation-title' onClick={scrollToTop}>{title}</View>
        <View className='conversation-status'>
          <View className='status-conn' onClick={scrollToTop}>
            {snapshot.running
              ? <><Text className='running-dot' /> <Text>思考执行中</Text> {elapsed && <Text className='elapsed'>{elapsed}</Text>}</>
              : <><Text className={`status-dot-sm ${snapshot.connected ? 'online' : ''}`} />
                <Text>{snapshot.connected ? '已连接' : '未连接'}</Text></>}
          </View>
          {presetLabel && (
            canOpenPreset
              ? <View
                  className={`header-preset ${snapshot.sessionPreset.canSelect ? 'interactive' : 'inspectable'}`}
                  onClick={event => {
                    event.stopPropagation()
                    setConfigMode('preset')
                  }}>
                  <Text className='header-preset-sep'>·</Text>
                  <Text className='header-preset-text'>
                    {snapshot.sessionPreset.saving ? '切换中…' : presetLabel}
                  </Text>
                  {snapshot.sessionPreset.canSelect &&
                    <AppIcon name='chevronDown' className='header-preset-arrow' />}
                </View>
              : <View className='header-preset'>
                  <Text className='header-preset-sep'>·</Text>
                  <Text className='header-preset-text'>{presetLabel}</Text>
                </View>
          )}
        </View>
      </View>
      {!snapshot.subagent &&
        <Button className='nav-circle-button' aria-label='更多操作' onClick={() => setShowActions(true)}>
          <AppIcon name='more' />
        </Button>}
    </View>

    <View className='conversation-toolbar'>
      <View className='view-switch'>
        <Button className={`view-tab ${snapshot.viewMode === 'conversation' ? 'active' : ''}`}
          onClick={() => appStore.setViewMode('conversation')}>对话</Button>
        <Button className={`view-tab ${snapshot.viewMode === 'trajectory' ? 'active' : ''}`}
          onClick={() => appStore.setViewMode('trajectory')}>轨迹</Button>
      </View>

      {activeSessionId && !snapshot.subagent &&
        <ScrollView scrollX className='toolbar-chips-scroll'>
          <View className='toolbar-chips'>
            {snapshot.canBrowseFiles && <Button className={`toolbar-chip ${changesCount > 0 ? 'accent' : ''}`} onClick={() => {
              setShowFiles(true); appStore.listFiles()
            }}>
              <AppIcon name='files' className='toolbar-chip-icon' />
              <Text>文件{changesCount > 0 ? ` · ${changesCount}改` : ''}</Text>
            </Button>}
            <Button className='toolbar-chip' onClick={() => {
              setWorkTab('tasks'); appStore.requestTasks(); appStore.requestGoal()
            }}>
              <AppIcon name='tasks' className='toolbar-chip-icon' />
              <Text>{progress.total > 0 ? `任务 ${progress.done}/${progress.total}` : '任务'}</Text>
            </Button>
            {(snapshot.capabilities.team || snapshot.capabilities.subagents) &&
              <Button className='toolbar-chip' onClick={openTeam}>
                <AppIcon name='team' className='toolbar-chip-icon' />
                <Text>{snapshot.capabilities.team ? '团队' : '子会话'}</Text>
              </Button>}
          </View>
        </ScrollView>}
    </View>

    <View className='conversation-body'>
    <ScrollView id='conversation-scroll' enhanced bounces scrollAnchoring enableBackToTop scrollY={!sheetOpen}
      className='conversation-scroll'
      onTouchStart={() => { userTouchingRef.current = true }}
      onTouchEnd={() => { userTouchingRef.current = false }}
      onTouchCancel={() => { userTouchingRef.current = false }}
      onScroll={event => {
        const {scrollTop, scrollHeight} = event.detail
        scrollHeightRef.current = scrollHeight
        const vh = viewportHeightRef.current
        const nearBottom = scrollHeight <= vh || (scrollHeight - scrollTop - vh) < 140
        autoFollowRef.current = nearBottom
        setAutoFollow(prev => (prev === nearBottom ? prev : nearBottom))
      }}>
      <View id='conversation-content' className='conversation-content'>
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
                <View className='empty-badge'><Image className='empty-logo-img' src={logoMiniapp} mode='aspectFit' /></View>
                <View className='empty-title'>{readOnly ? '暂无对话记录' : '随时下达下一步指令'}</View>
                {!readOnly && <View className='empty-text'>
                  {snapshot.speechAvailable
                    ? '可直接提问、输入 / 触发技能，或按住右下角麦克风语音输入。'
                    : '可直接提问，或输入 / 触发技能与命令。'}
                </View>}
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
                    className={`tool-row ${item.isError ? 'tool-error' : ''} ${isHighlighted ? 'highlight' : ''}`}
                    onClick={() => setToolDetail({title: item.title, text: item.text || '无附带输出内容', isError: item.isError})}>
                    <AppIcon name='tool' className='tool-icon' />
                    <Text className='tool-badge'>{item.title}</Text>
                    {item.text ? <Text className='tool-text'>{item.text}</Text> : null}
                    <AppIcon name='chevronRight' className='tool-chevron' />
                  </View>
                }
                if (item.kind === 'reasoning') {
                  const open = Boolean(expandedReasoning[item.id])
                  return <View key={item.id} id={`item-${item.id}`}
                    className={`reasoning-card ${open ? 'open' : ''} ${isHighlighted ? 'highlight' : ''}`}
                    onClick={() => toggleReasoning(item.id)}>
                    <View className='reasoning-head'>
                      <AppIcon name='think' className='reasoning-icon' />
                      <Text className='reasoning-title'>思考过程</Text>
                      <Text className='reasoning-count'>{item.text.length} 字</Text>
                      <AppIcon name={open ? 'chevronDown' : 'chevronRight'} className='reasoning-chevron' />
                    </View>
                    {open
                      ? <View className='reasoning-text'>{item.text}</View>
                      : <View className='reasoning-preview'>{item.text}</View>}
                  </View>
                }
                return <View key={item.id} id={`item-${item.id}`}
                  className={`message assistant-message ${isHighlighted ? 'highlight' : ''}`}>
                  <View className='assistant-header'>
                    <View className='assistant-label'>
                      <Text className='assistant-name'>DeepSeek</Text>
                      {item.streaming && <Text className='assistant-streaming'>生成中…</Text>}
                    </View>
                    {!item.streaming && item.text &&
                      <Button className='assistant-copy' onClick={() => copyText(item.text, '已复制回复')}>
                        <AppIcon name='copy' className='assistant-copy-icon' />
                        <Text>复制</Text>
                      </Button>}
                  </View>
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

    <View className={`floating-controls ${snapshot.viewMode === 'conversation' && !autoFollow && items.length > 0 ? 'visible' : ''}`}>
      {pendingInteractionCount > 0 &&
        <Button className='pending-pill' onClick={scrollToBottom}>
          <Text className='pending-pill-dot' />
          <Text>{pendingInteractionCount} 项待确认 · 点击处理</Text>
        </Button>}
      <Button className='scroll-bottom-btn' aria-label='回到底部' onClick={scrollToBottom}>
        <AppIcon name='arrowDown' className='scroll-bottom-icon' />
      </Button>
    </View>
    </View>

    {/* 审批与提问可能出现在长输出之后：吸底提醒不依赖滚动位置，避免用户错过。 */}
    {pendingInteractionCount > 0 && activeSessionId && !readOnly &&
      <View className='pending-bar'>
        <View className='pending-bar-dot' />
        <View className='pending-bar-text'>
          {approvals.length > 0 ? `${approvals.length} 项等待审批` : ''}
          {approvals.length > 0 && questions.length > 0 ? '，' : ''}
          {questions.length > 0 ? `${questions.length} 个问题待回答` : ''}
        </View>
        <Button className='pending-bar-action' onClick={scrollToBottom}>去处理</Button>
      </View>}

    {readOnly
      ? <View className='read-only-conversation'>此子会话仅供查看。</View>
      : <Composer snapshot={snapshot}
        workspacePath={session?.cwd ?? workspace?.path}
        workspaceTitle={workspace?.title}
        onOpenFiles={activeSessionId && !snapshot.subagent && snapshot.canBrowseFiles ? () => { setShowFiles(true); appStore.listFiles() } : undefined}
        onAttach={activeSessionId && !snapshot.subagent && snapshot.capabilities.files ? () => { void pickAndUploadAttachments() } : undefined}
        onConfigureModel={activeSessionId && !snapshot.subagent && snapshot.canSelectModel ? () => setConfigMode('model') : undefined}
        onConfigurePermission={activeSessionId && !snapshot.subagent ? () => setConfigMode('permission') : undefined} />}

    {toolDetail &&
      <BottomSheet onClose={() => setToolDetail(null)} sheetClassName='action-sheet'>
        <View className='sheet-head'>
          <View className='sheet-title'>{toolDetail.title}</View>
          <Button className='sheet-close-pill' onClick={() => copyText(toolDetail.text)}>复制内容</Button>
        </View>
        <ScrollView scrollY className='action-scroll'>
          <View className={`trajectory-detail-status ${toolDetail.isError ? 'failed' : ''}`}>
            {toolDetail.isError ? '执行失败' : '工具详情'}
          </View>
          <View className='tool-detail-body'><Text userSelect>{toolDetail.text}</Text></View>
        </ScrollView>
        <Button className='sheet-close' onClick={() => setToolDetail(null)}>关闭</Button>
      </BottomSheet>}

    {textPreview &&
      <BottomSheet onClose={() => setTextPreview(null)} sheetClassName='action-sheet'>
        <View className='sheet-head'>
          <View className='sheet-title'>{textPreview.title}</View>
          <Button className='sheet-close-pill' onClick={() => copyText(textPreview.content)}>复制全文</Button>
        </View>
        <ScrollView scrollY scrollX className='action-scroll preview-scroll'>
          <Text className='preview-code' userSelect>{textPreview.content}</Text>
        </ScrollView>
        <Button className='sheet-close' onClick={() => setTextPreview(null)}>关闭</Button>
      </BottomSheet>}

    {trajectoryDetail &&
      <BottomSheet onClose={() => setTrajectoryDetail(null)} sheetClassName='action-sheet'>
        <View className='sheet-title'>{trajectoryDetail.title}</View>
        <ScrollView scrollY className='action-scroll'>
          <View className={`trajectory-detail-status ${trajectoryDetail.isError ? 'failed' : ''}`}>
            {trajectoryDetail.isError ? '执行失败' : '事件详情'}
          </View>
          <MarkdownMessage text={trajectoryDetail.text || '此事件没有附带内容。'} />
        </ScrollView>
        <View className='sheet-actions'>
          <Button className='sheet-close' onClick={() => setTrajectoryDetail(null)}>完成</Button>
          <Button className='sheet-close primary' onClick={() => {
            setTrajectoryDetail(null)
            jumpToItem(trajectoryDetail.itemId)
          }}>在对话中定位</Button>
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
        openSubagent,
        close: () => setWorkTab(null),
      }} />}

    {showFiles &&
      <FileWorkspace snapshot={snapshot} workspacePath={session?.cwd ?? workspace?.path} actions={{
        openDirectory: path => appStore.listFiles(path),
        openFile: async path => {
          const result = await appStore.downloadFile(path)
          if (!result) {
            const title = appStore.snapshot.error
            if (title) void Taro.showToast({title, icon: 'none'})
            return
          }
          if (result.kind === 'text') {
            setTextPreview({title: path.split('/').pop() ?? path, content: result.preview})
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

    {configMode &&
      <SessionConfigSheet snapshot={snapshot} mode={configMode} actions={{
        selectModel: (provider, model, effort) => appStore.selectModel(provider, model, effort),
        selectPermission: value => appStore.selectPermission(value),
        selectPreset: presetId => appStore.selectSessionAgentPreset(presetId),
        close: () => setConfigMode(null),
      }} />}

    {renameOpen &&
      <BottomSheet onClose={() => setRenameOpen(false)} sheetClassName='action-sheet'>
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
      </BottomSheet>}

    {showActions &&
      <BottomSheet onClose={() => setShowActions(false)} sheetClassName='action-sheet'>
        <View className='sheet-title'>{title}</View>
        <ScrollView scrollY className='action-scroll'>
          {activeSessionId && <>
            <Button className='action-row' onClick={() => {
              if (appStore.togglePinned(activeSessionId)) setShowActions(false)
            }}>
              <AppIcon name='pin' className='action-row-icon' />
              <Text>{pinned ? '取消置顶' : '置顶会话'}</Text>
            </Button>
            <Button className='action-row' onClick={renameCurrent}>
              <AppIcon name='edit' className='action-row-icon' />
              <Text>重命名</Text>
            </Button>
          </>}
          {snapshot.capabilities.schedule &&
            <Button className='action-row' onClick={() => {
              setShowActions(false); setWorkTab('schedule'); appStore.requestSchedules()
            }}>
              <AppIcon name='schedule' className='action-row-icon' />
              <Text>定时任务</Text>
            </Button>}
          {snapshot.capabilities.plugins &&
            <Button className='action-row' onClick={() => {
              setShowActions(false); setWorkTab('plugins'); appStore.requestPlugins()
            }}>
              <AppIcon name='plugin' className='action-row-icon' />
              <Text>插件管理</Text>
            </Button>}
          {activeSessionId &&
            <Button className='action-row danger' onClick={archiveCurrent}>
              <AppIcon name='archive' className='action-row-icon' />
              <Text>归档会话</Text>
            </Button>}
        </ScrollView>
        <Button className='sheet-close' onClick={() => setShowActions(false)}>取消</Button>
      </BottomSheet>}
  </View>
}
