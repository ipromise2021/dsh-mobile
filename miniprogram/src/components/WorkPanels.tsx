import {useState} from 'react'
import {Button, Input, ScrollView, Text, Textarea, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import type {AppSnapshot} from '../store/app-store'
import {taskProgress} from '../domain/session-tasks'
import {goalPhaseLabel} from '../domain/session-tasks'
import {ownerDisplayName, taskStatusLabel, teamTasks, unassignedTasks, type SubagentEntry} from '../domain/team'
import {canMutatePlugin} from '../domain/plugins'
import type {GoalAction} from '../domain/session-tasks'
import {canEditSchedule, type ScheduleDraft, type ScheduleItem} from '../domain/schedule'
import AppIcon from './AppIcon'
import BottomSheet from './BottomSheet'
import './WorkPanels.scss'

function buildRruleTemplate(rrule: string): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `DTSTART;TZID=Asia/Shanghai:${y}${m}${d}T090000\nRRULE:${rrule}`
}

const RULE_PRESETS: {label: string; rrule: string}[] = [
  {label: '每天 09:00', rrule: 'FREQ=DAILY'},
  {label: '工作日 09:00', rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'},
  {label: '每周一 09:00', rrule: 'FREQ=WEEKLY;BYDAY=MO'},
  {label: '每小时', rrule: 'FREQ=HOURLY'},
]

export interface WorkActions {
  refresh(): void
  runSchedule(id: string): void
  togglePlugin(name: string, enabled: boolean): void
  editGoal(patch: {objective?: string; maxGoalRounds?: number | null}): boolean
  goalAction(action: GoalAction): boolean
  createSchedule(draft: ScheduleDraft): Promise<string | null>
  editSchedule(item: ScheduleItem, draft: {title: string; prompt?: string; rule?: string}): Promise<string | null>
  deleteSchedule(item: ScheduleItem): boolean
  openSubagent(entry: SubagentEntry): void
  close(): void
}

function TaskPanel({snapshot, actions}: {snapshot: AppSnapshot; actions: WorkActions}) {
  const progress = taskProgress(snapshot.tasks)
  const goal = snapshot.goal
  const [editing, setEditing] = useState(false)
  const [objective, setObjective] = useState(goal?.objective ?? '')
  const [rounds, setRounds] = useState(goal?.maxGoalRounds ? String(goal.maxGoalRounds) : '')

  const save = () => {
    const parsed = rounds.trim() ? Number(rounds.trim()) : null
    if (rounds.trim() && (!Number.isFinite(parsed) || (parsed ?? 0) <= 0)) {
      Taro.showToast({title: '轮次上限需为正整数', icon: 'none'})
      return
    }
    if (actions.editGoal({objective, maxGoalRounds: parsed})) setEditing(false)
  }

  return <View className='panel-block'>
    {goal &&
      <View className='goal-card'>
        <View className='goal-head'>
          <Text className='goal-label'>当前目标</Text>
          <Text className={`goal-phase phase-${goal.phase}`}>{goalPhaseLabel(goal.phase)}</Text>
        </View>
        {editing
          ? <>
            <Textarea className='goal-input' value={objective} autoHeight maxlength={-1}
              onInput={event => setObjective(event.detail.value)} />
            <Input className='goal-input small' value={rounds} type='number'
              placeholder='轮次上限（留空表示不限）'
              onInput={event => setRounds(event.detail.value)} />
            <View className='goal-actions'>
              <Button className='goal-button' onClick={() => setEditing(false)}>取消</Button>
              <Button className='goal-button primary' onClick={save}>保存</Button>
            </View>
          </>
          : <>
            <View className='goal-objective'>{goal.objective}</View>
            <View className='goal-meta'>
              已进行 {goal.roundsStarted} 轮{goal.maxGoalRounds ? ` · 上限 ${goal.maxGoalRounds}` : ''}
            </View>
            <View className='goal-actions'>
              <Button className='goal-button' onClick={() => {
                setObjective(goal.objective)
                setRounds(goal.maxGoalRounds ? String(goal.maxGoalRounds) : '')
                setEditing(true)
              }}>编辑</Button>
              {goal.phase === 'active'
                ? <Button className='goal-button' onClick={() => actions.goalAction('pause')}>暂停</Button>
                : <Button className='goal-button' onClick={() => actions.goalAction('resume')}>恢复</Button>}
              <Button className='goal-button danger' onClick={async () => {
                const result = await Taro.showModal({title: '清除当前目标？',
                  content: '清除后 Agent 不再按该目标推进。', confirmText: '清除', confirmColor: '#e05b52'})
                if (result.confirm) actions.goalAction('clear')
              }}>清除</Button>
            </View>
          </>}
      </View>}

    <View className='progress-row'>
      <Text className='progress-title'>会话任务</Text>
      <Text className='progress-value'>{progress.done}/{progress.total}</Text>
    </View>
    {snapshot.tasks.length === 0
      ? <View className='empty-state'>当前会话还没有任务清单</View>
      : <>
        <View className='progress-bar'><View className='progress-fill' style={{width: `${progress.percent}%`}} /></View>
        {snapshot.tasks.map((task, index) =>
          <View key={`${task.content}-${index}`} className={`task-row status-${task.status}`}>
            <View className={`task-dot ${task.status}`} />
            <View className={`task-content ${task.status}`}>{task.content}</View>
          </View>)}
      </>}
    <View className='panel-note'>任务由 Agent 在执行中维护，小程序只读展示。</View>
  </View>
}

function TeamPanel({snapshot, actions}: {snapshot: AppSnapshot; actions: WorkActions}) {
  const team = snapshot.team
  const [filter, setFilter] = useState<{memberId: string} | 'unassigned' | null>(null)
  if (!team.enabled && team.members.length === 0 && snapshot.subagents.length === 0) {
    return <View className='empty-state'>
      {snapshot.capabilities.team ? '当前会话尚无 Agent 团队或子会话。' : '当前会话尚无子会话。'}
    </View>
  }
  const unassigned = unassignedTasks(team)
  const selectedMember = typeof filter === 'object' && filter !== null
    ? team.members.find(member => member.id === filter.memberId) : undefined
  const visibleTasks = filter === 'unassigned' ? unassigned : selectedMember ? teamTasks(team, selectedMember.id) : team.tasks
  return <View className='panel-block'>
    {team.members.length > 0 && <View className='section-caption'>成员</View>}
    {team.members.map(member =>
      <Button key={member.id} className={`member-row member-select ${selectedMember?.id === member.id ? 'selected' : ''}`}
        onClick={() => setFilter(selectedMember?.id === member.id ? null : {memberId: member.id})}>
        <View className='member-avatar'>{member.name.slice(0, 1)}</View>
        <View className='member-main'>
          <View className='member-name'>{member.name}</View>
          <View className='member-meta'>
            {member.role === 'lead' ? '负责人' : '成员'} · {teamTasks(team, member.id).length} 项任务
          </View>
        </View>
        {selectedMember?.id === member.id && <AppIcon name='check' className='member-selected-icon' />}
      </Button>)}

    {(team.enabled || team.tasks.length > 0) && <>
      <View className='section-caption'>共享任务 · {visibleTasks.length}</View>
      <View className='team-filters'>
        <Button className={`team-filter ${!filter ? 'selected' : ''}`} onClick={() => setFilter(null)}>全部</Button>
        {selectedMember && <Text className='team-filter selected'>{selectedMember.name}</Text>}
        <Button className={`team-filter ${filter === 'unassigned' ? 'selected' : ''}`}
          onClick={() => setFilter('unassigned')}>未分配</Button>
      </View>
      {visibleTasks.length === 0 && <View className='empty-state'>没有匹配的共享任务</View>}
      {visibleTasks.map(task => {
        const owner = task.ownerId
          ? team.members.find(member => member.id === task.ownerId)
          : team.members.find(member => (member.identityName ?? member.name) === task.ownerName)
        const ownerName = ownerDisplayName(task, team.members) ?? '未分配'
        return (
          <View key={task.id} className={`team-task status-${task.status}`}>
            <View className='team-task-head'>
              <Text className='team-task-subject'>{task.subject}</Text>
              <Text className={`task-badge ${task.status}`}>{taskStatusLabel(task.status)}</Text>
            </View>
            <View className='team-task-meta'>
              {owner
                ? <Button className='team-owner' onClick={() => setFilter({memberId: owner.id})}>
                  <Text>负责人 {ownerName}</Text>
                  <AppIcon name='chevronRight' className='team-owner-icon' />
                </Button>
                : <Text>负责人 {ownerName}</Text>}
              {task.ready ? ' · 可开始' : ''}
              {task.blockedBy.length > 0 ? ` · 依赖 ${task.blockedBy.length} 项` : ''}
            </View>
          </View>)
      })}
    </>}

    {snapshot.subagents.length > 0 &&
      <><View className='section-caption'>子会话 · {snapshot.subagents.length}</View>
      {snapshot.subagents.map(entry => {
        const canOpen = Boolean(entry.parentSessionId) && entry.mode !== 'external'
        return <Button key={entry.sessionId} className='member-row member-select' disabled={!canOpen}
          onClick={() => actions.openSubagent(entry)}>
          <View className='member-avatar sub'><AppIcon name='chevronRight' className='member-avatar-icon' /></View>
          <View className='member-main'>
            <View className='member-name'>{entry.name}</View>
            <View className='member-meta'>
              {canOpen ? (entry.resumable ? '可继续对话' : '只读') : '此会话无法在手机上打开'}
            </View>
          </View>
          {canOpen && <AppIcon name='chevronRight' className='member-chevron-icon' />}
        </Button>
      })}</>}
  </View>
}

function SchedulePanel({snapshot, actions, saving, setSaving}: {
  snapshot: AppSnapshot
  actions: WorkActions
  saving: boolean
  setSaving: (saving: boolean) => void
}) {
  const {items, hasMore, conflict} = snapshot.schedules
  const [draft, setDraft] = useState<ScheduleDraft | null>(null)
  const [editingItem, setEditingItem] = useState<ScheduleItem | null>(null)
  const [error, setError] = useState('')

  if (!snapshot.capabilities.schedule && items.length === 0) {
    return <View className='empty-state'>当前网关未声明定时任务管理能力。</View>
  }

  const submit = async () => {
    if (!draft || saving) return
    setError('')
    setSaving(true)
    try {
      const latest = editingItem && (items.find(item => item.id === editingItem.id) ?? editingItem)
      const message = latest ? await actions.editSchedule(latest, draft) : await actions.createSchedule(draft)
      if (message) { setError(message); return }
      setDraft(null)
      setEditingItem(null)
    } finally {
      setSaving(false)
    }
  }

  if (draft) {
    return <View className='panel-block'>
      <View className='section-caption'>{editingItem ? '编辑任务' : '新建任务'}</View>
      <View className='form-field'>
        <Text className='form-label'>任务名称</Text>
        <Input className='form-input' value={draft.title} maxlength={120} disabled={saving}
          placeholder='例如：每日代码巡检'
          onInput={event => setDraft({...draft, title: event.detail.value})} />
      </View>
      <View className='form-field'>
        <Text className='form-label'>执行内容</Text>
        <Textarea className='form-input area' value={draft.prompt} autoHeight maxlength={-1} disabled={saving}
          placeholder='到点后发送给 Agent 的指令'
          onInput={event => setDraft({...draft, prompt: event.detail.value})} />
      </View>
      <View className='form-field'>
        <Text className='form-label'>重复规则（iCalendar RRULE）</Text>
        <View className='rule-presets'>
          {RULE_PRESETS.map(preset =>
            <Button key={preset.label} className='rule-preset-chip' disabled={saving}
              onClick={() => setDraft({...draft, rule: buildRruleTemplate(preset.rrule)})}>
              {preset.label}
            </Button>)}
        </View>
        <Textarea className='form-input area mono' value={draft.rule} autoHeight maxlength={-1} disabled={saving}
          placeholder={'DTSTART;TZID=Asia/Shanghai:20261203T090000\nRRULE:FREQ=DAILY'}
          onInput={event => setDraft({...draft, rule: event.detail.value})} />
        <Text className='form-hint'>点上方快捷模板一键生成，也可手动调整时间与规则。</Text>
      </View>
      {error && <View className='panel-warning' onClick={() => setError('')}>{error}</View>}
      <View className='goal-actions'>
        <Button className='goal-button' disabled={saving} onClick={() => { setDraft(null); setEditingItem(null); setError('') }}>
          取消
        </Button>
        <Button className='goal-button primary' loading={saving} disabled={saving} onClick={submit}>保存</Button>
      </View>
      <View className='panel-note'>保存后以宿主回执为准；若任务已被其他端修改，会提示冲突并保留你的输入。</View>
    </View>
  }

  return <View className='panel-block'>
    <Button className='new-schedule' onClick={() => {
      setDraft({title: '', prompt: '', rule: '', targetSessionId: snapshot.selectedSessionId})
      setEditingItem(null)
      setError('')
    }}><AppIcon name='plus' className='new-schedule-icon' /><Text>新建定时任务</Text></Button>
    {conflict &&
      <View className='panel-warning'>任务已被其他端修改，已重新读取，请确认后再保存。</View>}
    {items.length === 0
      ? <View className='empty-state'>还没有定时任务</View>
      : items.map(item =>
        <View key={item.id} className='schedule-row'>
          <View className='schedule-head'>
            <Text className='schedule-title'>{item.title}</Text>
            <Text className={`task-badge ${item.status}`}>{item.status}</Text>
          </View>
          <View className='schedule-meta'>{item.rule || '未提供重复规则'}</View>
          <View className='schedule-meta'>
            {item.target.kind === 'new' ? '每次新建会话' : `目标会话 ${item.target.sessionId ?? '—'}`}
          </View>
          <View className='schedule-actions'>
            <Button className='schedule-run' onClick={() => actions.runSchedule(item.id)}>立即运行</Button>
            {canEditSchedule(item.status) &&
              <Button className='schedule-run secondary' onClick={() => {
                setDraft({title: item.title, prompt: '', rule: item.rule,
                  targetSessionId: item.target.sessionId})
                setEditingItem(item)
                setError('')
              }}>编辑</Button>}
            <Button className='schedule-run danger' onClick={async () => {
              const result = await Taro.showModal({title: '删除该任务？',
                content: '删除后不再按该规则执行。', confirmText: '删除', confirmColor: '#e05b52'})
              if (result.confirm) actions.deleteSchedule(item)
            }}>删除</Button>
          </View>
        </View>)}
    {hasMore && <View className='panel-note'>还有更多任务，请到电脑上查看完整列表。</View>}
  </View>
}

function PluginPanel({snapshot, actions}: {snapshot: AppSnapshot; actions: WorkActions}) {
  const catalog = snapshot.plugins
  if (!catalog) return <View className='empty-state'>正在读取插件目录…</View>
  if (!catalog.managementAvailable) {
    return <View className='empty-state'>当前宿主不允许从移动端管理插件。</View>
  }
  // settingsWritable=false 时目录只读：不渲染可点击开关。
  const canWrite = canMutatePlugin(catalog)
  return <View className='panel-block'>
    <View className='section-caption'>已安装 · {catalog.plugins.length}</View>
    {catalog.plugins.map(plugin =>
      <View key={plugin.name} className='plugin-row'>
        <View className='plugin-main'>
          <View className='plugin-name'>{plugin.name}</View>
          <View className='plugin-meta'>{plugin.version || '版本未知'} · {plugin.runtime}</View>
        </View>
        <View className={`toggle ${plugin.enabled ? 'on' : ''} ${canWrite ? '' : 'readonly'}`}
          onClick={() => { if (canWrite) actions.togglePlugin(plugin.name, !plugin.enabled) }}>
          <View className='toggle-knob' />
        </View>
      </View>)}

    <View className='section-caption'>官方组件 · {catalog.bundles.length}</View>
    {catalog.bundles.map(bundle =>
      <View key={bundle.name} className='plugin-row'>
        <View className='plugin-main'>
          <View className='plugin-name'>{bundle.name}</View>
          <View className='plugin-meta'>{bundle.experimental ? '实验性功能' : '稳定'}</View>
        </View>
        <View className={`toggle ${bundle.enabled ? 'on' : ''} ${canWrite ? '' : 'readonly'}`}
          onClick={() => { if (canWrite) actions.togglePlugin(bundle.name, !bundle.enabled) }}>
          <View className='toggle-knob' />
        </View>
      </View>)}
    <View className='panel-note'>
      {canWrite ? '启停以宿主回执为准，失败会保留原状态。' : '当前宿主设置只读，需在电脑上修改。'}
    </View>
  </View>
}

export default function WorkPanels({tab, snapshot, actions}: {
  tab: 'tasks' | 'team' | 'schedule' | 'plugins'
  snapshot: AppSnapshot
  actions: WorkActions
}) {
  const [scheduleSaving, setScheduleSaving] = useState(false)
  return <BottomSheet onClose={actions.close} disabled={scheduleSaving} sheetClassName='work-sheet'>
      <View className='work-head'>
        <View className='sheet-title'>
          {tab === 'tasks' ? '任务与目标' : tab === 'team' ? 'Agent 团队'
            : tab === 'schedule' ? '定时任务' : '插件'}
        </View>
        <Button className='sheet-close-pill' onClick={actions.close} disabled={scheduleSaving}>完成</Button>
      </View>
      <ScrollView scrollY className='work-scroll'>
        {tab === 'tasks' && <TaskPanel snapshot={snapshot} actions={actions} />}
        {tab === 'team' && <TeamPanel snapshot={snapshot} actions={actions} />}
        {tab === 'schedule' && <SchedulePanel snapshot={snapshot} actions={actions}
          saving={scheduleSaving} setSaving={setScheduleSaving} />}
        {tab === 'plugins' && <PluginPanel snapshot={snapshot} actions={actions} />}
      </ScrollView>
  </BottomSheet>
}
