import { arrayValue, objectValue, stringValue } from '../gateway/types'

export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
  bytes: number
  modifiedAt: number | null
}

export function parseFileEntries(frame: unknown): FileEntry[] {
  const value = objectValue(frame) ?? {}
  return arrayValue(value.entries).flatMap(entry => {
    const item = objectValue(entry)
    const name = stringValue(item?.name)
    const path = stringValue(item?.path)
    if (!item || !name || !path) return []
    return [{
      name, path,
      isDirectory: stringValue(item.kind) === 'directory' || item.isDirectory === true,
      bytes: typeof item.bytes === 'number' ? item.bytes : 0,
      modifiedAt: typeof item.modifiedAt === 'number' ? item.modifiedAt : null,
    }]
  })
}

/** 与宿主一致的客户端上限：超过则不发请求，直接提示。 */
export const MAX_UPLOAD_BYTES = 512 * 1024 * 1024
export const MAX_MINIPROGRAM_PREVIEW_BYTES = 32 * 1024 * 1024

export function exceedsUploadLimit(size: number): boolean {
  return size > MAX_UPLOAD_BYTES
}

export interface UploadDraftState {
  status: string
  size?: number
  confirmedBytes?: number
}

export function buildFileListRequest(sessionId: string, path: string | undefined, requestId: string) {
  return {
    type: 'file-list',
    sessionId,
    ...(path ? {path} : {}),
    requestId,
  }
}

export function buildUploadOpenRequest(
  sessionId: string, name: string, size: number, sha256: string, requestId: string,
) {
  return {type: 'file-upload-open', sessionId, name, size, sha256, requestId}
}

export function buildUploadChunkRequest(
  uploadId: string, offset: number, data: string, requestId: string,
) {
  return {type: 'file-upload-chunk', uploadId, offset, data, requestId}
}

export function buildUploadFinishRequest(uploadId: string, requestId: string) {
  return {type: 'file-upload-finish', uploadId, requestId}
}

export function buildDownloadReadRequest(transferId: string, offset: number) {
  return {type: 'file-download-read', transferId, offset}
}

export function buildDownloadOpenRequest(sessionId: string, path: string, requestId: string) {
  return {type: 'file-download-open', sessionId, path, requestId}
}

/** 只有全部草稿 ready 才能随消息发送；任一未完成都应阻止提交。 */
export function canSubmitDraft(drafts: UploadDraftState[]): boolean {
  return drafts.length > 0 && drafts.every(draft => draft.status === 'ready')
}

export function uploadProgress(draft: {size?: number; confirmedBytes?: number}): number {
  const size = draft.size ?? 0
  const confirmed = draft.confirmedBytes ?? 0
  if (size <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((confirmed / size) * 100)))
}

export function presentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 只接受简单扩展名，避免把路径片段当成类型。 */
export function safeExtension(name: string): string {
  const base = name.split('/').pop() ?? ''
  if (base.includes('\\') || base.startsWith('.')) return ''
  const index = base.lastIndexOf('.')
  if (index <= 0 || index === base.length - 1) return ''
  const extension = base.slice(index + 1).toLowerCase()
  return /^[a-z0-9]{1,8}$/.test(extension) ? extension : ''
}

export type FileKind = 'image' | 'pdf' | 'code' | 'audio' | 'other'

const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'json', 'kt', 'kts', 'swift', 'py', 'go', 'rs',
  'java', 'c', 'h', 'cpp', 'm', 'mm', 'sh', 'yml', 'yaml', 'toml', 'xml',
  'html', 'css', 'scss', 'md', 'sql', 'gradle',
])
const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'heic', 'svg'])
const AUDIO_EXTENSIONS = new Set(['wav', 'mp3', 'm4a', 'aac', 'ogg'])

export function fileKind(name: string, mediaType?: string): FileKind {
  const extension = safeExtension(name)
  const mime = mediaType ?? ''
  if (mime.startsWith('image/') || IMAGE_EXTENSIONS.has(extension)) return 'image'
  if (mime === 'application/pdf' || extension === 'pdf') return 'pdf'
  if (mime.startsWith('audio/') || AUDIO_EXTENSIONS.has(extension)) return 'audio'
  if (CODE_EXTENSIONS.has(extension)) return 'code'
  return 'other'
}

/** 小程序可直接预览的类型；其余需先下载再走系统能力。 */
export function canPreviewInline(kind: FileKind): boolean {
  return kind === 'image' || kind === 'pdf' || kind === 'code'
}

/** 规范化微信临时文件/图片名称，隐藏 tmp_ 哈希名并保留真实扩展名。 */
export function normalizeAttachmentName(
  rawName: string | undefined,
  path: string,
  kind: 'image' | 'file',
  index: number,
): string {
  const trimmed = rawName?.trim()
  const baseFromPath = path.split(/[\\/]/).pop()?.split(/[?#]/)[0]?.trim() ?? ''
  const candidate = trimmed || baseFromPath
  const ext = safeExtension(candidate) || safeExtension(baseFromPath) || (kind === 'image' ? 'jpg' : 'bin')
  const looksLikeTemp = !candidate
    || /^tmp[_-]/i.test(candidate)
    || /^[0-9a-f]{16,}(\.[a-z0-9]+)?$/i.test(candidate)
  if (!looksLikeTemp) return candidate
  return kind === 'image' ? `照片_${index + 1}.${ext}` : `文件_${index + 1}.${ext}`
}
