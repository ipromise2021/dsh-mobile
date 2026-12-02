import { describe, expect, it, vi } from 'vitest'
import { GatewayConnection, type SocketLike } from '../src/gateway/connection'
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
  onError?: () => void
  constructor(public options: {url: string; protocols: string[]}) { FakeSocket.instances.push(this) }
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
    expect(Object.keys(socket.options)).not.toContain('header')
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
