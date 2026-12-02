import { describe, expect, it } from 'vitest'
import { MemoryKeyValueStorage } from '../src/platform/storage'
import { PreferencesStore, resolveTheme } from '../src/platform/preferences'

describe('外观偏好', () => {
  it('默认跟随系统并使用标准字号', () => {
    const store = new PreferencesStore(new MemoryKeyValueStorage())
    expect(store.load()).toEqual({theme: 'system', fontScale: 1})
  })

  it('保存后可再次读取', () => {
    const storage = new MemoryKeyValueStorage()
    new PreferencesStore(storage).save({theme: 'light', fontScale: 1.2})
    expect(new PreferencesStore(storage).load()).toEqual({theme: 'light', fontScale: 1.2})
  })

  it('非法值回退默认，不抛错', () => {
    const storage = new MemoryKeyValueStorage()
    storage.setItem('dsh.preferences', '{"theme":"neon","fontScale":9}')
    expect(new PreferencesStore(storage).load()).toEqual({theme: 'system', fontScale: 1})
  })

  it('system 由宿主配色决定', () => {
    expect(resolveTheme({theme: 'system', fontScale: 1}, true)).toBe('dark')
    expect(resolveTheme({theme: 'system', fontScale: 1}, false)).toBe('light')
    expect(resolveTheme({theme: 'dark', fontScale: 1}, false)).toBe('dark')
    expect(resolveTheme({theme: 'light', fontScale: 1}, true)).toBe('light')
  })
})
