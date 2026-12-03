import {useSyncExternalStore} from 'react'
import {Button, Image, Text, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {appStore} from '../../store/instance'
import {usePageLayout} from '../../platform/page-layout'
import AppIcon from '../../components/AppIcon'
import logoPhone from '../../assets/logo-phone.png'
import './index.scss'

const THEMES: {id: 'system' | 'light' | 'dark'; label: string}[] = [
  {id: 'system', label: '跟随系统'},
  {id: 'light', label: '浅色'},
  {id: 'dark', label: '深色'},
]
const FONT_SCALES: {value: number; label: string}[] = [
  {value: 1, label: '标准'},
  {value: 1.12, label: '较大'},
  {value: 1.24, label: '大'},
  {value: 1.36, label: '特大'},
]

export default function SettingsPage() {
  const snapshot = useSyncExternalStore(appStore.subscribe, () => appStore.snapshot)
  const credential = appStore.credential
  const layout = usePageLayout(snapshot.fontScale, snapshot.theme)

  const disconnectOnly = async () => {
    const result = await Taro.showModal({
      title: '暂时断开连接？', content: '配对凭证会保留，返回首页后可随时重新连接。',
      confirmText: '断开',
    })
    if (result.confirm) {
      appStore.disconnect()
      Taro.reLaunch({url: '/pages/pairing/index'})
    }
  }

  const unpair = async () => {
    const result = await Taro.showModal({
      title: '清除这台主机的配对？', content: '本机保存的网关地址和设备凭证会被删除，需要重新扫码才能连接。',
      confirmText: '清除', confirmColor: '#e05b52',
    })
    if (result.confirm) {
      appStore.forgetHost()
      Taro.reLaunch({url: '/pages/pairing/index'})
    }
  }

  return <View className={`settings-page theme-${snapshot.theme}`} style={layout}>
    <View className='settings-header'>
      <Button className='nav-circle-button' aria-label='返回' onClick={() => Taro.navigateBack()}>
        <AppIcon name='back' />
      </Button>
      <Text className='settings-title'>设置</Text>
    </View>
    <View className='settings-content'>
      <View className='settings-card'>
        <View className='settings-row'>
          <Text className='settings-label'>网关</Text>
          <Text className='settings-value'>{credential?.gatewayName || '未命名'}</Text>
        </View>
        <View className='settings-row'>
          <Text className='settings-label'>地址</Text>
          <Text className='settings-value small'>{credential?.endpoint || '—'}</Text>
        </View>
        <View className='settings-row'>
          <Text className='settings-label'>状态</Text>
          <Text className={`settings-value ${snapshot.connected ? 'online' : ''}`}>
            {snapshot.connected ? '已连接' : snapshot.connectionState}
          </Text>
        </View>
      </View>

      <View className='settings-card'>
        <View className='settings-row column'>
          <Text className='settings-label'>外观</Text>
          <View className='segmented'>
            {THEMES.map(theme =>
              <View key={theme.id}
                className={`segment ${snapshot.themePreference === theme.id ? 'active' : ''}`}
                onClick={() => appStore.setTheme(theme.id)}>{theme.label}</View>)}
          </View>
        </View>
        <View className='settings-row column'>
          <Text className='settings-label'>字号</Text>
          <View className='segmented'>
            {FONT_SCALES.map(scale =>
              <View key={scale.value}
                className={`segment ${snapshot.fontScale === scale.value ? 'active' : ''}`}
                onClick={() => appStore.setFontScale(scale.value)}>{scale.label}</View>)}
          </View>
        </View>
      </View>

      <View className='settings-card'>
        <View className='settings-row column'>
          <Text className='settings-label'>后台保活说明</Text>
          <Text className='settings-note'>小程序切到后台时连接可能被微信暂停，电脑上的 Agent 任务仍会继续运行。回到前台会自动重连并同步最新进度。</Text>
        </View>
      </View>

      <View className='settings-card settings-brand-card'>
        <Image className='settings-brand-phone' src={logoPhone} mode='aspectFit' />
        <View className='settings-brand-info'>
          <View className='settings-brand-title'>随手鲸Tap<Text className='brand-mini-tag'>mini</Text></View>
          <Text className='settings-note'>直连个人电脑 DSH 网关的随身控制台</Text>
        </View>
      </View>

      <Button className='secondary-settings-button' onClick={disconnectOnly}>暂时断开连接</Button>
      <Button className='danger-button' onClick={unpair}>清除这台主机的配对</Button>
      <View className='settings-footer'>随手鲸Tap mini · 非官方个人客户端</View>
    </View>
  </View>
}
