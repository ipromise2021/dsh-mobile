import {useEffect, useState, type CSSProperties} from 'react'
import Taro, {useResize} from '@tarojs/taro'

interface NavMetrics {
  top?: number
  height?: number
  rightGap?: number
}

function readNavMetrics(): NavMetrics {
  const capsule = Taro.getMenuButtonBoundingClientRect?.()
  if (!capsule || capsule.height <= 0 || capsule.bottom <= 0) return {}
  const windowWidth = Taro.getWindowInfo?.()?.windowWidth
    ?? Taro.getSystemInfoSync?.()?.windowWidth
  const rightGap = windowWidth && capsule.left > 0
    ? Math.max(12, Math.round(windowWidth - capsule.left + 8))
    : undefined
  return {
    top: Math.round(capsule.top),
    height: Math.round(capsule.height),
    rightGap,
  }
}

export function usePageLayout(fontScale = 1, theme?: 'light' | 'dark'): CSSProperties {
  const [metrics, setMetrics] = useState<NavMetrics>(readNavMetrics)
  useResize(() => setMetrics(readNavMetrics()))

  useEffect(() => {
    if (!theme) return
    const bg = theme === 'light' ? '#f4f6fa' : '#071322'
    const frontColor = theme === 'light' ? '#000000' : '#ffffff'
    Taro.setBackgroundColor?.({backgroundColor: bg, backgroundColorTop: bg, backgroundColorBottom: bg})
    Taro.setNavigationBarColor?.({frontColor, backgroundColor: bg})
  }, [theme])

  return {
    '--font-scale': fontScale,
    ...(metrics.top === undefined ? {} : {'--navigation-top': `${metrics.top}px`}),
    ...(metrics.height === undefined ? {} : {'--navigation-height': `${metrics.height}px`}),
    ...(metrics.rightGap === undefined ? {} : {'--capsule-right-gap': `${metrics.rightGap}px`}),
  } as CSSProperties
}
