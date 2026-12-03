import type {PropsWithChildren} from 'react'
import {View} from '@tarojs/components'

export default function BottomSheet({
  onClose,
  disabled = false,
  sheetClassName = '',
  children,
}: PropsWithChildren<{
  onClose: () => void
  disabled?: boolean
  sheetClassName?: string
}>) {
  const dismiss = (event: {stopPropagation?: () => void}) => {
    event.stopPropagation?.()
    if (!disabled) onClose()
  }
  return <View className='sheet-mask' onClick={dismiss}>
    <View className='sheet-backdrop' catchMove onClick={dismiss} />
    <View className={`sheet-surface ${sheetClassName}`}
      onClick={event => event.stopPropagation()}>
      <View className='sheet-handle' />
      {children}
    </View>
  </View>
}
