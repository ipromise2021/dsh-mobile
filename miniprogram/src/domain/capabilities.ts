import { objectValue, stringValue } from '../gateway/types'

export interface CapabilitySet {
  queue: boolean
  team: boolean
  subagents: boolean
  schedule: boolean
  plugins: boolean
  bot: boolean
  files: boolean
  speech: boolean
  changes: boolean
  sessionCreate: boolean
  sessionAgentPreset: boolean
  commands: boolean
}

const REQUIRED: Record<keyof CapabilitySet, string> = {
  queue: 'queue-control',
  team: 'agent-team-v1',
  subagents: 'subagent-conversations-v1',
  schedule: 'schedule-management-v2',
  plugins: 'plugin-management-v1',
  bot: 'bot-v1',
  files: 'file-upload-v1',
  speech: 'speech-input-v1',
  changes: 'workspace-changes-v1',
  sessionCreate: 'session-create',
  sessionAgentPreset: 'session-agent-preset',
  commands: 'commands',
}

export function hasCapability(capabilities: string[], name: string): boolean {
  return capabilities.includes(name)
}

/**
 * 只按宿主实际声明的能力开启入口；
 * 未声明即视为不可用，不用页面乐观状态掩盖。
 */
export function capabilitiesFor(capabilities: string[]): CapabilitySet {
  const result = {} as CapabilitySet
  for (const key of Object.keys(REQUIRED) as (keyof CapabilitySet)[]) {
    result[key] = hasCapability(capabilities, REQUIRED[key])
  }
  return result
}

export function resolveHostVersion(frame: unknown): string | null {
  const value = objectValue(frame) ?? {}
  return stringValue(value.dshVersion) ?? stringValue(value.version) ?? null
}
