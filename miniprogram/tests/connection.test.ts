import { describe, expect, it, vi } from 'vitest'
import { GatewayConnection, type ConnectionOptions, type SocketLike } from '../src/gateway/connection'
import { encodeBase64Url, parsePairingPayload } from '../src/gateway/pairing'
import type { PairingPayload, StoredConnection } from '../src/gateway/types'

const payload: PairingPayload = {
  version: 2,
  publicUrl: 'wss://gateway.example.com/ws/mobile',
  pairingCode: 'test-only-code',
  expiresAt: Date.now() + 60_000,
  gatewayName: '个人电脑',
}

class FakeSocket implements SocketLike {
  static instances: FakeSocket[] = []
  sent: string[] = []
  closed = false
  onOpen?: () => void
  onMessage?: (data: string) => void
  onClose?: (code: number) => void
  onError?: (message?: string, errno?: number) => void
  constructor(public options: Parameters<ConnectionOptions['createSocket']>[0]) { FakeSocket.instances.push(this) }
  send(data: string) { this.sent.push(data) }
  close() { this.closed = true; this.onClose?.(1000) }
}

function createConnection(overrides: {token?: string} = {}) {
  const stored: StoredConnection | null = overrides.token
    ? {endpoint: payload.publicUrl, token: overrides.token, deviceName: '微信小程序'}
    : null
  const states: string[] = []
  const frames: unknown[] = []
  const connection = new GatewayConnection({
    createSocket: options => new FakeSocket(options),
    installationId: 'install-id-1',
    deviceName: '微信小程序',
    loadCredential: () => stored,
    saveCredential: vi.fn(),
    clearCredential: vi.fn(),
    onState: state => states.push(state),
    onFrame: frame => frames.push(frame),
  })
  return {connection, states, frames}
}

