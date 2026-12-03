import { AppStore } from './app-store'
import { CredentialStore } from '../platform/storage'
import { PreferencesStore } from '../platform/preferences'
import type { SocketLike } from '../gateway/connection'

type NativeSocketError = {errMsg?: string; errno?: number; errCode?: number}

declare const wx: {
  connectSocket(options: {
    url: string
    protocols: string[]
    header: Record<string, string>
    success?: () => void
    fail?: (error: NativeSocketError) => void
  }): {
    onOpen(callback: () => void): void
    onMessage(callback: (event: {data: string}) => void): void
    onClose(callback: (event: {code: number}) => void): void
    onError(callback: (error?: NativeSocketError) => void): void
    send(options: {data: string}): void
    close(options?: {fail?: () => void}): void | Promise<void>
  } | undefined
}

const credentialStore = new CredentialStore()

export const appStore = new AppStore({
  createSocket(options) {
    let closed = false
    const socket: SocketLike = {
      send(data) { task?.send({data}) },
      close() {
        if (closed || !task) return
        closed = true
        try {
          void Promise.resolve(task.close({fail() {}})).catch(() => {})
        } catch { /* 微信可能已回收底层任务。 */ }
      },
    }
    const reportError = (source: 'wx.connectSocket.fail' | 'SocketTask.onError', error?: NativeSocketError) => {
      socket.onError?.(error?.errMsg, error?.errno ?? error?.errCode, source)
    }
    const task = wx.connectSocket({...options, fail: error => {
      closed = true
      // 微信可能在返回 SocketTask 前就拒绝请求，等上层绑定回调再通知。
      void Promise.resolve().then(() => reportError('wx.connectSocket.fail', error))
    }})
    task?.onOpen(() => socket.onOpen?.())
    task?.onMessage(event => socket.onMessage?.(event.data))
    task?.onClose(event => { closed = true; socket.onClose?.(event.code) })
    task?.onError(error => reportError('SocketTask.onError', error))
    return socket
  },
  installationId: credentialStore.getOrCreateInstallationId(),
  deviceName: '微信小程序',
  credential: credentialStore.load(),
  saveCredential: connection => credentialStore.save(connection),
  clearCredential: () => credentialStore.clear(),
})

// 以微信系统配色初始化，用户可在设置中覆盖。
const wxSystemInfo = (wx as unknown as {
  getSystemInfoSync?: () => {theme?: string}
}).getSystemInfoSync
let systemIsDark = false
try {
  systemIsDark = wxSystemInfo?.()?.theme === 'dark'
} catch {
  systemIsDark = false
}
appStore.attachPreferences(new PreferencesStore(credentialStore.storageAccess()), systemIsDark)
