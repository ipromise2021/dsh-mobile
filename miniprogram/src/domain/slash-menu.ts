import type { SlashCommandGroup, SlashCommandItem } from './session-config'

/** 只识别行首或换行后的斜杠 token；已经带参数时关闭菜单。 */
export function activeSlashToken(draft: string): string | null {
  const lineStart = draft.lastIndexOf('\n') + 1
  const line = draft.slice(lineStart)
  const match = /^\/([^\s/]*)$/.exec(line)
  return match ? match[1] : null
}

export function filterCommands(
  groups: SlashCommandGroup[],
  token: string,
): SlashCommandGroup[] {
  const query = token.trim().toLowerCase()
  return groups.flatMap(group => {
    const items = query
      ? group.items.filter(item => item.name.toLowerCase().includes(query))
      : group.items
    return items.length > 0 ? [{...group, items}] : []
  })
}

/** 技能必须带尾随空格，否则会被当成同名前缀继续匹配。 */
export function commandToDraft(item: SlashCommandItem): string {
  if (item.insertText) return item.insertText
  return item.source === 'skill' ? `/${item.name} ` : `/${item.name}`
}

/** 只有 submitRequest 明确为 command-execute 才能走命令通道，其余按消息发送。 */
export function commandIsImmediate(item: SlashCommandItem): boolean {
  return item.uiKind === 'immediate' && !!item.submitText
}

export function commandSubmitRequest(item: SlashCommandItem): 'command-execute' | 'message' {
  return item.submitRequest === 'command-execute' ? 'command-execute' : 'message'
}
