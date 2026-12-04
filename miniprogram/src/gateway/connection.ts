import { encodeBase64Url } from './pairing'
import { createRequestId } from './requests'
import type { GatewayFrame, PairingPayload, StoredConnection } from './types'

export interface SocketLike {
  onOpen?: () => void
  onMessage?: (data: string) => void
  onClose?: (code: number) => void
  onError?: (message?: string, errno?: number, source?: 'wx.connectSocket.fail' | 'SocketTask.onError') => void
  send(data: string): void
  close(): void
}

export type ConnectionState =
  | 'idle' | 'connecting' | 'paired' | 'connected' | 'reconnecting' | 'failed' | 'closed'

export interface ConnectionOptions {
  createSocket(options: {url: string; protocols: string[]; header: Record<string, string>}): SocketLike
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
const HANDSHAKE_TIMEOUT_MS = 12_000

function socketErrorMessage(message = '', errno?: number): string {
  if (/not in (?:the )?(?:legal )?domain list|合法域名/i.test(message)) {
    return '微信拒绝了网关地址，请在小程序后台添加 socket 合法域名'
  }
  if (/\b(?:ssl|tls|cert(?:ificate)?)\b|证书/i.test(message)) {
    return '网关 TLS 校验失败，请检查域名证书和手机网络'
  }
  if (/\b401\b/.test(message)) return '网关拒绝了设备凭证，请生成新的二维码重新配对'
  if (/\b(?:502|503|530)\b/.test(message)) return '公网网关暂不可用，请检查桌面端网关和 Cloudflare Tunnel'
  const networkCode = /(?:^|\bnet::)(ERR_[A-Z0-9_]{2,48})\b/.exec(message)?.[1]
  const details = [networkCode, Number.isSafeInteger(errno) ? String(errno) : undefined].filter(Boolean)
  const hint = details.length > 0 ? `（${details.join(' · ')}）` : ''
  return `无法连接网关${hint}，请检查手机网络和网关地址后重试`
}

export class GatewayConnection {
  state: ConnectionState = 'idle'
  endpoint: string | null = null
  capabilities: string[] = []
  protocol: number | null = null
  lastError: string | null = null

  private socket: SocketLike | null = null
  private generation = 0
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null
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

  private open(credential: string, endpoint: string, {
    pairing = false, retry = true, authorizationHeader = false, attemptId = createRequestId('reconnect'),
  } = {}): void {
    this.cancelReconnect()
    this.closeSocket()
    const generation = this.generation
    this.lastError = null
    this.endpoint = endpoint
    this.setState(this.reconnectAttempt > 0 ? 'reconnecting' : 'connecting')
    const useHeader = authorizationHeader === true && endpoint.startsWith('wss://')
    const mode = useHeader ? [] : [`${pairing ? 'dsh-pair' : 'dsh-auth'}.${credential}`]
    const startedAt = Date.now()
    console.info('[DSH 网关]', attemptId, '连接开始', {
      transport: endpoint.startsWith('wss://') ? 'wss' : 'ws', auth: useHeader ? 'authorization' : 'subprotocol',
    })
    const socket = this.options.createSocket({
      url: endpoint, protocols: this.protocolList(mode),
      header: {
        'X-DSH-Attempt-ID': attemptId,
        ...(useHeader ? {Authorization: `${pairing ? 'Pair' : 'Bearer'} ${credential}`} : {}),
      },
    })
    this.socket = socket
    let opened = false

    const failHandshake = (message: string, stage: string, errno?: number, unauthorized = false) => {
      if (generation !== this.generation || this.socket !== socket || this.state === 'connected') return
      console.warn('[DSH 网关]', attemptId, '连接失败', {
        stage, opened, elapsedMs: Date.now() - startedAt, message,
        ...(Number.isSafeInteger(errno) ? {errno} : {}),
      })
      this.lastError = message
      this.closeSocket()
      if (unauthorized && !pairing) this.options.clearCredential()
      if (pairing || !retry || unauthorized) this.setState('failed')
      else this.scheduleReconnect()
    }

    socket.onOpen = () => {
      if (generation !== this.generation) return
      opened = true
      console.info('[DSH 网关]', attemptId, 'WebSocket 已打开', {elapsedMs: Date.now() - startedAt})
    }
    socket.onMessage = data => {
      if (generation !== this.generation || this.socket !== socket) return
      const previousState = this.state
      this.handleMessage(data, useHeader)
      if (this.state === previousState) return
      if (this.state === 'connected') console.info('[DSH 网关]', attemptId, '网关已确认连接', {elapsedMs: Date.now() - startedAt})
      if (this.state === 'failed') console.warn('[DSH 网关]', attemptId, '网关确认失败', {message: this.lastError})
    }
    socket.onClose = code => {
      if (generation !== this.generation || this.socket !== socket) return
      console.info('[DSH 网关]', attemptId, 'WebSocket 已断开', {
        code: Number.isSafeInteger(code) ? code : undefined, opened, elapsedMs: Date.now() - startedAt,
      })
      this.cancelHandshake()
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
        if (!pairing) this.options.clearCredential()
        this.lastError = '凭证已失效，请重新配对'
        this.setState('failed')
        return
      }
      if (this.state !== 'connected' && (pairing || !retry)) {
        this.lastError = pairing ? '网关在配对完成前断开，请检查连接后重试' : '自动连接已断开，请检查连接后重试'
        this.setState('failed')
        return
      }
      this.scheduleReconnect()
    }
    socket.onError = (message, errno, source) => {
      const unauthorized = /\b(?:http(?:\/[\d.]+)?|(?:response|status)(?: code)?)[\s:]+401\b/i.test(message ?? '')
      failHandshake(socketErrorMessage(message, errno), source ?? 'socket-error', errno, unauthorized)
    }
    this.handshakeTimer = setTimeout(() => {
      const timeout = !retry && !pairing ? '自动连接超时' : '连接网关超时'
      failHandshake(`${timeout}，${opened ? '未收到网关确认' : '请检查手机网络和网关地址'}`, 'timeout')
    }, HANDSHAKE_TIMEOUT_MS)
  }

