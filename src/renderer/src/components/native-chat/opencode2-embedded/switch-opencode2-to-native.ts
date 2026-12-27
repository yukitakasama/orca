import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import type { StructuredAgentSessionResumeSource } from '../../../../../shared/agent-session/lifecycle/operations/structured-agent-session-create'
import { adoptAgentSessionLaunchVerdict } from '@/lib/agent-session/launch/routing/agent-session-launch-plan'
import { StructuredAgentSessionCreateRefusalError } from '@/lib/agent-session/launch/structured-agent-session-launch-errors'
import { beginStructuredAgentSessionProvisionalLaunch } from '@/lib/agent-session/structured-agent-session-provisional-tab'
import { unmarkOpenCode2EmbeddedSession } from '@/lib/agent-session/launch/opencode2-embedded/embedded-session-marks'

type SwitchInput = {
  tabId: string
  sessionId: string
  worktreeId: string
  executionHostId?: ExecutionHostId
}

type OpenNativeOutcome = { ok: true } | { ok: false; missingTranscript: boolean; notified: boolean }

function isMissingTranscriptRefusal(error: unknown): boolean {
  return (
    error instanceof StructuredAgentSessionCreateRefusalError &&
    error.code === 'agent_session_identity_required' &&
    error.refusal?.code === 'agent_session_identity_required' &&
    error.refusal.details?.reason === 'transcriptNotFound'
  )
}

/**
 * Hand an embedded OpenCode 2 conversation to Orca's native ACP chat. A started conversation resumes
 * the same OpenCode session id; an empty one opens a fresh native chat. The embedded tab closes
 * only after that native chat is actually created.
 */
export async function switchOpenCode2EmbeddedToNativeChat(input: SwitchInput): Promise<boolean> {
  const api = window.api?.openCode2Embedded
  if (!api) {
    return false
  }
  const record = await api.getSession(input.sessionId)
  if (!record) {
    toast.error(translate('opencode2.switchToNative.notReady', 'OpenCode 2 chat is not ready yet.'))
    return false
  }
  const activity = await api.sessionActivity(input.sessionId).catch(() => 'unknown')
  const outcome = await openNativeChat(
    input,
    activity === 'empty' ? undefined : { providerSessionId: record.opencodeSessionId }
  )
  if (!outcome.ok && !outcome.notified) {
    toast.error(
      outcome.missingTranscript
        ? translate(
            'opencode2.switchToNative.transcriptPending',
            "OpenCode 2 hasn't saved this conversation yet. Try again after it replies."
          )
        : translate(
            'opencode2.switchToNative.failed',
            'Could not switch to Orca chat. Close the tab or try again.'
          )
    )
  }
  return outcome.ok
}

async function openNativeChat(
  input: SwitchInput,
  resumeFrom?: StructuredAgentSessionResumeSource
): Promise<OpenNativeOutcome> {
  const executionHostId = input.executionHostId ?? LOCAL_EXECUTION_HOST_ID
  const plan = adoptAgentSessionLaunchVerdict({
    route: 'structured-native-chat',
    requestId: createNonSecureContextUuid(),
    agent: 'opencode2',
    worktreeId: input.worktreeId,
    executionHostId,
    ...(resumeFrom ? { resumeFrom } : {})
  })
  let openedTabId: string | null = null
  const launch = beginStructuredAgentSessionProvisionalLaunch({
    plan,
    hooks: {},
    afterTabId: input.tabId,
    onTabOpenSettled: (tabId) => {
      openedTabId = tabId
    }
  })
  if (!launch) {
    toast.error(
      translate(
        'opencode2.switchToNative.openFailed',
        'Could not open Orca chat for this conversation.'
      )
    )
    return { ok: false, missingTranscript: false, notified: true }
  }
  openedTabId = launch.tab?.id ?? openedTabId
  const settlement = await launch.settlement
  if (settlement.kind === 'structured') {
    const state = useAppStore.getState()
    const newTabStillOpen =
      !openedTabId ||
      (state.unifiedTabsByWorktree[input.worktreeId] ?? []).some((tab) => tab.id === openedTabId)
    if (!newTabStillOpen) {
      return { ok: false, missingTranscript: false, notified: false }
    }
    unmarkOpenCode2EmbeddedSession(input.sessionId)
    await window.api.openCode2Embedded?.release(input.sessionId)
    useAppStore.getState().closeUnifiedTab(input.tabId)
    return { ok: true }
  }
  if (openedTabId) {
    useAppStore.getState().closeUnifiedTab(openedTabId)
  }
  return {
    ok: false,
    missingTranscript: settlement.kind === 'failed' && isMissingTranscriptRefusal(settlement.error),
    notified: settlement.kind === 'failed' && settlement.notified === true
  }
}
