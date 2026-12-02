import { describe, expect, it } from 'vitest'
import { sha256Hex } from '../src/domain/sha256'

const encoder = new TextEncoder()

describe('SHA-256', () => {
  it('标准空输入向量', () => {
    expect(sha256Hex(new Uint8Array()))
      .toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  })

  it('标准 abc 向量', () => {
    expect(sha256Hex(encoder.encode('abc')))
      .toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('跨 56 字节分组边界', () => {
    expect(sha256Hex(encoder.encode('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))
      .toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  })

  it('长输入（百万个 a 的短版）保持稳定', () => {
    const input = encoder.encode('a'.repeat(1000))
    expect(sha256Hex(input)).toHaveLength(64)
    expect(sha256Hex(input)).toBe(sha256Hex(input))
  })

  it('不同输入产生不同摘要', () => {
    expect(sha256Hex(encoder.encode('a'))).not.toBe(sha256Hex(encoder.encode('b')))
  })
})

describe('多分组向量', () => {
  it('恰好 64 字节边界', () => {
    expect(sha256Hex(encoder.encode('a'.repeat(64))))
      .toBe('ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb')
  })

  it('跨两个分组（100 字节）', () => {
    expect(sha256Hex(encoder.encode('a'.repeat(100))))
      .toBe('2816597888e4a0d3a36b82b83316ab32680eb8f00f8cd3b904d681246d285a0e')
  })

  it('多分组（1000 字节）', () => {
    expect(sha256Hex(encoder.encode('a'.repeat(1000))))
      .toBe('41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3')
  })
})
