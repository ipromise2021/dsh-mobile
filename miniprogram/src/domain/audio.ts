import { stringValue } from '../gateway/types'

/**
 * 官方语音插件要求 16 kHz、单声道、PCM16 WAV。
 * 这里只做封装，采样与编码由平台录音接口完成。
 */
export function buildPcm16Wav(pcm: Uint8Array, sampleRate: number, channels: number): Uint8Array {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) throw new Error('采样率无效')
  if (channels !== 1) throw new Error('仅支持单声道')
  const bytesPerSample = 2
  const blockAlign = channels * bytesPerSample
  const byteRate = sampleRate * blockAlign
  const output = new Uint8Array(44 + pcm.length)
  const view = new DataView(output.buffer)

  const writeAscii = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      output[offset + index] = text.charCodeAt(index)
    }
  }

  writeAscii(0, 'RIFF')
  view.setUint32(4, 36 + pcm.length, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)          // fmt chunk 大小
  view.setUint16(20, 1, true)           // PCM 格式
  view.setUint16(22, channels, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, byteRate, true)
  view.setUint16(32, blockAlign, true)
  view.setUint16(34, 16, true)          // 位深
  writeAscii(36, 'data')
  view.setUint32(40, pcm.length, true)
  output.set(pcm, 44)
  return output
}

export function transcribeRequest(input: {
  requestId: string
  providerId?: string
  language?: string
  audioBase64: string
}) {
  return {
    type: 'speech-transcribe',
    requestId: input.requestId,
    ...(input.providerId ? {providerId: input.providerId} : {}),
    ...(input.language ? {language: input.language} : {}),
    audioBase64: input.audioBase64,
  }
}

/** 转写文本只回填草稿；空字符串表示未识别到讲话，不能当作失败。 */
export function validateTranscript(frame: unknown): string | null {
  if (!frame || typeof frame !== 'object') return null
  const text = stringValue((frame as Record<string, unknown>).text)
  return text === undefined ? null : text
}

export function recordingTooLong(seconds: number, maximumSeconds: number): boolean {
  return seconds > maximumSeconds
}

/** Uint8Array 转标准 Base64；小程序环境不保证 btoa。 */
export function toBase64(bytes: Uint8Array): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const first = bytes[index]
    const second = bytes[index + 1]
    const third = bytes[index + 2]
    output += alphabet[first >> 2]
    output += alphabet[((first & 3) << 4) | ((second ?? 0) >> 4)]
    output += second === undefined ? '=' : alphabet[((second & 15) << 2) | ((third ?? 0) >> 6)]
    output += third === undefined ? '=' : alphabet[third & 63]
  }
  return output
}
