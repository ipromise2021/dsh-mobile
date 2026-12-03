import Taro from '@tarojs/taro'
import { toBase64 } from '../domain/audio'
import {
  exceedsUploadLimit, MAX_UPLOAD_BYTES, normalizeAttachmentName, presentSize,
} from '../domain/files'
import { sha256Hex } from '../domain/sha256'
import { appStore } from '../store/instance'

declare const wx: {
  chooseMedia?: (options: {
    count: number
    mediaType: ('image' | 'video' | 'mix')[]
    sourceType: ('album' | 'camera')[]
    sizeType?: ('original' | 'compressed')[]
    success?: (res: {tempFiles: {tempFilePath: string; size?: number; fileType?: string}[]}) => void
    fail?: (error: {errMsg?: string}) => void
  }) => void
  chooseImage?: (options: {
    count: number
    sizeType?: ('original' | 'compressed')[]
    sourceType?: ('album' | 'camera')[]
    success?: (res: {tempFilePaths: string[]; tempFiles?: {path: string; size?: number}[]}) => void
    fail?: (error: {errMsg?: string}) => void
  }) => void
  chooseMessageFile: (options: {
    count: number
    type: 'all' | 'video' | 'image' | 'file'
    success?: (res: {tempFiles: {path: string; name?: string; size?: number}[]}) => void
    fail?: (error: {errMsg?: string}) => void
  }) => void
  getFileSystemManager(): {
    readFile(options: {
      filePath: string
      encoding?: string
      position?: number
      length?: number
      success?: (res: {data: unknown}) => void
      fail?: (error: {errMsg?: string}) => void
    }): void
    stat?: (options: {
      path: string
      success?: (res: {stats: {size: number}}) => void
      fail?: (error: {errMsg?: string}) => void
    }) => void
  }
}

export interface PickedAttachment {
  path: string
  name: string
  size: number
}

function isCancelError(error: unknown): boolean {
  const msg = typeof error === 'object' && error !== null && 'errMsg' in error
    ? String((error as {errMsg?: unknown}).errMsg ?? '')
    : error instanceof Error ? error.message : String(error ?? '')
  return msg.toLowerCase().includes('cancel')
}

function readWholeBytes(path: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath: path,
      success: result => resolve(new Uint8Array(result.data as ArrayBuffer)),
      fail: () => reject(new Error('读取文件失败')),
    })
  })
}

function readChunkBytes(path: string, offset: number, length: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath: path,
      position: offset,
      length,
      success: result => resolve(new Uint8Array(result.data as ArrayBuffer)),
      fail: () => reject(new Error('读取文件失败')),
    })
  })
}

function statFileSize(path: string): Promise<number | null> {
  const fs = wx.getFileSystemManager()
  if (typeof fs.stat !== 'function') return Promise.resolve(null)
  return new Promise(resolve => {
    fs.stat?.({
      path,
      success: res => resolve(typeof res.stats?.size === 'number' ? res.stats.size : null),
      fail: () => resolve(null),
    })
  })
}

function pickPhotosNative(): Promise<PickedAttachment[]> {
  return new Promise((resolve, reject) => {
    if (typeof wx.chooseMedia === 'function') {
      wx.chooseMedia({
        count: 9,
        mediaType: ['image'],
        sourceType: ['album', 'camera'],
        sizeType: ['original', 'compressed'],
        success: res => {
          resolve((res.tempFiles ?? []).map((item, idx) => ({
            path: item.tempFilePath,
            name: normalizeAttachmentName(undefined, item.tempFilePath, 'image', idx),
            size: typeof item.size === 'number' ? item.size : 0,
          })))
        },
        fail: err => reject(err),
      })
      return
    }
    if (typeof wx.chooseImage === 'function') {
      wx.chooseImage({
        count: 9,
        sizeType: ['original', 'compressed'],
        sourceType: ['album', 'camera'],
        success: res => {
          const paths = res.tempFilePaths ?? []
          resolve(paths.map((filePath, idx) => ({
            path: filePath,
            name: normalizeAttachmentName(undefined, filePath, 'image', idx),
            size: typeof res.tempFiles?.[idx]?.size === 'number' ? res.tempFiles[idx].size : 0,
          })))
        },
        fail: err => reject(err),
      })
      return
    }
    reject(new Error('当前环境不支持选择照片'))
  })
}

function pickChatFilesNative(): Promise<PickedAttachment[]> {
  return new Promise((resolve, reject) => {
    wx.chooseMessageFile({
      count: 5,
      type: 'all',
      success: res => {
        resolve((res.tempFiles ?? []).map((item, idx) => ({
          path: item.path,
          name: normalizeAttachmentName(item.name, item.path, 'file', idx),
          size: typeof item.size === 'number' ? item.size : 0,
        })))
      },
      fail: err => reject(err),
    })
  })
}

/**
 * 调起微信原生选择器（拍照/相册 或 微信聊天文件）并在选中后直接后台分块上传。
 */
export async function pickAndUploadAttachments(): Promise<void> {
  if (!appStore.snapshot.selectedSessionId) return

  let tapIndex: number
  try {
    const action = await Taro.showActionSheet({
      itemList: ['选择照片', '上传文件'],
    })
    tapIndex = action.tapIndex
  } catch (err) {
    if (!isCancelError(err)) {
      void Taro.showToast({title: '无法打开文件选择器', icon: 'none'})
    }
    return
  }

  let picked: PickedAttachment[] = []
  try {
    picked = tapIndex === 0 ? await pickPhotosNative() : await pickChatFilesNative()
  } catch (err) {
    if (!isCancelError(err)) {
      const msg = err instanceof Error ? err.message : '选择附件失败'
      void Taro.showToast({title: msg, icon: 'none'})
    }
    return
  }

  if (picked.length === 0) return

  const valid: PickedAttachment[] = []
  let skippedCount = 0
  for (const item of picked) {
    const measuredSize = item.size > 0 ? item.size : ((await statFileSize(item.path)) ?? 0)
    if (exceedsUploadLimit(measuredSize)) {
      skippedCount += 1
      continue
    }
    valid.push({...item, size: measuredSize})
  }

  if (skippedCount > 0) {
    void Taro.showToast({
      title: `单个文件不能超过 ${presentSize(MAX_UPLOAD_BYTES)}，已跳过 ${skippedCount} 个`,
      icon: 'none',
    })
  }

  for (const item of valid) {
    try {
      const whole = await readWholeBytes(item.path)
      const size = item.size > 0 ? item.size : whole.byteLength
      const digest = sha256Hex(whole)
      await appStore.uploadFile({
        name: item.name,
        size,
        sha256: digest,
        readChunk: async (offset, length) => {
          const chunk = size <= whole.byteLength
            ? whole.subarray(offset, offset + length)
            : await readChunkBytes(item.path, offset, length)
          return {offset, data: toBase64(chunk)}
        },
      })
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '附件上传失败'
      void Taro.showToast({title: message, icon: 'none'})
    }
  }
}