describe('GatewayConnection', () => {
  it('首页自动连接超时后反馈失败且不继续拨号，已保存凭证仍可手动重连', async () => {
    vi.useFakeTimers()
    try {
      const {connection} = createConnection({token: 'previous-token'})
      await connection.connectStored({retry: false})
      const socket = FakeSocket.instances.at(-1)
      await vi.advanceTimersByTimeAsync(12_000)
      expect(connection.state).toBe('failed')
      expect(connection.lastError).toContain('自动连接超时')
      expect(socket?.closed).toBe(true)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(FakeSocket.instances.at(-1)).toBe(socket)
      expect(await connection.connectStored()).toBe(true)
      expect(FakeSocket.instances.at(-1)?.options.protocols).toContain('dsh-auth.previous-token')
      connection.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('通用扫码错误仅携带可分享的网络错误码', async () => {
    const {connection} = createConnection()
    await connection.pair(payload)
    FakeSocket.instances.at(-1)!.onError?.('connectSocket:fail net::ERR_CONNECTION_REFUSED opaque-private-value', 600003)
    expect(connection.lastError).toContain('ERR_CONNECTION_REFUSED')
    expect(connection.lastError).toContain('600003')
    expect(connection.lastError).not.toContain('opaque-private-value')
  })

  it('记录扫码握手的编号和网络错误码，隐藏微信原始错误中的凭证和地址', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {connection} = createConnection()
    const attemptId = 'scan-m0000001-a'
    try {
      await connection.pair(payload, attemptId)
      const socket = FakeSocket.instances.at(-1)!
      const failure = `net::ERR_CONNECTION_REFUSED ${payload.publicUrl} ${payload.pairingCode}`
      socket.onError?.(failure, 600003)
      expect(socket.options).toMatchObject({header: {'X-DSH-Attempt-ID': attemptId}})
      expect(warning).toHaveBeenCalledWith('[DSH 网关]', attemptId, '连接失败', expect.objectContaining({
        opened: false, message: expect.stringContaining('ERR_CONNECTION_REFUSED'),
      }))
      const logs = JSON.stringify(warning.mock.calls)
      expect(logs).toContain('600003')
      expect(logs).not.toContain(payload.pairingCode)
      expect(logs).not.toContain(payload.publicUrl)
    } finally {
      warning.mockRestore()
      connection.close()
    }
  })

  it('微信拒绝连接时立即结束配对，并把域名限制报告给用户', async () => {
    const {connection} = createConnection()
    await connection.pair(payload)
    const socket = FakeSocket.instances.at(-1)!
    socket.onError?.('connectSocket:fail url not in domain list; opaque-private-value')
    expect(connection.state).toBe('failed')
    expect(connection.lastError).toContain('socket 合法域名')
    expect(connection.lastError).not.toContain('opaque-private-value')
    expect(socket.closed).toBe(true)
  })

  it('微信在返回 SocketTask 前拒绝时，配对页面快照也能拿到错误', async () => {
    vi.resetModules()
    vi.stubGlobal('wx', {
      getStorageSync: () => '',
      setStorageSync: vi.fn(),
      connectSocket: ({fail}: {fail(error: {errMsg: string}): void}) => {
        fail({errMsg: 'connectSocket:fail url not in domain list'})
        return undefined
      },
    })
    try {
      const {appStore} = await import('../src/store/instance')
      await appStore.pair(payload)
      expect(appStore.snapshot.connectionState).toBe('failed')
      expect(appStore.snapshot.error).toContain('socket 合法域名')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('微信按公网二维码声明用 Authorization 配对，并用保存的令牌重新连接', async () => {
    vi.resetModules()
    const storage = new Map<string, string>()
    let onMessage: ((event: {data: string}) => void) | undefined
    const connectSocket = vi.fn((_options: {url: string; protocols: string[]; header?: Record<string, string>}) => ({
      onOpen() {}, onClose() {}, onError() {}, send() {}, close() {},
      onMessage(callback: typeof onMessage) { onMessage = callback },
    }))
    vi.stubGlobal('wx', {
      getStorageSync: (key: string) => storage.get(key),
      setStorageSync: (key: string, value: string) => storage.set(key, value),
      connectSocket,
    })
    try {
      const {appStore} = await import('../src/store/instance')
      const publicPairing = {...payload, authorizationHeader: true}
      await appStore.pair(parsePairingPayload(encodeBase64Url(JSON.stringify(publicPairing)), Date.now()))
      expect(connectSocket.mock.calls[0]?.[0]).toMatchObject({
        url: payload.publicUrl, header: {Authorization: `Pair ${payload.pairingCode}`},
      })
      expect(connectSocket.mock.calls[0]?.[0].protocols).not.toContain(`dsh-pair.${payload.pairingCode}`)
      onMessage?.({data: JSON.stringify({kind: 'paired', token: 'stored-token'})})
      appStore.disconnect()

      vi.resetModules()
      const {appStore: reopened} = await import('../src/store/instance')
      expect(await reopened.connectStored()).toBe(true)
      expect(connectSocket.mock.calls[1]?.[0]).toMatchObject({
        url: payload.publicUrl, header: {Authorization: 'Bearer stored-token'},
      })
      expect(connectSocket.mock.calls[1]?.[0].protocols).not.toContain('dsh-auth.stored-token')
      reopened.disconnect()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('微信已回收任务时，关闭失败不会盖过原来的连接错误', async () => {
    vi.resetModules()
    let onError: ((error: {errMsg: string; errno?: number}) => void) | undefined
    const close = vi.fn(async () => {
      throw new Error('closeSocket:fail wcwss taskID not exist')
    })
    vi.stubGlobal('wx', {
      getStorageSync: () => '', setStorageSync: vi.fn(),
      connectSocket: () => ({
        onOpen() {}, onMessage() {}, onClose() {}, send() {}, close,
        onError(callback: typeof onError) { onError = callback },
      }),
    })
    try {
      const {appStore} = await import('../src/store/instance')
      await appStore.pair(payload)
      onError?.({errMsg: 'WebSocket error', errno: 600003})
      await Promise.resolve()
      expect(close).toHaveBeenCalledTimes(1)
      expect(appStore.snapshot.connectionState).toBe('failed')
      expect(appStore.snapshot.error).toContain('600003')
      appStore.disconnect()
      expect(close).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('WebSocket 打开但没有收到网关确认时，配对超时并保留旧凭证供手动重连', async () => {
    vi.useFakeTimers()
    try {
      const {connection} = createConnection({token: 'previous-token'})
      await connection.pair(payload)
      const socket = FakeSocket.instances.at(-1)!
      socket.onOpen?.()
      await vi.advanceTimersByTimeAsync(12_000)
      expect(connection.state).toBe('failed')
      expect(connection.lastError).toContain('未收到网关确认')
      expect(socket.closed).toBe(true)
      expect(await connection.connectStored()).toBe(true)
      expect(FakeSocket.instances.at(-1)?.options.protocols).toContain('dsh-auth.previous-token')
      connection.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('配对握手异常关闭时不会自动重连上次的网关', async () => {
    vi.useFakeTimers()
    try {
      const {connection} = createConnection({token: 'previous-token'})
      await connection.pair(payload)
      const socket = FakeSocket.instances.at(-1)!
      socket.onClose?.(1006)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(connection.state).toBe('failed')
      expect(FakeSocket.instances.at(-1)).toBe(socket)
    } finally {
      vi.useRealTimers()
    }
  })

  it('配对时使用设备子协议并在 paired 后保存 token', async () => {
    const {connection} = createConnection()
    await connection.pair(payload)
    const socket = FakeSocket.instances.at(-1)!
    expect(socket.options.url).toBe(payload.publicUrl)
    expect(socket.options.protocols).toEqual([
      'dsh-mobile-v1',
      `dsh-pair.${payload.pairingCode}`,
      'dsh-device.install-id-1',
      'dsh-device-name.5b6u5L-h5bCP56iL5bqP',
    ])
    socket.onOpen?.()
    socket.onMessage?.(JSON.stringify({kind: 'paired', token: 'token-1', device: {id: 'install-id-1'}}))
    socket.onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true, capabilities: []}))
    expect(connection.state).toBe('connected')
  })

  it('鉴权连接使用 dsh-auth 子协议且不发送 control 通道头', async () => {
    const {connection} = createConnection({token: 'stored-token'})
    await connection.connectStored()
    const socket = FakeSocket.instances.at(-1)!
    expect(socket.options.protocols).toContain('dsh-auth.stored-token')
    expect(socket.options.header).toEqual({'X-DSH-Attempt-ID': expect.stringMatching(/^reconnect-/)})
    socket.onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true, capabilities: []}))
    expect(connection.state).toBe('connected')
  })

  it('连接前不发送业务帧，连接后才转发', async () => {
    const {connection} = createConnection({token: 'stored-token'})
    expect(connection.send({type: 'sessions'})).toBe(false)
    await connection.connectStored()
    const socket = FakeSocket.instances.at(-1)!
    expect(socket.sent).toHaveLength(0)
    socket.onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true, capabilities: []}))
    expect(connection.send({type: 'sessions'})).toBe(true)
    expect(socket.sent).toEqual([JSON.stringify({type: 'sessions'})])
  })

  it('4004 关闭后停止自动重连', async () => {
    const {connection, states} = createConnection({token: 'stored-token'})
    await connection.connectStored()
    const socket = FakeSocket.instances.at(-1)!
    socket.onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true, capabilities: []}))
    socket.onClose?.(4004)
    expect(connection.state).toBe('closed')
    expect(states.at(-1)).toBe('closed')
  })

  it('旧 socket 的迟到消息被忽略', async () => {
    const {connection} = createConnection({token: 'stored-token'})
    await connection.connectStored()
    const first = FakeSocket.instances.at(-1)!
    await connection.resume()
    const second = FakeSocket.instances.at(-1)!
    first.onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true, capabilities: []}))
    expect(connection.state).not.toBe('connected')
    second.onMessage?.(JSON.stringify({kind: 'hello', protocol: 3, authenticated: true, capabilities: []}))
    expect(connection.state).toBe('connected')
  })
})

