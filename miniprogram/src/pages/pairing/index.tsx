import {useEffect, useState, useSyncExternalStore} from 'react'
import {Button, Image, Input, ScrollView, Text, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {parsePairingPayload} from '../../gateway/pairing'
import {appStore} from '../../store/instance'
import {usePageLayout} from '../../platform/page-layout'
import AppIcon from '../../components/AppIcon'
import logoMiniapp from '../../assets/logo-miniapp.png'
import './index.scss'

export default function PairingPage() {
  const snapshot = useSyncExternalStore(appStore.subscribe, () => appStore.snapshot)
  const [manual, setManual] = useState(false)
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const [pairing, setPairing] = useState(false)
  const layout = usePageLayout(snapshot.fontScale, snapshot.theme)

  useEffect(() => {
    if (snapshot.connected) Taro.reLaunch({url: '/pages/workspace/index'})
  }, [snapshot.connected])

  // 冷启动入口就是配对页：已配对用户必须主动发起连接，否则会永久停留在此页。
  useEffect(() => {
    if (!appStore.credential) return
    setPairing(true)
    void appStore.connectStored()
  }, [])

  useEffect(() => {
    if (snapshot.connectionState === 'failed' && pairing) {
      setPairing(false)
      setError(snapshot.error || '连接失败，请重新生成配对二维码')
    }
  }, [snapshot.connectionState, pairing, snapshot.error])

  const pair = async (raw: string) => {
    try {
      const payload = parsePairingPayload(raw, Date.now())
      setError('')
      setPairing(true)
      await appStore.pair(payload)
    } catch (cause) {
      setPairing(false)
      setError(cause instanceof Error ? cause.message : '配对信息无效')
    }
  }

  const scan = async () => {
    try {
      const result = await Taro.scanCode({onlyFromCamera: false, scanType: ['qrCode']})
      await pair(result.result)
    } catch {
      setError('已取消扫码，也可以改用手动配对')
    }
  }

  return <View className={`pairing-page theme-${snapshot.theme}`} style={layout}>
    <View className='ocean-grid' />
    <View className='ocean-orb orb-one' /><View className='ocean-orb orb-two' />
    <ScrollView scrollY className='pairing-scroll'>
      <View className='pairing-content'>
        <View className='brand-row'>
          <View className='brand-mark'><Image className='brand-logo-img' src={logoMiniapp} mode='aspectFit' /></View>
          <View className='brand-text'>
            <View className='brand-name'>随手鲸Tap<Text className='brand-mini-tag'>mini</Text><Text className='brand-badge'>DSH</Text></View>
            <View className='brand-caption'>DEEPSEEK HARNESS 随身控制端</View>
          </View>
        </View>

        <View className='hero'>
          <View className='eyebrow'>YOUR AGENT, WITHIN REACH</View>
          <View className='hero-title'>轻触即连你的电脑 Agent</View>
          <View className='hero-description'>无需安装与中转，微信扫码直连本机网关，随时查看进度、追加指令与审批决策。</View>
        </View>

        <View className='glass-card pairing-card'>
          <View className='card-title'>连接个人电脑</View>
          <View className='card-description'>在 DSH WebUI 左侧「移动设备」开启常驻网关并生成配对二维码。</View>
          {pairing
            ? <View className='pairing-progress'><Text className='status-dot' /> 正在连接网关…</View>
            : !manual ? <>
              <Button className='primary-button' onClick={scan}>
                <Text>扫码配对</Text>
                <AppIcon name='chevronRight' className='btn-icon' />
              </Button>
              <Button className='secondary-button' onClick={() => setManual(true)}>手动输入配对信息</Button>
            </> : <>
              <Input className='pairing-input' value={value} onInput={event => setValue(event.detail.value)}
                placeholder='粘贴 Base64URL 配对信息' placeholderClass='placeholder' autoFocus />
              <Button className='primary-button' disabled={!value.trim()} onClick={() => pair(value)}>验证并连接</Button>
              <Button className='secondary-button' onClick={() => {setManual(false); setError('')}}>返回扫码</Button>
            </>}
          {error && <View className='error-message'>{error}</View>}
        </View>

        <View className='security-note'><Text className='status-dot' /> 无需中转服务器 · 凭证仅保存在本机</View>
        <View className='pairing-footer'>随手鲸TAP MINI · PERSONAL CLIENT</View>
      </View>
    </ScrollView>
  </View>
}
