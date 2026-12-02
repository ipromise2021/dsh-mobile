import {useState} from 'react'
import {Button, ScrollView, Text, View} from '@tarojs/components'
import type {TrajectoryGroup, TrajectorySummary} from '../domain/trajectory'
import './TrajectoryView.scss'

const KIND_LABEL: Record<string, string> = {
  user: 'USER', assistant: 'ASSISTANT', reasoning: 'THINK',
  tool: 'TOOL', status: 'EVENT',
}

function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0s'
  if (seconds < 60) return `${seconds.toFixed(1)} s`
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`
}

function formatClock(epochSeconds: number): string {
  if (!epochSeconds) return '—'
  const date = new Date(epochSeconds * 1000)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}:${String(date.getSeconds()).padStart(2, '0')}`
}

export default function TrajectoryView({
  groups, summary, onSelectNode,
}: {
  groups: TrajectoryGroup[]
  summary: TrajectorySummary | null
  onSelectNode: (itemId: string) => void
}) {
  const [expanded, setExpanded] = useState<string | null>(null)

  if (groups.length === 0) {
    return <View className='trajectory-empty'>
      <View className='trajectory-empty-title'>暂无执行轨迹</View>
      <View className='trajectory-empty-text'>这一轮还没有可展示的事件。发起指令后，这里会按轮次列出工具调用与模型响应。</View>
    </View>
  }

  return <View className='trajectory-root'>
    {summary &&
      <View className='trajectory-summary'>
        <View className='summary-item'><Text className='summary-value'>{summary.turns}</Text><Text className='summary-label'>轮次</Text></View>
        <View className='summary-item'><Text className='summary-value'>{summary.toolCalls}</Text><Text className='summary-label'>调用</Text></View>
        <View className='summary-item'>
          <Text className={`summary-value ${summary.failedTools > 0 ? 'danger' : ''}`}>{summary.failedTools}</Text>
          <Text className='summary-label'>失败</Text>
        </View>
        <View className='summary-item'><Text className='summary-value'>{formatDuration(summary.durationSeconds)}</Text><Text className='summary-label'>耗时</Text></View>
      </View>}

    {groups.map((group, groupIndex) =>
      <View key={`${group.turn ?? 'na'}-${groupIndex}`} className='trajectory-group'>
        <View className='group-header'>
          <Text className='group-title'>Turn {group.turn ?? '—'}</Text>
          <Text className='group-range'>{formatClock(group.startedAt)} → {formatClock(group.endedAt)}</Text>
        </View>
        {group.nodes.map((node, nodeIndex) =>
          <View key={node.id} className={`trajectory-node ${node.isError ? 'error' : ''}`}
            onClick={() => setExpanded(expanded === node.id ? null : node.id)}>
            <View className='node-rail'>
              <View className={`node-dot kind-${node.kind}`} />
              {nodeIndex < group.nodes.length - 1 && <View className='node-line' />}
            </View>
            <View className='node-body'>
              <View className='node-head'>
                <Text className={`node-kind kind-${node.kind}`}>{KIND_LABEL[node.kind] ?? node.kind}</Text>
                <Text className='node-title'>{node.title}</Text>
                <Text className='node-time'>{formatClock(node.epochSeconds)}</Text>
              </View>
              {node.text
                ? <View className={`node-preview ${expanded === node.id ? 'expanded' : ''}`}>{node.text}</View>
                : null}
              {expanded === node.id &&
                <Button className='node-jump' onClick={event => {
                  event.stopPropagation()
                  onSelectNode(node.itemId)
                }}>在对话中定位</Button>}
            </View>
          </View>)}
      </View>)}
  </View>
}
