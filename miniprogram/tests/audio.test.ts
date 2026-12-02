import { describe, expect, it } from 'vitest'
import { buildPcm16Wav, transcribeRequest, validateTranscript, recordingTooLong } from '../src/domain/audio'

describe('PCM16 WAV 封装', () => {
  it('生成 16kHz 单声道标准 WAV 头', () => {
    const pcm = new Uint8Array(3200) // 100ms @16kHz 单声道
    const wav = buildPcm16Wav(pcm, 16000, 1)
    const view = new DataView(wav.buffer)
    const ascii = (offset: number, length: number) =>
      String.fromCharCode(...wav.slice(offset, offset + length))

    expect(ascii(0, 4)).toBe('RIFF')
    expect(ascii(8, 4)).toBe('WAVE')
    expect(ascii(12, 4)).toBe('fmt ')
    expect(view.getUint16(20, true)).toBe(1)        // PCM
    expect(view.getUint16(22, true)).toBe(1)        // 单声道
    expect(view.getUint32(24, true)).toBe(16000)    // 采样率
    expect(view.getUint16(34, true)).toBe(16)       // 位深
    expect(ascii(36, 4)).toBe('data')
    expect(view.getUint32(40, true)).toBe(pcm.length)
    expect(wav.length).toBe(44 + pcm.length)
  })

  it('拒绝非法采样率与位深参数', () => {
    expect(() => buildPcm16Wav(new Uint8Array(2), 0, 1)).toThrow()
    expect(() => buildPcm16Wav(new Uint8Array(2), 16000, 2)).toThrow()
  })
})

describe('转写请求', () => {
  it('携带完整 WAV 的 Base64 与识别器', () => {
    const request = transcribeRequest({requestId: 'r1', providerId: 'sensevoice-local',
      language: 'zh', audioBase64: 'AAAA'})
    expect(request).toEqual({type: 'speech-transcribe', requestId: 'r1',
      providerId: 'sensevoice-local', language: 'zh', audioBase64: 'AAAA'})
  })

  it('省略空的可选字段', () => {
    expect(transcribeRequest({requestId: 'r1', providerId: undefined,
      language: undefined, audioBase64: 'AAAA'}))
      .toEqual({type: 'speech-transcribe', requestId: 'r1', audioBase64: 'AAAA'})
  })
})

describe('转写结果', () => {
  it('只回填文本，不自动发送', () => {
    expect(validateTranscript({text: '帮我看看'})).toBe('帮我看看')
    expect(validateTranscript({text: ''})).toBe('')
    expect(validateTranscript({})).toBeNull()
  })

  it('超过上限判定为过长', () => {
    expect(recordingTooLong(120, 120)).toBe(false)
    expect(recordingTooLong(121, 120)).toBe(true)
  })
})
