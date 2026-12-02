import { describe, expect, it } from 'vitest'
import {
  approvalResponse, createSession, historyRequest, messageRequest,
  questionAnswer, questionCancel, searchRequest, sessionCancel, subscribeRequest,
} from '../src/gateway/requests'

describe('Gateway 请求构造', () => {
  it('发送消息包含空图片、排队模式和时区', () => {
    expect(messageRequest({sessionId: 's1', text: '你好', requestId: 'r1'}))
      .toEqual({
        type: 'message', sessionId: 's1', requestId: 'r1', text: '你好', images: [],
        mode: 'queue', clientTimeZone: 'Asia/Shanghai',
      })
  })

  it('新会话消息省略 sessionId 并携带 workspaceId', () => {
    const request = messageRequest({workspaceId: 'w1', text: '你好', requestId: 'r1'})
    expect(request).not.toHaveProperty('sessionId')
    expect(request.workspaceId).toBe('w1')
  })

  it('历史分页同时携带游标与格式版本', () => {
    expect(historyRequest({sessionId: 's1', beforeSeq: 128, historyFormatVersion: 4}))
      .toMatchObject({type: 'history', sessionId: 's1', beforeSeq: 128, historyFormatVersion: 4, view: 'conversation'})
    expect(historyRequest({sessionId: 's1'})).not.toHaveProperty('beforeSeq')
  })

  it('订阅启用独立助手流', () => {
    expect(subscribeRequest('s1')).toEqual({type: 'subscribe', sessionId: 's1', assistantStream: true})
  })

  it('新建、停止、搜索使用精确字段', () => {
    expect(createSession('w1', 'r1')).toEqual({type: 'session-create', requestId: 'r1', workspaceId: 'w1'})
    expect(sessionCancel('s1')).toEqual({type: 'session-cancel', sessionId: 's1'})
    expect(searchRequest('网关', 'r1')).toEqual({type: 'search', query: '网关', requestId: 'r1'})
  })

  it('提问答案与取消沿用 rpcId', () => {
    expect(questionAnswer({rpcId: 'q1', sessionId: 's1', answers: [{id: 'a', selected: ['选项']}]}))
      .toEqual({type: 'question-answer', rpcId: 'q1', sessionId: 's1', answers: [{id: 'a', selected: ['选项']}]})
    expect(questionCancel('q1', 's1')).toEqual({type: 'question-cancel', rpcId: 'q1', sessionId: 's1'})
  })

  it('审批只发送允许一次或拒绝', () => {
    expect(approvalResponse({rpcId: 'a1', sessionId: 's1', approvalId: 'ap1', outcome: 'allowed-once'}))
      .toEqual({type: 'approval-response', rpcId: 'a1', sessionId: 's1', approvalId: 'ap1', outcome: 'allowed-once'})
  })
})

describe('附件回执', () => {
  it('上传完成后把 receiptId 附到消息上', () => {
    const request = messageRequest({sessionId: 's1', text: '看这个', requestId: 'r1', receipts: ['rc1', 'rc2']})
    expect(request.files).toEqual([{receiptId: 'rc1'}, {receiptId: 'rc2'}])
  })

  it('没有附件时不发送 files 字段', () => {
    const request = messageRequest({sessionId: 's1', text: '纯文本', requestId: 'r1'})
    expect(request).not.toHaveProperty('files')
  })
})
