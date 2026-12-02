import { encodeBase64Url } from './pairing'
import type { GatewayFrame, PairingPayload, StoredConnection } from './types'

export interface SocketLike {
  onOpen?: () => void
  onMessage?: (data: string) => void
  onClose?: (code: number) => void
  onError?: () => void
  send(data: string): void
  close(): void
}

export type ConnectionState =
  | 'idle' | 'connecting' | 'paired' | 'connected' | 'reconnecting' | 'failed' | 'closed'

export interface ConnectionOptions {
  createSocket(options: {url: string; protocols: string[]}): SocketLike
  installationId: string
  deviceName: string
  loadCredential(): StoredConnection | null
  saveCredential(connection: StoredConnection): void
  clearCredential(): void
  onState?(state: ConnectionState): void
  onFrame?(frame: GatewayFrame): void
  onCredential?(connection: StoredConnection): void
}

const RECONNECT_DELAYS = [1_000, 2_000, 4_000, 8_000, 15_000]

export class GatewayConnection {
  state: ConnectionState = 'idle'
  endpoint: string | null = null
  capabilities: string[] = []
  protocol: number | null = null
  lastError: string | null = null

  private socket: SocketLike | null = null
  private generation = 0
  private reconnectAttempt = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private manualClose = false
  private expectedGatewayId: string | null = null

  constructor(private options: ConnectionOptions) {}

  private setState(state: ConnectionState) {
    this.state = state
    this.options.onState?.(state)
  }

  private protocolList(mode: string[]): string[] {
    return ['dsh-mobile-v1', ...mode,
      `dsh-device.${this.options.installationId}`,
      `dsh-device-name.${encodeBase64Url(this.options.deviceName)}`]
  }

  private open(mode: string[], endpoint: string): SocketLike {
    this.cancelReconnect()
    this.generation += 1
    const generation = this.generation
    this.socket?.close()
    this.endpoint = endpoint
    this.setState(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting')
    const socket = this.options.createSocket({url: endpoint, protocols: this.protocolList(mode)})
    this.socket = socket

    socket.onOpen = () => {
      if (generation !== this.generation) return
    }
    socket.onMessage = data => {
      if (generation !== this.generation) return
      this.handleMessage(data)
    }
    socket.onClose = code => {
      if (generation !== this.generation) return
      this.socket = null
      if (this.manualClose) { this.setState('closed'); return }
      if (code === 4004) { this.manualClose = true; this.setState('closed'); return }
      if (code === 4003) {
        // 服务端重新开启鉴权：保留已配对凭证，等待用户手动重连。
        this.lastError = '网关已重新开启设备鉴权，请重新连接'
        this.setState('failed')
        return
      }
      if (code === 4001) {
        this.options.clearCredential()
        this.lastError = '凭证已失效，请重新配对'
        this.setState('failed')
        return
      }
      this.scheduleReconnect()
    }
    socket.onError = () => {
      if (generation !== this.generation) return
    }
    return socket
  }

  private handleMessage(data: string) {
    let frame: GatewayFrame
    try { frame = JSON.parse(data) as GatewayFrame } catch { return }
    if (!frame || typeof frame.kind !== 'string') return

    if (frame.kind === 'paired') {
      const token = typeof frame.token === 'string' ? frame.token : ''
      if (!token) return
      const connection: StoredConnection = {
        endpoint: this.endpoint!,
        token,
        gatewayId: typeof frame.gatewayId === 'string' ? frame.gatewayId : undefined,
        gatewayName: typeof frame.gatewayName === 'string' ? frame.gatewayName : undefined,
        deviceName: this.options.deviceName,
      }
      this.options.saveCredential(connection)
      this.options.onCredential?.(connection)
      this.setState('paired')
      return
    }

    if (frame.kind === 'hello') {
      const authenticated = frame.authenticated !== false
      if (!authenticated) {
        this.lastError = '网关未鉴权，请重新配对'
        this.setState('failed')
        return
      }
      const gatewayId = typeof frame.gatewayId === 'string' ? frame.gatewayId : null
      if (this.expectedGatewayId && gatewayId && this.expectedGatewayId !== gatewayId) {
        this.options.clearCredential()
        this.lastError = '网关身份不匹配'
        this.setState('failed')
        return
      }
      this.protocol = typeof frame.protocol === 'number' ? frame.protocol : null
      this.capabilities = Array.isArray(frame.capabilities) ? frame.capabilities as string[] : []
      this.reconnectAttempt = 0
      this.setState('connected')
      this.options.onFrame?.(frame)
      return
    }

    this.options.onFrame?.(frame)
  }

  private scheduleReconnect() {
    if (this.manualClose) return
    if (!this.options.loadCredential()) { this.setState('failed'); return }
    const delay = RECONNECT_DELAYS[Math.min(this.reconnectAttempt, RECONNECT_DELAYS.length - 1)]
    this.reconnectAttempt += 1
    this.setState('reconnecting')
    this.cancelReconnect()
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      const stored = this.options.loadCredential()
      if (stored && !this.manualClose) {
        this.open([`dsh-auth.${stored.token}`], stored.endpoint)
      }
    }, delay)
  }

  private cancelReconnect() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
  }

  async pair(payload: PairingPayload): Promise<void> {
    this.manualClose = false
    this.expectedGatewayId = payload.gatewayId ?? null
    this.reconnectAttempt = 0
    this.open([`dsh-pair.${payload.pairingCode}`], payload.publicUrl)
  }

  async connectStored(): Promise<boolean> {
    const stored = this.options.loadCredential()
    if (!stored) return false
    this.manualClose = false
    this.expectedGatewayId = stored.gatewayId ?? null
    this.reconnectAttempt = 0
    this.open([`dsh-auth.${stored.token}`], stored.endpoint)
    return true
  }

  async resume(): Promise<boolean> {
    if (this.manualClose) return false
    return this.connectStored()
  }

  send(frame: object): boolean {
    if (this.state !== 'connected' || !this.socket) return false
    this.socket.send(JSON.stringify(frame))
    return true
  }

  close(): void {
    this.manualClose = true
    this.generation += 1
    this.cancelReconnect()
    this.socket?.close()
    this.socket = null
    this.setState('closed')
  }
}
