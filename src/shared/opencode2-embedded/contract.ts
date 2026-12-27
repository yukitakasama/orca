/** Shared contract for the official OpenCode 2 web UI embedded in an Orca chat pane. */

/** Dedicated non-persistent guest partition; never shares storage with Orca browsing profiles. */
export const OPENCODE2_EMBEDDED_GUEST_PARTITION = 'orca-opencode2'

export const OPENCODE2_EMBEDDED_ENSURE_CHANNEL = 'openCode2Embedded:ensure'
export const OPENCODE2_EMBEDDED_SEND_PROMPT_CHANNEL = 'openCode2Embedded:sendPrompt'
export const OPENCODE2_EMBEDDED_GET_SESSION_CHANNEL = 'openCode2Embedded:getSession'
export const OPENCODE2_EMBEDDED_RELEASE_CHANNEL = 'openCode2Embedded:release'
export const OPENCODE2_EMBEDDED_SESSION_ACTIVITY_CHANNEL = 'openCode2Embedded:sessionActivity'

/** Whether a mapped server session already has any messages, for a clean handoff to native chat. */
export type OpenCode2EmbeddedSessionActivity = 'empty' | 'started' | 'unknown'

export type OpenCode2EmbeddedSessionRecord = {
  opencodeSessionId: string
  worktreeId: string
  directory: string
  createdAt: number
  updatedAt: number
}

export type OpenCode2EmbeddedEnsureInput = {
  sessionId: string
  worktreeId: string
  directory: string
  title?: string
}

export type OpenCode2EmbeddedEnsureResult =
  | {
      ok: true
      url: string
      partition: string
      opencodeSessionId: string
      directory: string
    }
  | { ok: false; error: string }

export type OpenCode2EmbeddedSendPromptInput = {
  sessionId: string
  text: string
}

export type OpenCode2EmbeddedSendPromptResult = { ok: true } | { ok: false; error: string }