describe('关闭码语义', () => {
  it('4003 不清除凭证，保留重新连接能力', () => {
    const clearCredential = vi.fn()
    const stored: StoredConnection = {endpoint: payload.publicUrl, token: 'kept', deviceName: '微信小程序'}
    const connection = new GatewayConnection({
      createSocket: options => new FakeSocket(options),
      installationId: 'i', deviceName: '微信小程序',
      loadCredential: () => stored, saveCredential: vi.fn(), clearCredential,
      onState: () => {},
    })
    void connection.connectStored()
    const socket = FakeSocket.instances.at(-1)!
    socket.onClose?.(4003)
    expect(clearCredential).not.toHaveBeenCalled()
  })

  it('重连收到明确的 HTTP 401 时结束重试并清除凭证', async () => {
    vi.useFakeTimers()
    try {
      const clearCredential = vi.fn()
      const connection = new GatewayConnection({
        createSocket: options => new FakeSocket(options),
        installationId: 'install-id-1', deviceName: '微信小程序',
        loadCredential: () => ({endpoint: payload.publicUrl, token: 'old-token', deviceName: '微信小程序'}),
        saveCredential: vi.fn(), clearCredential,
      })
      await connection.connectStored()
      const socket = FakeSocket.instances.at(-1)!
      socket.onError?.('Unexpected response code: 401')
      expect(clearCredential).toHaveBeenCalledOnce()
      expect(connection.state).toBe('failed')
      await vi.advanceTimersByTimeAsync(20_000)
      expect(FakeSocket.instances.at(-1)).toBe(socket)
      connection.close()
    } finally {
      vi.useRealTimers()
    }
  })

  it('仅鉴权失败 4001 时才清除凭证', () => {
    const clearCredential = vi.fn()
    const stored: StoredConnection = {endpoint: payload.publicUrl, token: 'bad', deviceName: '微信小程序'}
    const connection = new GatewayConnection({
      createSocket: options => new FakeSocket(options),
      installationId: 'i', deviceName: '微信小程序',
      loadCredential: () => stored, saveCredential: vi.fn(), clearCredential,
      onState: () => {},
    })
    void connection.connectStored()
    FakeSocket.instances.at(-1)!.onClose?.(4001)
    expect(clearCredential).toHaveBeenCalled()
  })
})
