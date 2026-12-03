import { describe, expect, it, vi } from 'vitest'
import { encodeBase64Url, parsePairingPayload, parseScannedPairingPayload } from '../src/gateway/pairing'

const now = Date.UTC(2026, 11, 2)
const payload = {
  version: 2,
  publicUrl: 'wss://gateway.example.com/ws/mobile',
  pairingCode: 'test-only-pairing-code',
  expiresAt: now + 60_000,
  gatewayName: '个人电脑',
  endpoints: ['wss://gateway.example.com/ws/mobile'],
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

describe('parsePairingPayload', () => {
  it('解析 UTF-8 配对信息并保留网关身份', () => {
    expect(parsePairingPayload(encode(payload), now)).toEqual(payload)
  })

  it('接受开发环境 ws 地址', () => {
    expect(parsePairingPayload(encode({...payload, publicUrl: 'ws://192.168.1.10:3081/ws/mobile'}), now).publicUrl)
      .toBe('ws://192.168.1.10:3081/ws/mobile')
  })

  it.each([
    ['普通 Base64 或 padding', encode(payload) + '='],
    ['原始 JSON', JSON.stringify(payload)],
    ['错误版本', encode({...payload, version: 1})],
    ['过期配对', encode({...payload, expiresAt: now})],
    ['非法协议', encode({...payload, publicUrl: 'https://gateway.example.com'})],
    ['地址携带凭证', encode({...payload, publicUrl: 'wss://secret@gateway.example.com/ws/mobile'})],
    ['空配对码', encode({...payload, pairingCode: ' '})],
    ['配对码含逗号', encode({...payload, pairingCode: 'bad,code'})],
    ['地址过多', encode({...payload, endpoints: Array.from({length: 17}, () => payload.publicUrl)})],
  ])('拒绝%s，且错误不回显敏感输入', (label, raw) => {
    expect(() => parsePairingPayload(raw, now)).toThrowError(/配对|地址|载荷/)
    try { parsePairingPayload(raw, now) } catch (error) {
      expect(String(error)).not.toContain(payload.pairingCode)
    }
  })
})

describe('微信扫码配对', () => {
  it('优先使用合法的扫码文本', () => {
    expect(parseScannedPairingPayload({result: `\n${encode(payload)}\n`, rawData: '无效原始数据'}, now)).toEqual(payload)
  })

  it('扫码文本无效或为空时，从微信的原始 Base64 字节中恢复配对码', () => {
    const rawData = Buffer.from(encode(payload), 'utf8').toString('base64')
    for (const result of ['', 'https://example.com/preview', encode(payload).slice(0, -1)]) {
      expect(parseScannedPairingPayload({result, rawData}, now)).toEqual(payload)
    }
  })

  it('提示使用 DSH 配对码，并保留过期配对的具体提示', () => {
    const unrelated = 'https://example.com/preview?ticket=private-test-value'
    const rawData = Buffer.from(unrelated).toString('base64')
    expect(() => parseScannedPairingPayload({result: unrelated, rawData}, now)).toThrow(/DSH.*配对二维码/)
    expect(() => parseScannedPairingPayload({result: unrelated, rawData}, now)).not.toThrow(/private-test-value/)
    const expired = Buffer.from(encode({...payload, expiresAt: now})).toString('base64')
    expect(() => parseScannedPairingPayload({result: '', rawData: expired}, now)).toThrow(/配对码已过期/)
  })
})

describe('不依赖宿主全局 API', () => {
  it('在缺少 TextEncoder 时按 UTF-8 编码 WebSocket 设备名', () => {
    vi.stubGlobal('TextEncoder', undefined)
    try {
      for (const name of ['', 'a', 'ab', '微信小程序', 'DSH Café 🐋', '\uD800x\uDC00']) {
        expect(encodeBase64Url(name)).toBe(Buffer.from(name, 'utf8').toString('base64url'))
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('不依赖 TextDecoder 与 URL 构造器即可解析', () => {
    const originalTextDecoder = globalThis.TextDecoder
    const originalURL = globalThis.URL
    // 模拟微信小程序环境：两者都不存在
    // @ts-expect-error 故意移除
    globalThis.TextDecoder = undefined
    // @ts-expect-error 故意移除
    globalThis.URL = undefined
    try {
      expect(parsePairingPayload(encode(payload), now).gatewayName).toBe('个人电脑')
      expect(() => parsePairingPayload(encode({...payload, publicUrl: 'https://x'}), now)).toThrow()
    } finally {
      globalThis.TextDecoder = originalTextDecoder
      globalThis.URL = originalURL
    }
  })
})
