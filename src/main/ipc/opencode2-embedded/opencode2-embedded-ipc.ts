import { ipcMain } from 'electron'
import {
  OPENCODE2_EMBEDDED_ENSURE_CHANNEL,
  OPENCODE2_EMBEDDED_GET_SESSION_CHANNEL,
  OPENCODE2_EMBEDDED_RELEASE_CHANNEL,
  OPENCODE2_EMBEDDED_SEND_PROMPT_CHANNEL,
  OPENCODE2_EMBEDDED_SESSION_ACTIVITY_CHANNEL,
  type OpenCode2EmbeddedEnsureInput,
  type OpenCode2EmbeddedSendPromptInput
} from '../../../shared/opencode2-embedded/contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isPlainRecord } from '../../../shared/validation/plain-record'

function isEnsureInput(value: unknown): value is OpenCode2EmbeddedEnsureInput {
  if (!isPlainRecord(value)) {
    return false
  }
  return (
    typeof value.sessionId === 'string' &&
    value.sessionId.length > 0 &&
    typeof value.worktreeId === 'string' &&
    value.worktreeId.length > 0 &&
    typeof value.directory === 'string' &&
    value.directory.length > 0 &&
    (value.title === undefined || typeof value.title === 'string')
  )
}

function isPromptInput(value: unknown): value is OpenCode2EmbeddedSendPromptInput {
  return (
    isPlainRecord(value) && typeof value.sessionId === 'string' && typeof value.text === 'string'
  )
}

export function registerOpenCode2EmbeddedHandlers(runtime: OrcaRuntimeService): void {
  const service = async () => {
    const { getOpenCode2EmbeddedService } =
      await import('../../opencode/embedded/opencode2-embedded-service')
    return getOpenCode2EmbeddedService(runtime)
  }
  ipcMain.handle(OPENCODE2_EMBEDDED_ENSURE_CHANNEL, async (_event, input: unknown) => {
    if (!isEnsureInput(input)) {
      return { ok: false as const, error: 'Invalid OpenCode 2 chat request.' }
    }
    return (await service()).ensureSession(input)
  })
  ipcMain.handle(OPENCODE2_EMBEDDED_SEND_PROMPT_CHANNEL, async (_event, input: unknown) => {
    if (!isPromptInput(input)) {
      return { ok: false as const, error: 'Invalid OpenCode 2 prompt.' }
    }
    return (await service()).sendPrompt(input.sessionId, input.text)
  })
  ipcMain.handle(OPENCODE2_EMBEDDED_GET_SESSION_CHANNEL, async (_event, sessionId: unknown) => {
    if (typeof sessionId !== 'string' || !sessionId) {
      return null
    }
    return (await service()).getSession(sessionId)
  })
  ipcMain.handle(OPENCODE2_EMBEDDED_RELEASE_CHANNEL, async (_event, sessionId: unknown) => {
    if (typeof sessionId === 'string' && sessionId) {
      ;(await service()).releaseSession(sessionId)
    }
  })
  ipcMain.handle(
    OPENCODE2_EMBEDDED_SESSION_ACTIVITY_CHANNEL,
    async (_event, sessionId: unknown) => {
      if (typeof sessionId !== 'string' || !sessionId) {
        return 'unknown' as const
      }
      return (await service()).sessionActivity(sessionId)
    }
  )
}
