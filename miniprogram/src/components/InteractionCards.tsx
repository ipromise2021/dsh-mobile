import {useState} from 'react'
import {Button, Input, Text, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import type {ApprovalRequest, Question, QuestionRequest} from '../gateway/types'
import {
  approvalReason, buildAnswers, canSubmitApproval, canSubmitQuestion,
  emptyDrafts, toggleOption, type QuestionDraft,
} from '../domain/interactions'
import {appStore} from '../store/instance'
import AppIcon from './AppIcon'
import './InteractionCards.scss'

export function QuestionCard({request}: {request: QuestionRequest}) {
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>(() => emptyDrafts(request.questions))
  const [index, setIndex] = useState(0)
  const [submitting, setSubmitting] = useState(false)

  const question = request.questions[index]
  if (!question) return null
  const draft = drafts[question.id]
  const ready = canSubmitQuestion(request.questions, drafts)

  const update = (next: QuestionDraft) => setDrafts(current => ({...current, [question.id]: next}))

  const submit = () => {
    if (!ready || submitting) return
    setSubmitting(true)
    const accepted = appStore.answerQuestion(request.rpcId, buildAnswers(request.questions, drafts))
    if (!accepted) setSubmitting(false)
  }

  const cancel = async () => {
    const result = await Taro.showModal({
      title: '跳过这组问题？', content: '当前填写的答案不会提交。', confirmText: '跳过', cancelText: '继续回答',
    })
    if (result.confirm) appStore.cancelQuestion(request.rpcId)
  }

  return <View className='interaction-card question-card'>
    <View className='interaction-header'>
      <Text className='interaction-icon question'>?</Text>
      <View className='interaction-heading'>
        <View className='interaction-title'>需要你的回答</View>
        {request.questions.length > 1 &&
          <View className='interaction-subtitle'>问题 {index + 1} / {request.questions.length}</View>}
      </View>
      <Button className='interaction-close' aria-label='跳过' onClick={cancel}>
        <AppIcon name='close' className='interaction-close-icon' />
      </Button>
    </View>

    <View className='interaction-body'>
      {question.header ? <View className='question-header-text'>{question.header}</View> : null}
      <View className='question-title'>{question.question}</View>
      {question.detail ? <View className='question-detail'>{question.detail}</View> : null}
      {question.multiSelect ? <View className='multi-hint'>可以选择多项</View> : null}

      {(question.options ?? []).map(option => {
        const selected = draft.selected.includes(option.label)
        return <View key={option.label} className={`option-row ${selected ? 'selected' : ''}`}
          onClick={() => update(toggleOption(question, draft, option.label))}>
          <View className={`option-check ${question.multiSelect ? 'square' : 'circle'} ${selected ? 'on' : ''}`}>
            {selected ? <AppIcon name='check' className='option-check-icon' /> : null}
          </View>
          <View className='option-text'>
            <View className='option-label'>{option.label}</View>
            {option.description ? <View className='option-description'>{option.description}</View> : null}
          </View>
        </View>
      })}

      <Input className='custom-input' value={draft.custom}
        placeholder={(question.options?.length ?? 0) > 0 ? '或输入自定义答案' : '输入你的答案'}
        placeholderClass='custom-placeholder'
        onInput={event => update({
          ...draft,
          custom: event.detail.value,
          selected: question.multiSelect ? draft.selected : [],
        })} />
    </View>

    {request.questions.length > 1 &&
      <View className='question-navigation'>
        <Button className='nav-button' disabled={index === 0} onClick={() => setIndex(value => value - 1)}>上一题</Button>
        <Button className='nav-button' disabled={index >= request.questions.length - 1}
          onClick={() => setIndex(value => value + 1)}>下一题</Button>
      </View>}

    <View className='interaction-actions'>
      <Button className={`primary-action ${ready && !submitting ? '' : 'disabled'}`}
        disabled={!ready || submitting} onClick={submit}>{submitting ? '提交中…' : '提交回答'}</Button>
    </View>
  </View>
}

export function ApprovalCard({request}: {request: ApprovalRequest}) {
  const [submitting, setSubmitting] = useState(false)
  const connected = appStore.snapshot.connected

  const decide = (outcome: 'allowed-once' | 'rejected') => {
    if (!canSubmitApproval(connected, submitting)) return
    setSubmitting(true)
    if (!appStore.respondApproval(request.rpcId, outcome)) setSubmitting(false)
  }

  return <View className='interaction-card approval-card'>
    <View className='interaction-header approval-header'>
      <Text className='interaction-icon approval'>!</Text>
      <View className='interaction-heading'>
        <View className='interaction-title approval-title'>等待审批</View>
        <View className='interaction-subtitle'>{request.toolName}</View>
      </View>
    </View>
    <View className='interaction-body'>
      <View className='approval-reason'>{approvalReason(request)}</View>
      <View className='approval-note'>这是一次性决定，仅作用于当前请求。</View>
    </View>
    <View className='interaction-actions'>
      <Button className='secondary-action' disabled={!canSubmitApproval(connected, submitting)}
        onClick={() => decide('rejected')}>拒绝</Button>
      <Button className='primary-action' disabled={!canSubmitApproval(connected, submitting)}
        onClick={() => decide('allowed-once')}>{submitting ? '提交中…' : '允许一次'}</Button>
    </View>
  </View>
}
