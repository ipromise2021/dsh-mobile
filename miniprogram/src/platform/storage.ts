import type { StoredConnection } from '../gateway/types'

export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export class MemoryKeyValueStorage implements KeyValueStorage {
  private values = new Map<string, string>()
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
  removeItem(key: string) { this.values.delete(key) }
}

declare const wx: {
  getStorageSync(key: string): unknown
  setStorageSync(key: string, data: string): void
  removeStorageSync(key: string): void
}

class WeChatKeyValueStorage implements KeyValueStorage {
  getItem(key: string) {
    const value = wx.getStorageSync(key)
    return typeof value === 'string' && value ? value : null
  }
  setItem(key: string, value: string) { wx.setStorageSync(key, value) }
  removeItem(key: string) { wx.removeStorageSync(key) }
}

export class CredentialStore {
  constructor(private storage: KeyValueStorage = new WeChatKeyValueStorage()) {}

  /** 偏好等非敏感配置与凭证共用同一存储后端，但使用独立键。 */
  storageAccess(): KeyValueStorage {
    return this.storage
  }

  getOrCreateInstallationId(): string {
    const existing = this.storage.getItem('dsh.installation-id')
    if (existing) return existing
    const id = randomUuid()
    this.storage.setItem('dsh.installation-id', id)
    return id
  }

  load(): StoredConnection | null {
    const raw = this.storage.getItem('dsh.connection')
    if (!raw) return null
    try {
      const value = JSON.parse(raw) as Partial<StoredConnection>
      return value.endpoint && value.token && value.deviceName ? value as StoredConnection : null
    } catch { return null }
  }

  save(connection: StoredConnection): void {
    this.storage.setItem('dsh.connection', JSON.stringify(connection))
  }

  clear(): void { this.storage.removeItem('dsh.connection') }
}

/** 小程序运行环境不保证提供 crypto.randomUUID，因此使用十六进制随机源兜底。 */
function randomUuid(): string {
  const bytes = new Uint8Array(16)
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes)
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256)
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
