/** Interactive OpenCode 2 chats default to the official embedded UI; 'native' keeps Orca's chat UI. */
export type OpenCode2ChatSurface = 'embedded' | 'native'

export function normalizeOpenCode2ChatSurface(value: unknown): OpenCode2ChatSurface {
  return value === 'native' ? 'native' : 'embedded'
}

export function openCode2EmbeddedSurfaceEnabled(
  settings: { readonly openCode2ChatSurface?: unknown } | null | undefined
): boolean {
  return normalizeOpenCode2ChatSurface(settings?.openCode2ChatSurface) === 'embedded'
}
