import type { Question } from '../gateway/types'
import type { QuestionAnswerInput } from '../gateway/requests'

export interface QuestionDraft {
  selected: string[]
  custom: string
}

export function emptyDrafts(questions: Question[]): Record<string, QuestionDraft> {
  const drafts: Record<string, QuestionDraft> = {}
  for (const question of questions) drafts[question.id] = {selected: [], custom: ''}
  return drafts
}

export function toggleOption(question: Question, draft: QuestionDraft, label: string): QuestionDraft {
  if (question.multiSelect) {
    const selected = draft.selected.includes(label)
      ? draft.selected.filter(item => item !== label)
      : [...draft.selected, label]
    return {...draft, selected}
  }
  return {...draft, selected: draft.selected.includes(label) ? [] : [label], custom: ''}
}

export function canSubmitQuestion(
  questions: Question[],
  drafts: Record<string, QuestionDraft>,
): boolean {
  return questions.every(question => {
    const draft = drafts[question.id]
    if (!draft) return false
    return draft.selected.length > 0 || draft.custom.trim().length > 0
  })
}

/**
 * 单选题的 custom 与 selected 互斥；多选可以同时携带两者。
 * 顺序和 id 必须与问题一致，未回答项不产生答案。
 */
export function buildAnswers(
  questions: Question[],
  drafts: Record<string, QuestionDraft>,
): QuestionAnswerInput[] {
  return questions.flatMap(question => {
    const draft = drafts[question.id]
    if (!draft) return []
    const custom = draft.custom.trim()
    if (question.multiSelect) {
      if (draft.selected.length === 0 && !custom) return []
      return [{id: question.id, selected: draft.selected, ...(custom ? {custom} : {})}]
    }
    if (draft.selected.length > 0) return [{id: question.id, selected: [draft.selected[0]]}]
    if (!custom) return []
    return [{id: question.id, selected: [], custom}]
  })
}

export function canSubmitApproval(connected: boolean, submitting: boolean): boolean {
  return connected && !submitting
}

export function approvalReason(
  request: {toolName: string; reason?: string; displayReason?: Record<string, string>},
): string {
  const localized = request.displayReason?.['zh-CN']
  return localized?.trim() || request.reason?.trim() || `${request.toolName} 请求执行需要审批的操作`
}
