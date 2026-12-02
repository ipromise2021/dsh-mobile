import { AppStore } from './app-store'
import { CredentialStore } from '../platform/storage'
import { PreferencesStore } from '../platform/preferences'

declare const wx: {
  connectSocket(options: {
    url: string
    protocols: string[]
    success?: () => void
    fail?: (error: {errMsg?: string}) => void
  }): {
    onOpen(callback: () => void): void
    onMessage(callback: (event: {data: string}) => void): void
    onClose(callback: (event: {code: number}) => void): void
    onError(callback: () => void): void
    send(options: {data: string}): void
    close(options?: {code?: number}): void
  }
}

const credentialStore = new CredentialStore()

export const appStore = new AppStore({
  createSocket({url, protocols}) {
    const task = wx.connectSocket({url, protocols})
    const socket = {
      onOpen: undefined as (() => void) | undefined,
      onMessage: undefined as ((data: string) => void) | undefined,
      onClose: undefined as ((code: number) => void) | undefined,
      onError: undefined as (() => void) | undefined,
      send(data: string) { task.send({data}) },
      close() { task.close() },
    }
    task.onOpen(() => socket.onOpen?.())
    task.onMessage(event => socket.onMessage?.(event.data))
    task.onClose(event => socket.onClose?.(event.code))
    task.onError(() => socket.onError?.())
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
