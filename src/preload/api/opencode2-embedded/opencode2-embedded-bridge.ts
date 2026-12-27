import { ipcRenderer } from 'electron'
import {
  OPENCODE2_EMBEDDED_ENSURE_CHANNEL,
  OPENCODE2_EMBEDDED_GET_SESSION_CHANNEL,
  OPENCODE2_EMBEDDED_RELEASE_CHANNEL,
  OPENCODE2_EMBEDDED_SEND_PROMPT_CHANNEL,
  OPENCODE2_EMBEDDED_SESSION_ACTIVITY_CHANNEL,
  type OpenCode2EmbeddedSessionActivity,
  type OpenCode2EmbeddedEnsureInput,
  type OpenCode2EmbeddedEnsureResult,
  type OpenCode2EmbeddedSendPromptResult,
  type OpenCode2EmbeddedSessionRecord
} from '../../../shared/opencode2-embedded/contract'
import type { PreloadApi } from '../../api-types'

export const openCode2EmbeddedApi = {
  ensure: (input: OpenCode2EmbeddedEnsureInput): Promise<OpenCode2EmbeddedEnsureResult> =>
    ipcRenderer.invoke(OPENCODE2_EMBEDDED_ENSURE_CHANNEL, input),
  sendPrompt: (input: {
    sessionId: string
    text: string
  }): Promise<OpenCode2EmbeddedSendPromptResult> =>
    ipcRenderer.invoke(OPENCODE2_EMBEDDED_SEND_PROMPT_CHANNEL, input),
  getSession: (sessionId: string): Promise<OpenCode2EmbeddedSessionRecord | null> =>
    ipcRenderer.invoke(OPENCODE2_EMBEDDED_GET_SESSION_CHANNEL, sessionId),
  release: (sessionId: string): Promise<void> =>
    ipcRenderer.invoke(OPENCODE2_EMBEDDED_RELEASE_CHANNEL, sessionId),
  sessionActivity: (sessionId: string): Promise<OpenCode2EmbeddedSessionActivity> =>
    ipcRenderer.invoke(OPENCODE2_EMBEDDED_SESSION_ACTIVITY_CHANNEL, sessionId)
} satisfies PreloadApi['openCode2Embedded']
