import { describe, expect, it } from 'vitest'
import {
  buildDownloadReadRequest, buildFileListRequest, buildUploadChunkRequest,
  buildUploadFinishRequest, buildUploadOpenRequest, canSubmitDraft,
  exceedsUploadLimit, normalizeAttachmentName, presentSize, safeExtension, uploadProgress,
} from '../src/domain/files'

describe('文件请求构造', () => {
  it('列目录可省略 path', () => {
    expect(buildFileListRequest('s1', undefined, 'r1'))
      .toEqual({type: 'file-list', sessionId: 's1', requestId: 'r1'})
    expect(buildFileListRequest('s1', '/src', 'r2'))
      .toEqual({type: 'file-list', sessionId: 's1', path: '/src', requestId: 'r2'})
  })

  it('上传开启携带名称、大小与摘要', () => {
    expect(buildUploadOpenRequest('s1', 'a.png', 1024, 'ABC', 'u1'))
      .toEqual({type: 'file-upload-open', sessionId: 's1', name: 'a.png', size: 1024, sha256: 'ABC', requestId: 'u1'})
  })

  it('分块与完成沿用 uploadId', () => {
    expect(buildUploadChunkRequest('u1', 0, 'data', 'r1'))
      .toEqual({type: 'file-upload-chunk', uploadId: 'u1', offset: 0, data: 'data', requestId: 'r1'})
    expect(buildUploadFinishRequest('u1', 'r2'))
      .toEqual({type: 'file-upload-finish', uploadId: 'u1', requestId: 'r2'})
  })

  it('下载读取按偏移推进', () => {
    expect(buildDownloadReadRequest('t1', 0))
      .toEqual({type: 'file-download-read', transferId: 't1', offset: 0})
  })
})

describe('草稿与进度', () => {
  it('全部 ready 才可发送', () => {
    expect(canSubmitDraft([{status: 'ready'}])).toBe(true)
    expect(canSubmitDraft([{status: 'ready'}, {status: 'uploading'}])).toBe(false)
    expect(canSubmitDraft([])).toBe(false)
  })

  it('进度按确认字节计算并封顶', () => {
    expect(uploadProgress({size: 200, confirmedBytes: 50})).toBe(25)
    expect(uploadProgress({size: 200, confirmedBytes: 300})).toBe(100)
    expect(uploadProgress({size: 0, confirmedBytes: 0})).toBe(0)
  })

  it('文件大小可读', () => {
    expect(presentSize(512)).toBe('512 B')
    expect(presentSize(2048)).toBe('2.0 KB')
    expect(presentSize(5 * 1024 * 1024)).toBe('5.0 MB')
  })

  it('扩展名小写且拒绝路径穿越', () => {
    expect(safeExtension('a.PNG')).toBe('png')
    expect(safeExtension('../../etc/passwd')).toBe('')
    expect(safeExtension('noext')).toBe('')
  })
})

describe('上传上限', () => {
  it('超过 512 MiB 拒绝', () => {
    expect(exceedsUploadLimit(512 * 1024 * 1024)).toBe(false)
    expect(exceedsUploadLimit(512 * 1024 * 1024 + 1)).toBe(true)
  })

  it('临时图片路径生成可读文件名并保留真实聊天文件名', () => {
    expect(normalizeAttachmentName(undefined, 'wxfile://tmp_38a7c910.png', 'image', 0)).toBe('照片_1.png')
    expect(normalizeAttachmentName('需求说明.pdf', 'wxfile://tmp_998877.pdf', 'file', 0)).toBe('需求说明.pdf')
    expect(normalizeAttachmentName(undefined, 'http://tmp/abcdef1234567890abcd.jpeg', 'file', 1)).toBe('文件_2.jpeg')
  })
})
