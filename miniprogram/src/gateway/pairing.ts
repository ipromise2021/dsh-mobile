import { arrayValue, objectValue, stringValue, type PairingPayload } from './types'

export class PairingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PairingError'
  }
}

function isBase64Url(raw: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(raw) && raw.length % 4 !== 1
}

function decodeBase64Url(raw: string): string {
  if (!isBase64Url(raw)) {
    throw new PairingError('配对载荷不是严格的无 padding Base64URL')
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  const bytes: number[] = []
  let bits = 0
  let accumulator = 0
  for (const character of raw) {
    accumulator = (accumulator << 6) | alphabet.indexOf(character)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((accumulator >> bits) & 0xff)
    }
  }
  return utf8Decode(new Uint8Array(bytes))
}

export function requireWebSocketEndpoint(raw: unknown): string {
  const endpoint = stringValue(raw)
  if (!endpoint || /[\s\u0000-\u001f]/.test(endpoint)) throw new PairingError('网关地址无效')
  const match = /^(wss?):\/\/([^/?#]+)(\/[^?#]*)?$/.exec(endpoint)
  if (!match) throw new PairingError('网关地址必须使用 ws:// 或 wss://，且不能携带凭证')
  const authority = match[2]
  if (!authority || authority.includes('@') || authority.startsWith(':') || authority.endsWith(':')) {
    throw new PairingError('网关地址必须使用 ws:// 或 wss://，且不能携带凭证')
  }
  const hostPart = authority.replace(/^\[[^\]]+\](:\d+)?$/, '').split(':')[0] || authority
  if (!hostPart) throw new PairingError('网关地址无效')
  return endpoint
}

/** 微信小程序不保证提供 TextDecoder，这里只为配对 JSON 做严格 UTF-8 解码。 */
function utf8Decode(bytes: Uint8Array): string {
  let output = ''
  let index = 0
  while (index < bytes.length) {
    const first = bytes[index]
    if (first < 0x80) {
      output += String.fromCharCode(first)
      index += 1
      continue
    }
    let extra = 0
    let codePoint = 0
    if (first >= 0xc2 && first <= 0xdf) { extra = 1; codePoint = first & 0x1f }
    else if (first >= 0xe0 && first <= 0xef) { extra = 2; codePoint = first & 0x0f }
    else if (first >= 0xf0 && first <= 0xf4) { extra = 3; codePoint = first & 0x07 }
    else throw new PairingError('配对载荷不是合法 UTF-8')

    if (index + extra >= bytes.length + 0 && index + extra > bytes.length - 1) {
      throw new PairingError('配对载荷不是合法 UTF-8')
    }
    for (let offset = 1; offset <= extra; offset += 1) {
      const next = bytes[index + offset]
      if (next === undefined || (next & 0xc0) !== 0x80) throw new PairingError('配对载荷不是合法 UTF-8')
      codePoint = (codePoint << 6) | (next & 0x3f)
    }
    if (codePoint > 0x10ffff) throw new PairingError('配对载荷不是合法 UTF-8')
    output += String.fromCodePoint(codePoint)
    index += extra + 1
  }
  return output
}

export function parsePairingPayload(rawValue: string, nowMs: number): PairingPayload {
  try {
    const raw = rawValue.trim()
    const parsed = objectValue(JSON.parse(decodeBase64Url(raw)))
    if (!parsed || parsed.version !== 2) throw new PairingError('仅支持 version 2 配对载荷')
    const pairingCode = stringValue(parsed.pairingCode)
    if (!pairingCode || /[\s,]/.test(pairingCode)) throw new PairingError('一次性配对码无效')
    if (typeof parsed.expiresAt !== 'number' || !Number.isFinite(parsed.expiresAt) || parsed.expiresAt <= nowMs) {
      throw new PairingError('配对码已过期，请重新生成')
    }
    const publicUrl = requireWebSocketEndpoint(parsed.publicUrl)
    const endpoints = parsed.endpoints === undefined ? undefined : arrayValue(parsed.endpoints).map(requireWebSocketEndpoint)
    if (endpoints && (endpoints.length > 16 || endpoints.some(item => item.length > 2048))) {
      throw new PairingError('网关地址列表无效')
    }
    return {
      version: 2, publicUrl, pairingCode, expiresAt: parsed.expiresAt,
      ...(publicUrl.startsWith('wss://') && parsed.authorizationHeader === true ? {authorizationHeader: true} : {}),
      gatewayId: stringValue(parsed.gatewayId), gatewayName: stringValue(parsed.gatewayName), endpoints,
    }
  } catch (error) {
    if (error instanceof PairingError) throw error
    throw new PairingError('无法解析配对载荷，请扫描 WebUI 生成的二维码')
  }
}

export function parseScannedPairingPayload(scan: {result?: string; rawData?: string}, nowMs: number): PairingPayload {
  const text = stringValue(scan.result)?.trim() ?? ''
  let textError: unknown
  if (isBase64Url(text)) {
    try { return parsePairingPayload(text, nowMs) } catch (error) { textError = error }
  }

  // 微信的 rawData 是扫码原始字节的外层 Base64，解开后仍按原配对格式校验。
  const rawData = stringValue(scan.rawData)?.trim() ?? ''
  let original = ''
  if (rawData) {
    try {
      original = decodeBase64Url(rawData.replace(/\+/g, '-').replace(/\//g, '_').replace(/={1,2}$/, '')).trim()
    } catch { /* 原始数据也可能不可读。 */ }
  }
  if (original !== text && isBase64Url(original)) return parsePairingPayload(original, nowMs)
  if (textError) throw textError
  throw new PairingError(text || rawData
    ? '请扫描 DSH「移动设备」生成的配对二维码，或粘贴配对字符串'
    : '微信没有返回二维码内容，请重新扫码或改用手动配对')
}

/** 微信小程序不保证提供 TextEncoder，未配对的代理项编码为替换字符。 */
function utf8Encode(text: string): number[] {
  const bytes: number[] = []
  for (const character of text) {
    let codePoint = character.codePointAt(0)!
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) codePoint = 0xfffd
    if (codePoint < 0x80) {
      bytes.push(codePoint)
    } else if (codePoint < 0x800) {
      bytes.push(0xc0 | (codePoint >> 6), 0x80 | (codePoint & 0x3f))
    } else if (codePoint < 0x10000) {
      bytes.push(0xe0 | (codePoint >> 12), 0x80 | ((codePoint >> 6) & 0x3f), 0x80 | (codePoint & 0x3f))
    } else {
      bytes.push(
        0xf0 | (codePoint >> 18),
        0x80 | ((codePoint >> 12) & 0x3f),
        0x80 | ((codePoint >> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      )
    }
  }
  return bytes
}

export function encodeBase64Url(text: string): string {
  const bytes = utf8Encode(text)
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  let output = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const value = (bytes[index] << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0)
    output += alphabet[(value >> 18) & 63] + alphabet[(value >> 12) & 63]
    if (index + 1 < bytes.length) output += alphabet[(value >> 6) & 63]
    if (index + 2 < bytes.length) output += alphabet[value & 63]
  }
  return output
}
