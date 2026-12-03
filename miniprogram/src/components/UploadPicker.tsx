import {useState} from 'react'
import {Button, ScrollView, Text, View} from '@tarojs/components'
import Taro from '@tarojs/taro'
import {appStore} from '../store/instance'
import {exceedsUploadLimit, MAX_UPLOAD_BYTES, presentSize, fileKind} from '../domain/files'
import {toBase64} from '../domain/audio'
import {sha256Hex} from '../domain/sha256'
import BottomSheet from './BottomSheet'
import './UploadPicker.scss'

declare const wx: {
  chooseMessageFile(options: {
    count: number; type: string;
    success?: (res: {tempFiles: {path: string; name: string; size: number}[]}) => void
    fail?: (error: {errMsg?: string}) => void
  }): void
  getFileSystemManager(): {
    readFile(options: {filePath: string; encoding?: string; position?: number; length?: number;
      success?: (res: {data: unknown}) => void; fail?: (error: {errMsg?: string}) => void}): void
    stat(options: {path: string; success?: (res: {stats: {size: number}}) => void}): void
  }
}

const CHUNK_BYTES = 512 * 1024

interface LocalFile { path: string; name: string; size: number }

function readWholeFigure(path: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath: path,
      success: result => resolve(new Uint8Array(result.data as ArrayBuffer)),
      fail: () => reject(new Error('读取文件失败')),
    })
  })
}

function readChunk(path: string, offset: number, length: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath: path, position: offset, length,
      success: result => resolve(new Uint8Array(result.data as ArrayBuffer)),
      fail: () => reject(new Error('读取文件失败')),
    })
  })
}

export default function UploadPicker({onClose}: {onClose: () => void}) {
  const [files, setFiles] = useState<LocalFile[]>([])
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState('')
  const sessionId = appStore.snapshot.selectedSessionId

  const pick = () => {
    wx.chooseMessageFile({
      count: 5,
      type: 'file',
      success: result => {
        const rejected = result.tempFiles.filter(file => exceedsUploadLimit(file.size))
        if (rejected.length > 0) {
          setError(`单个文件不能超过 ${presentSize(MAX_UPLOAD_BYTES)}，已跳过 ${rejected.length} 个`)
        }
        setFiles(current => [...current, ...result.tempFiles.filter(file => !exceedsUploadLimit(file.size))])
      },
      fail: () => setError('已取消选择'),
    })
  }

  const upload = async () => {
    if (!sessionId || files.length === 0 || uploading) return
    setUploading(true)
    setError('')
    try {
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index]
        // 协议要求整文件 SHA-256：先完整读入计算摘要，宿主会在 finish 阶段复核。
        const whole = await readWholeFigure(file.path)
        const digest = sha256Hex(whole)
        await appStore.uploadFile({
          name: file.name, size: file.size, sha256: digest,
          readChunk: async (offset, length) => {
            const chunk = await readChunk(file.path, offset, length)
            setProgress(Math.round(((index + (offset + length) / file.size) / files.length) * 100))
            return {offset, data: toBase64(chunk)}
          },
        })
      }
      Taro.showToast({title: '文件已上传', icon: 'none'})
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '上传失败')
    } finally {
      setUploading(false)
    }
  }

  return <BottomSheet onClose={onClose} disabled={uploading} sheetClassName='upload-sheet'>
      <View className='sheet-head'>
        <View className='sheet-title'>添加文件</View>
        <Button className='sheet-close-pill' disabled={uploading} onClick={onClose}>关闭</Button>
      </View>
      <ScrollView scrollY className='upload-list'>
        {files.length === 0
          ? <View className='empty-state'>还没有选择文件</View>
          : files.map((file, index) =>
            <View key={`${file.path}-${index}`} className='file-row'>
              <View className={`file-icon kind-${fileKind(file.name)}`}>
                {file.name.split('.').pop()?.slice(0, 3).toUpperCase() || '·'}
              </View>
              <View className='file-main'>
                <View className='file-name'>{file.name}</View>
                <View className='file-meta'>{presentSize(file.size)}</View>
              </View>
              <Button className='file-remove' onClick={() =>
                setFiles(current => current.filter((_, i) => i !== index))}>移除</Button>
            </View>)}
      </ScrollView>
      {uploading && <View className='upload-progress'><Text>上传中 {progress}%</Text></View>}
      {error && <View className='inline-error' onClick={() => setError('')}>{error}</View>}
      <View className='upload-actions'>
        <Button className='secondary-action' onClick={pick}>从微信选择</Button>
        <Button className='primary-action' disabled={files.length === 0 || uploading}
          onClick={upload}>{uploading ? '上传中…' : `上传 ${files.length} 个文件`}</Button>
      </View>
  </BottomSheet>
}
