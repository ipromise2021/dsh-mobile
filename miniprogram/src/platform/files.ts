declare const wx: {
  env: {USER_DATA_PATH: string}
  getFileSystemManager(): {
    writeFile(options: {filePath: string; data: ArrayBuffer;
      success?: () => void; fail?: (error: {errMsg?: string}) => void}): void
  }
}

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'json', 'ts', 'tsx', 'js', 'jsx', 'kt', 'swift', 'py', 'go', 'rs',
  'java', 'c', 'h', 'cpp', 'sh', 'yml', 'yaml', 'toml', 'xml', 'html', 'css', 'sql',
])

export function isTextLike(name: string): boolean {
  const extension = name.split('.').pop()?.toLowerCase() ?? ''
  return TEXT_EXTENSIONS.has(extension)
}

/** 小程序不保证 TextDecoder 可用，这里只处理 UTF-8。 */
export class TextDecoderLike {
  decode(bytes: Uint8Array): string {
    let output = ''
    let index = 0
    while (index < bytes.length) {
      const first = bytes[index]
      if (first < 0x80) { output += String.fromCharCode(first); index += 1; continue }
      const extra = first >= 0xf0 ? 3 : first >= 0xe0 ? 2 : first >= 0xc0 ? 1 : 0
      let codePoint = first & (0x3f >> extra)
      for (let offset = 1; offset <= extra; offset += 1) {
        codePoint = (codePoint << 6) | (bytes[index + offset] & 0x3f)
      }
      output += String.fromCodePoint(codePoint)
      index += extra + 1
    }
    return output
  }
}

export function base64ToBytes(base64: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const clean = base64.replace(/=+$/, '')
  const bytes: number[] = []
  let accumulator = 0
  let bits = 0
  for (const character of clean) {
    const value = alphabet.indexOf(character)
    if (value < 0) continue
    accumulator = (accumulator << 6) | value
    bits += 6
    if (bits >= 8) { bits -= 8; bytes.push((accumulator >> bits) & 0xff) }
  }
  return new Uint8Array(bytes)
}

export function concatBytes(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length }
  return merged
}

/** 保存到小程序用户目录后才能交给 openDocument 预览。 */
export function saveTempFile(name: string, bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const safeName = name.replace(/[^\w.\-]/g, '_')
    const filePath = `${wx.env.USER_DATA_PATH}/${Date.now()}-${safeName}`
    wx.getFileSystemManager().writeFile({
      filePath,
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      success: () => resolve(filePath),
      fail: error => reject(new Error(error.errMsg ?? '保存文件失败')),
    })
  })
}
