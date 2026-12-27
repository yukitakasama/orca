import type {
  OpenCode2EmbeddedEnsureInput,
  OpenCode2EmbeddedEnsureResult,
  OpenCode2EmbeddedSendPromptResult,
  OpenCode2EmbeddedSessionActivity,
  OpenCode2EmbeddedSessionRecord
} from '../../../shared/opencode2-embedded/contract'

export type OpenCode2EmbeddedApi = {
  ensure: (input: OpenCode2EmbeddedEnsureInput) => Promise<OpenCode2EmbeddedEnsureResult>
  sendPrompt: (input: {
    sessionId: string
    text: string
  }) => Promise<OpenCode2EmbeddedSendPromptResult>
  getSession: (sessionId: string) => Promise<OpenCode2EmbeddedSessionRecord | null>
  release: (sessionId: string) => Promise<void>
  sessionActivity: (sessionId: string) => Promise<OpenCode2EmbeddedSessionActivity>
}