  private handleMessage(data: string, authorizationHeader: boolean) {
    let frame: GatewayFrame
    try { frame = JSON.parse(data) as GatewayFrame } catch { return }
    if (!frame || typeof frame.kind !== 'string') return

    if (frame.kind === 'paired') {
      const token = typeof frame.token === 'string' ? frame.token : ''
      if (!token) return
      const connection: StoredConnection = {
        endpoint: this.endpoint!,
        token,
        ...(authorizationHeader ? {authorizationHeader: true} : {}),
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
      this.cancelHandshake()
      const authenticated = frame.authenticated !== false
      if (!authenticated) {
        this.lastError = '网关未鉴权，请重新配对'
        this.closeSocket()
        this.setState('failed')
        return
      }
      const gatewayId = typeof frame.gatewayId === 'string' ? frame.gatewayId : null
      if (this.expectedGatewayId && gatewayId && this.expectedGatewayId !== gatewayId) {
        this.options.clearCredential()
        this.lastError = '网关身份不匹配'
        this.closeSocket()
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
        this.open(stored.token, stored.endpoint, {authorizationHeader: stored.authorizationHeader})
      }
    }, delay)
  }

  private cancelReconnect() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
  }

  private cancelHandshake() {
    if (this.handshakeTimer !== null) clearTimeout(this.handshakeTimer)
    this.handshakeTimer = null
  }

  private closeSocket() {
    this.generation += 1
    this.cancelHandshake()
    const socket = this.socket
    this.socket = null
    socket?.close()
  }

  async pair(payload: PairingPayload, attemptId = createRequestId('manual')): Promise<void> {
    this.manualClose = false
    this.expectedGatewayId = payload.gatewayId ?? null
    this.reconnectAttempt = 0
    this.open(payload.pairingCode, payload.publicUrl, {pairing: true, authorizationHeader: payload.authorizationHeader, attemptId})
  }

  async connectStored({retry = true} = {}): Promise<boolean> {
    const stored = this.options.loadCredential()
    if (!stored) return false
    this.manualClose = false
    this.expectedGatewayId = stored.gatewayId ?? null
    this.reconnectAttempt = 0
    this.open(stored.token, stored.endpoint, {retry, authorizationHeader: stored.authorizationHeader})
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
    this.cancelReconnect()
    this.closeSocket()
    this.setState('closed')
  }
}
