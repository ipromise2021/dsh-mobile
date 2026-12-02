import { afterEach, describe, expect, it, vi } from 'vitest'
import { CredentialStore, MemoryKeyValueStorage } from '../src/platform/storage'

describe('CredentialStore', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('通过微信同步存储接口使用字符串键', () => {
    const wx = {
      getStorageSync: vi.fn().mockReturnValue(''),
      setStorageSync: vi.fn(),
      removeStorageSync: vi.fn(),
    }
    vi.stubGlobal('wx', wx)
    const store = new CredentialStore()
    const installationId = store.getOrCreateInstallationId()
    store.clear()

    expect.soft(wx.setStorageSync).toHaveBeenCalledWith('dsh.installation-id', installationId)
    expect.soft(wx.removeStorageSync).toHaveBeenCalledWith('dsh.connection')
  })

  it('复用安装 ID，并单独保存及清除连接凭证', () => {
    const storage = new MemoryKeyValueStorage()
    const store = new CredentialStore(storage)
    const installationId = store.getOrCreateInstallationId()
    expect(store.getOrCreateInstallationId()).toBe(installationId)
    expect(installationId).toMatch(/^[a-f0-9-]{36}$/)

    const connection = {
      endpoint: 'wss://gateway.example.com/ws/mobile',
      token: 'test-only-token',
      gatewayName: '个人电脑',
      deviceName: '微信小程序',
    }
    store.save(connection)
    expect(store.load()).toEqual(connection)
    expect(storage.getItem('dsh.installation-id')).toBe(installationId)
    store.clear()
    expect(store.load()).toBeNull()
    expect(store.getOrCreateInstallationId()).toBe(installationId)
  })
})
