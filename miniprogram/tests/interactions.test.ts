import { describe, expect, it } from 'vitest'
import {
  buildAnswers, canSubmitApproval, canSubmitQuestion, emptyDrafts,
  type QuestionDraft,
} from '../src/domain/interactions'
import type { Question } from '../src/gateway/types'

const single: Question = {
  id: 'q1', question: '选择方向', multiSelect: false,
  options: [{label: '架构'}, {label: '网关'}],
}
const multiple: Question = {
  id: 'q2', question: '选择多个', multiSelect: true,
  options: [{label: 'A'}, {label: 'B'}],
}
const freeform: Question = {id: 'q3', question: '补充说明'}

function draftFor(question: Question, patch: Partial<QuestionDraft>): QuestionDraft {
  return {...emptyDrafts([question])[question.id], ...patch}
}

describe('提问草稿', () => {
  it('为每个问题建立空草稿', () => {
    const drafts = emptyDrafts([single, freeform])
    expect(Object.keys(drafts)).toEqual(['q1', 'q3'])
    expect(drafts.q1).toEqual({selected: [], custom: ''})
  })

  it('单选只允许一个选项且与自定义答案互斥', () => {
    const draft = draftFor(single, {selected: ['架构'], custom: '自定义'})
    expect(buildAnswers([single], {q1: draft})).toEqual([{id: 'q1', selected: ['架构']}])
  })

  it('多选可以同时保留选项和自定义答案', () => {
    const draft = draftFor(multiple, {selected: ['A', 'B'], custom: ' 其他 '})
    expect(buildAnswers([multiple], {q2: draft}))
      .toEqual([{id: 'q2', selected: ['A', 'B'], custom: '其他'}])
  })

  it('纯自由输入使用 custom 且去空白', () => {
    const draft = draftFor(freeform, {custom: '  需要更多上下文 '})
    expect(buildAnswers([freeform], {q3: draft})).toEqual([{id: 'q3', selected: [], custom: '需要更多上下文'}])
  })

  it('未回答时不可提交', () => {
    expect(canSubmitQuestion([single], {q1: draftFor(single, {})})).toBe(false)
    expect(canSubmitQuestion([freeform], {q3: draftFor(freeform, {custom: '  '})})).toBe(false)
    expect(canSubmitQuestion([single], {q1: draftFor(single, {selected: ['架构']})})).toBe(true)
  })

  it('多题全部回答才可提交', () => {
    const drafts = {
      q1: draftFor(single, {selected: ['网关']}),
      q3: draftFor(freeform, {}),
    }
    expect(canSubmitQuestion([single, freeform], drafts)).toBe(false)
    drafts.q3.custom = '补充'
    expect(canSubmitQuestion([single, freeform], drafts)).toBe(true)
  })

  it('提交顺序与问题顺序一致', () => {
    const drafts = {
      q1: draftFor(single, {selected: ['架构']}),
      q3: draftFor(freeform, {custom: '说明'}),
    }
    expect(buildAnswers([single, freeform], drafts).map(answer => answer.id)).toEqual(['q1', 'q3'])
  })
})

describe('审批', () => {
  it('只在连接且未提交时允许操作', () => {
    expect(canSubmitApproval(true, false)).toBe(true)
    expect(canSubmitApproval(false, false)).toBe(false)
    expect(canSubmitApproval(true, true)).toBe(false)
  })
})
