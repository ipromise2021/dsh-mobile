import {useCallback, useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {Button, Image, Input, ScrollView, Text, View} from '@tarojs/components'
import Taro, {useDidHide, useDidShow, useUnload} from '@tarojs/taro'
import {parsePairingPayload, parseScannedPairingPayload} from '../../gateway/pairing'
import {createRequestId} from '../../gateway/requests'
import type {PairingPayload} from '../../gateway/types'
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
  const [errorDismissed, setErrorDismissed] = useState(false)
  const [pairing, setPairing] = useState(false)
  const [scanning, setScanning] = useState(false)
  const scanAttempt = useRef(0)
  const autoTriedRef = useRef(false)
  const pageVisible = useRef(true)
  const pendingScan = useRef<(() => void) | null>(null)
  const savedCredential = appStore.credential
  const autoConnecting = !pairing && (snapshot.connectionState === 'connecting' || snapshot.connectionState === 'reconnecting')
  const connectionError = error || (!errorDismissed && snapshot.connectionState === 'failed'
    ? snapshot.error || '连接失败，请重新生成配对二维码'
    : '')
  const layout = usePageLayout(snapshot.fontScale, snapshot.theme)

  useEffect(() => {
    if (snapshot.connected) Taro.reLaunch({url: '/pages/workspace/index'})
  }, [snapshot.connected])

  const connectSaved = useCallback(() => {
    setError('')
    setErrorDismissed(false)
    void appStore.connectStored({retry: false}).then(ok => {
      if (!ok) setError('未找到上次的配对信息，请重新扫码配对')
    }).catch(() => {
      appStore.disconnect()
      setError('连接已保存的网关失败，请检查网络后重试')
    })
  }, [])

  useEffect(() => {
    if (autoTriedRef.current) return
    autoTriedRef.current = true
    if (appStore.credential && !appStore.snapshot.userDisconnected) connectSaved()
  }, [connectSaved])

  useEffect(() => {
    if (snapshot.connectionState === 'failed') setPairing(false)
  }, [snapshot.connectionState])

  useDidHide(() => {pageVisible.current = false})
  useDidShow(() => {
    pageVisible.current = true
    const connect = pendingScan.current
    pendingScan.current = null
    connect?.()
  })
  useUnload(() => {
    pageVisible.current = false
    scanAttempt.current += 1
    pendingScan.current = null
  })

  const dismissError = () => {
    setError('')
    setErrorDismissed(true)
  }

  const cancelConnection = () => {
    appStore.disconnect()
    setPairing(false)
    dismissError()
  }

  const pair = async (readPayload: () => PairingPayload, attemptId = createRequestId('manual')) => {
    let parsed = false
    try {
      const payload = readPayload()
      parsed = true
      console.info('[DSH 网关]', attemptId, '配对信息解析成功')
      setError('')
      setErrorDismissed(false)
      setPairing(true)
      await appStore.pair(payload, attemptId)
    } catch (cause) {
      console.warn('[DSH 网关]', attemptId, parsed ? '启动配对连接失败' : '配对信息解析失败')
      setPairing(false)
      setError(cause instanceof Error ? cause.message : '配对信息无效')
    }
  }

  const scan = async () => {
    if (autoConnecting) cancelConnection()
    else dismissError()
    const attempt = ++scanAttempt.current
    const attemptId = createRequestId('scan')
    console.info('[DSH 网关]', attemptId, '打开扫码')
    setScanning(true)
    try {
      const result = await Taro.scanCode({onlyFromCamera: false, scanType: ['qrCode']})
      if (attempt !== scanAttempt.current) return
      console.info('[DSH 网关]', attemptId, '微信已返回扫码结果')
      const connect = () => {
        if (attempt !== scanAttempt.current) return
        setScanning(false)
        void pair(() => parseScannedPairingPayload(result ?? {}, Date.now()), attemptId)
      }
      if (pageVisible.current) connect()
      else {
        console.info('[DSH 网关]', attemptId, '等待页面回到前台')
        pendingScan.current = () => {
          console.info('[DSH 网关]', attemptId, '页面已回到前台，继续配对')
          connect()
        }
      }
    } catch {
      if (attempt === scanAttempt.current) {
        setScanning(false)
        console.warn('[DSH 网关]', attemptId, '微信扫码未完成')
        setError('扫码已结束，请重新扫码或改用手动配对')
      }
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
          {autoConnecting && <View className='pairing-progress'>
            <Text className='status-dot' />
            <Text className='pairing-progress-copy'>
              {savedCredential?.gatewayName ? `正在连接「${savedCredential.gatewayName}」…` : '正在连接上次配对的网关…'}
            </Text>
            <Button className='pairing-cancel' onClick={cancelConnection}>取消连接</Button>
          </View>}
          {pairing
            ? <>
              <View className='pairing-progress'><Text className='status-dot' />{manual ? '正在连接网关…' : '已识别二维码，正在连接网关…'}</View>
              <Button className='secondary-button' onClick={cancelConnection}>取消连接</Button>
            </>
            : scanning ? <>
              <View className='pairing-progress'>等待微信返回扫码结果…</View>
              <Button className='secondary-button' onClick={() => {
                scanAttempt.current += 1
                pendingScan.current = null
                setScanning(false)
              }}>取消扫码</Button>
            </> : !manual ? (
              savedCredential && !autoConnecting ? <>
                <View className='saved-gateway'>
                  <View className='saved-gateway-icon'><AppIcon name='workspace' className='btn-icon' /></View>
                  <View className='saved-gateway-main'>
                    <View className='saved-gateway-label'>上次配对信息</View>
                    <View className='saved-gateway-name'>{savedCredential.gatewayName || '个人电脑'}</View>
                    <View className='saved-gateway-endpoint'>{savedCredential.endpoint}</View>
                  </View>
                </View>
                <Button className='primary-button' onClick={connectSaved}>
                  <Text>重新连接上次配对</Text>
                  <AppIcon name='chevronRight' className='btn-icon' />
                </Button>
                <Button className='secondary-button' onClick={scan}>扫码配对</Button>
                <Button className='secondary-button' onClick={() => {
                  dismissError()
                  setManual(true)
                }}>手动输入配对信息</Button>
              </> : <>
                <Button className='primary-button' onClick={scan}>
                  <Text>扫码配对</Text>
                  <AppIcon name='chevronRight' className='btn-icon' />
                </Button>
                <Button className='secondary-button' onClick={() => {
                  if (autoConnecting) cancelConnection()
                  else dismissError()
                  setManual(true)
                }}>手动输入配对信息</Button>
              </>
            ) : <>
              <Input className='pairing-input' value={value} onInput={event => setValue(event.detail.value)}
                placeholder='粘贴 Base64URL 配对信息' placeholderClass='placeholder' autoFocus />
              <Button className='primary-button' disabled={!value.trim()} onClick={() => pair(() => parsePairingPayload(value, Date.now()))}>验证并连接</Button>
              <Button className='secondary-button' onClick={() => {setManual(false); setError('')}}>{savedCredential ? '返回' : '返回扫码'}</Button>
            </>}
          {connectionError && <View className='error-message'>
            <Text className='error-message-copy'>{connectionError}</Text>
            <Button className='error-message-close' aria-label='关闭错误提示' onClick={dismissError}>×</Button>
          </View>}
        </View>

        <View className='security-note'><Text className='status-dot' /> 无需中转服务器 · 凭证仅保存在本机</View>
        <View className='pairing-footer'>随手鲸TAP MINI · PERSONAL CLIENT</View>
      </View>
    </ScrollView>
  </View>
}
