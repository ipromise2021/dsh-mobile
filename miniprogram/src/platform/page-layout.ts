import {useState, type CSSProperties} from 'react'
import Taro, {useResize} from '@tarojs/taro'

function capsuleBottom(): number | undefined {
  const capsule = Taro.getMenuButtonBoundingClientRect?.()
  return capsule && capsule.height > 0 ? capsule.bottom : undefined
}

export function usePageLayout(fontScale = 1): CSSProperties {
  const [top, setTop] = useState(capsuleBottom)
  useResize(() => setTop(capsuleBottom()))
  return {
    '--font-scale': fontScale,
    ...(top === undefined ? {} : {'--navigation-top': `${top}px`}),
  } as CSSProperties
}
