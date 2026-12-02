import {useEffect, useRef, useState} from 'react'
import {View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {appStore} from '../store/instance'
import {buildPcm16Wav, recordingTooLong, toBase64} from '../domain/audio'
import './VoiceInput.scss'

declare const wx: {
  getRecorderManager(): {
    start(options: Record<string, unknown>): void
    stop(): void
    onStart(callback: () => void): void
    onStop(callback: (result: {tempFilePath: string; duration: number; fileSize: number}) => void): void
    onError(callback: (error: {errMsg?: string}) => void): void
    onFrameRecorded?(callback: (res: {frameBuffer: ArrayBuffer; isLastFrame: boolean}) => void): void
  }
  getFileSystemManager(): {
    readFile(options: {filePath: string; encoding?: string;
      success?: (res: {data: unknown}) => void; fail?: (error: {errMsg?: string}) => void}): void
  }
}

const MAX_SECONDS = 120

function bytesToBase64(bytes: Uint8Array): string {
  return toBase64(bytes)
}

export default function VoiceInput({disabled}: {disabled: boolean}) {
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const managerRef = useRef<ReturnType<typeof wx.getRecorderManager> | null>(null)
  const framesRef = useRef<Uint8Array[]>([])
  const startedRef = useRef(false)
  // 每次录音递增；回调只在仍是当前会话时生效，避免旧回调重复转写。
  const sessionRef = useRef(0)

  useEffect(() => {
    // RecorderManager 是单例：监听器只注册一次，通过 sessionRef 区分录音轮次。
    const manager = wx.getRecorderManager()
    managerRef.current = manager
    manager.onStop(result => {
      const session = sessionRef.current
      setRecording(false)
      startedRef.current = false
      if (session === 0) return
      sessionRef.current = session
      const pcm = framesRef.current.length > 0
        ? concatBytes(framesRef.current)
        : null
      framesRef.current = []
      if (pcm && pcm.length > 0) {
        submitPcm(session, pcm)
        return
      }
      // 无 PCM 帧时退回临时文件，但必须是裸 PCM 格式。
      readTemporaryFile(session, result.tempFilePath, result.duration)
    })
    manager.onFrameRecorded?.(result => {
      if (!startedRef.current) return
      framesRef.current.push(new Uint8Array(result.frameBuffer))
    })
    manager.onError(() => {
      setRecording(false)
      startedRef.current = false
      setError('录音失败')
    })
  }, [])

  const submitPcm = (session: number, pcm: Uint8Array) => {
    if (sessionRef.current !== session || !startedRef.current) return
    const wav = buildPcm16Wav(pcm, 16000, 1)
    const requestId = `voice-${Date.now()}`
    if (!appStore.transcribe(requestId, bytesToBase64(wav),
      appStore.snapshot.speechProviderId, appStore.snapshot.speechLanguage)) {
      setError('连接已断开，无法转写')
    }
  }

  const readTemporaryFile = (session: number, path: string, duration: number) => {
    if (recordingTooLong(duration / 1000, MAX_SECONDS)) {
      setError('录音超过 120 秒，请分段输入')
      return
    }
    wx.getFileSystemManager().readFile({
      filePath: path,
      success: result => {
        if (sessionRef.current !== session) return
        // 记录的是裸 PCM；若平台实际给了容器格式，宿主会拒绝并提示，不会静默成功。
        const pcm = new Uint8Array(result.data as ArrayBuffer)
        submitPcm(session, pcm)
      },
      fail: () => setError('读取录音失败'),
    })
  }

  const begin = async () => {
    if (disabled || recording || startedRef.current) return
    setError('')
    if (!appStore.snapshot.connected) { setError('连接已断开'); return }
    try {
      await Taro.authorize({scope: 'scope.record'})
    } catch {
      setError('未获得麦克风权限')
      return
    }
    sessionRef.current += 1
    framesRef.current = []
    startedRef.current = true
    setRecording(true)
    managerRef.current?.start({
      duration: MAX_SECONDS * 1000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'PCM',
      frameSize: 4,
    })
  }

  const end = () => {
    if (!recording) return
    setRecording(false)
    managerRef.current?.stop()
  }

  return <View className='voice-root'>
    {/* 用触摸开始/结束实现按住说话：click 会在 touchend 之后触发，不能混用。 */}
    <View className={`voice-button ${recording ? 'recording' : ''} ${disabled ? 'disabled' : ''}`}
      onTouchStart={begin} onTouchEnd={end} onTouchCancel={end}>
      {recording ? '● 松手转写' : '🎙'}
    </View>
    {appStore.snapshot.transcribing && <View className='voice-hint'>正在转写…</View>}
    {error && <View className='voice-error' onClick={() => setError('')}>{error}</View>}
  </View>
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return merged
}
