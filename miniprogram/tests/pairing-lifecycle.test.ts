import {isValidElement, type ReactNode} from 'react'
import {beforeEach, describe, expect, it, vi} from 'vitest'
import {encodeBase64Url} from '../src/gateway/pairing'
import PairingPage from '../src/pages/pairing/index'

const platform = vi.hoisted(() => ({
  show: () => {}, hide: () => {}, unload: () => {},
  scanCode: vi.fn(), pair: vi.fn(),
}))

vi.mock('react', async importOriginal => ({
  ...await importOriginal<typeof import('react')>(),
  useCallback: (callback: unknown) => callback,
  useRef: (current: unknown) => ({current}),
  useEffect: () => {},
  useState: (initial: unknown) => [initial, vi.fn()],
  useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
}))
vi.mock('@tarojs/taro', () => ({
  default: {scanCode: platform.scanCode},
  useDidShow: (callback: () => void) => {platform.show = callback},
  useDidHide: (callback: () => void) => {platform.hide = callback},
  useUnload: (callback: () => void) => {platform.unload = callback},
}))
vi.mock('@tarojs/components', () => ({Button: 'button', Image: 'img', Input: 'input', ScrollView: 'section', Text: 'span', View: 'div'}))
vi.mock('../src/components/AppIcon', () => ({default: () => null}))
vi.mock('../src/platform/page-layout', () => ({usePageLayout: () => ({})}))
vi.mock('../src/store/instance', () => ({appStore: {
  snapshot: {connectionState: 'idle', connected: false},
  subscribe: () => () => {},
  pair: platform.pair,
}}))

type ButtonProps = {className?: string; children?: ReactNode; onClick?: () => Promise<void>}

function findScanAction(node: ReactNode): ButtonProps['onClick'] {
  if (Array.isArray(node)) return node.map(findScanAction).find(Boolean)
  if (!isValidElement<ButtonProps>(node)) return undefined
  if (node.type === 'button' && node.props.className === 'primary-button') return node.props.onClick
  return findScanAction(node.props.children)
}

describe('微信扫码配对的前台时序', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    platform.show = platform.hide = platform.unload = () => {}
  })

  async function scanWhileHidden() {
    const publicUrl = 'wss://gateway.example.com/ws/mobile'
    platform.scanCode.mockImplementationOnce(async () => {
      platform.hide()
      return {result: encodeBase64Url(JSON.stringify({
        version: 2, publicUrl, pairingCode: 'test-only-code', expiresAt: Date.now() + 60_000,
      }))}
    })
    const action = findScanAction(PairingPage())
    expect(action).toBeTypeOf('function')
    await action?.()
    return publicUrl
  }

  it('页面隐藏时收到扫码结果，回到前台后只开始配对一次', async () => {
    const publicUrl = await scanWhileHidden()
    expect(platform.pair).not.toHaveBeenCalled()

    platform.show()
    platform.show()
    expect(platform.pair).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({publicUrl}), expect.stringMatching(/^scan-/))
  })

  it('页面卸载后丢弃等待前台的配对结果', async () => {
    await scanWhileHidden()
    platform.unload()
    platform.show()
    expect(platform.pair).not.toHaveBeenCalled()
  })
})
