import type { KeyValueStorage } from './storage'

export type ThemePreference = 'system' | 'light' | 'dark'

export interface Preferences {
  theme: ThemePreference
  fontScale: number
}

const DEFAULT_PREFERENCES: Preferences = {theme: 'system', fontScale: 1}
const MIN_FONT_SCALE = 1
const MAX_FONT_SCALE = 1.4

function normalizeFontScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1
  if (value < MIN_FONT_SCALE || value > MAX_FONT_SCALE) return 1
  return Math.round(value * 100) / 100
}

export function resolveTheme(preferences: Preferences, systemIsDark: boolean): 'light' | 'dark' {
  if (preferences.theme === 'system') return systemIsDark ? 'dark' : 'light'
  return preferences.theme
}

export class PreferencesStore {
  constructor(private storage: KeyValueStorage) {}

  load(): Preferences {
    const raw = this.storage.getItem('dsh.preferences')
    if (!raw) return {...DEFAULT_PREFERENCES}
    try {
      const value = JSON.parse(raw) as Partial<Preferences>
      const theme = value.theme === 'light' || value.theme === 'dark' || value.theme === 'system'
        ? value.theme : 'system'
      const fontScale = normalizeFontScale(value.fontScale)
      return {theme, fontScale}
    } catch {
      return {...DEFAULT_PREFERENCES}
    }
  }

  save(preferences: Preferences): void {
    this.storage.setItem('dsh.preferences', JSON.stringify({
      theme: preferences.theme,
      fontScale: normalizeFontScale(preferences.fontScale),
    }))
  }
}
