import {useEffect, useRef, useState} from 'react'
import {Button, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {appStore} from '../store/instance'
import {buildPcm16Wav, recordingTooLong, toBase64} from '../domain/audio'
import AppIcon from './AppIcon'
import './VoiceInput.scss'

declare const wx: {
  getRecorderManager(): {
    start(options: Record<string, unknown>): void
    stop(): void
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

export default function VoiceInput({disabled}: {disabled: boolean}) {
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  const managerRef = useRef<ReturnType<typeof wx.getRecorderManager> | null>(null)
  const pressRef = useRef<object | null>(null)
  const captureRef = useRef<{
    sessionId: string | null; frames: Uint8Array[]; stopping: boolean; canceled: boolean
  } | null>(null)

  useEffect(() => {
    const manager = wx.getRecorderManager()
    managerRef.current = manager
    manager.onStop(result => {
      const capture = captureRef.current
      if (!managerRef.current || !capture) return
      captureRef.current = null
      setRecording(false)
      if (capture.canceled) return
      if (recordingTooLong(result.duration / 1000, MAX_SECONDS)) {
        setError('录音超过 120 秒，请分段输入')
        return
      }
      const isCurrent = () => managerRef.current !== null
        && capture.sessionId === appStore.snapshot.selectedSessionId
        && !appStore.snapshot.subagent
      const submit = (pcm: Uint8Array) => {
        if (!isCurrent()) return
        if (pcm.byteLength === 0) { setError('录音为空，请重试'); return }
        const wav = buildPcm16Wav(pcm, 16000, 1)
        const {speechProviderId, speechLanguage} = appStore.snapshot
        if (!appStore.transcribe(`voice-${Date.now()}`, toBase64(wav), speechProviderId, speechLanguage)) {
          setError('当前无法转写，请重试')
        }
      }
      const pcm = capture.frames.length > 0 ? concatBytes(capture.frames) : null
      if (pcm && pcm.length > 0) {
        submit(pcm)
        return
      }
      wx.getFileSystemManager().readFile({
        filePath: result.tempFilePath,
        success: file => submit(new Uint8Array(file.data as ArrayBuffer)),
        fail: () => { if (isCurrent()) setError('读取录音失败') },
      })
    })
    manager.onFrameRecorded?.(result => {
      captureRef.current?.frames.push(new Uint8Array(result.frameBuffer))
    })
    manager.onError(() => {
      if (!managerRef.current || !captureRef.current) return
      captureRef.current = null
      setRecording(false)
      setError('录音失败')
    })
    return () => {
      const capture = captureRef.current
      managerRef.current = null
      captureRef.current = null
      pressRef.current = null
      if (capture && !capture.stopping) manager.stop()
    }
  }, [])

  const begin = async () => {
    if (disabled || pressRef.current || captureRef.current) return
    const press = {}
    const {selectedSessionId, connected} = appStore.snapshot
    setError('')
    if (!connected) { setError('连接已断开'); return }
    pressRef.current = press
    try {
      await Taro.authorize({scope: 'scope.record'})
    } catch {
      if (managerRef.current) setError('未获得麦克风权限')
      if (pressRef.current === press) pressRef.current = null
      return
    }
    if (pressRef.current !== press || !managerRef.current) return
    if (appStore.snapshot.selectedSessionId !== selectedSessionId) return
    captureRef.current = {sessionId: selectedSessionId, frames: [], stopping: false, canceled: false}
    setRecording(true)
    managerRef.current.start({
      duration: MAX_SECONDS * 1000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'PCM',
      frameSize: 4,
    })
  }

  const end = (canceled: boolean) => {
    pressRef.current = null
    const capture = captureRef.current
    if (!capture || capture.stopping) return
    capture.stopping = true
    capture.canceled = canceled
    setRecording(false)
    managerRef.current?.stop()
  }

  return <View className='voice-root'>
    <Button className={`voice-button ${recording ? 'recording' : ''} ${disabled ? 'disabled' : ''}`}
      aria-label={recording ? '松手转写' : '按住说话'} aria-disabled={disabled}
      onTouchStart={begin} onTouchEnd={() => end(false)} onTouchCancel={() => end(true)}>
      <AppIcon name={recording ? 'stop' : 'mic'} className='voice-icon' />
    </Button>
    {recording && <View className='voice-hint'>录音中 · 松手转写</View>}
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
