import type { OpenCode2EmbeddedApi } from '../../../../../preload/api/opencode2-embedded/opencode2-embedded-api'
import { translate } from '@/i18n/i18n'

/** Web clients and remote hosts have no local OpenCode 2 server to embed. */
export function createWebOpenCode2EmbeddedApi(): OpenCode2EmbeddedApi {
  const desktopOnly = (): string =>
    translate(
      'opencode2.embedded.desktopOnly',
      'The OpenCode 2 UI is available only in the desktop app.'
    )
  return {
    ensure: async () => ({
      ok: false,
      error: desktopOnly()
    }),
    sendPrompt: async () => ({
      ok: false,
      error: desktopOnly()
    }),
    getSession: async () => null,
    release: async () => {},
    sessionActivity: async () => 'unknown'
  }
}
