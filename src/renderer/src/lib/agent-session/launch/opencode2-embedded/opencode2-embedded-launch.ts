import { openCode2EmbeddedSurfaceEnabled } from '../../../../../../shared/native-chat/settings/opencode2-chat-surface'
import { isLocalExecutionHost } from '../../../../../../shared/execution-host/execution-host'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import type { useAppStore } from '@/store/index'
import { findKnownWorktreeById } from '@/store/slices/worktrees/listing/detected-worktree-meta'
import { resolveStructuredAgentSessionOwner } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { isWebRuntimeSessionActive } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import { notifyAgentLaunchFailure } from '@/lib/agent-session/launch/failure/agent-launch-failure'
import {
  adoptAgentSessionLaunchVerdict,
  type AgentSessionLaunchPlan
} from '@/lib/agent-session/launch/routing/agent-session-launch-plan'
import type { NativeChatLaunchPromptDelivery } from '@/lib/agent-session/launch/prompt/native-chat-launch-prompt-delivery'
import type { StructuredPromptDeliveryResult } from '@/lib/agent-session/launch/structured-agent-session-launch-callers'
import type { TuiAgent } from '../../../../../../shared/agent-launch/catalog/tui-agent'

/** New local OpenCode 2 chats open the official embedded UI unless the user picked Orca's native chat. */
function resolveOpenCode2EmbeddedLaunch(input: {
  state: ReturnType<typeof useAppStore.getState>
  agent: TuiAgent
  plan: AgentSessionLaunchPlan
  worktreeId: string
  routePromptDelivery: NativeChatLaunchPromptDelivery
}): { directory: string } | null {
  const { state, agent, plan, worktreeId, routePromptDelivery } = input
  if (agent !== 'opencode2' || plan.route !== 'structured-native-chat') {
    return null
  }
  if (isWebClientLocation() || !window.api?.openCode2Embedded) {
    return null
  }
  if (!openCode2EmbeddedSurfaceEnabled(state.settings)) {
    return null
  }
  if (plan.resumeFrom || plan.forkFrom || plan.promptKeptByCaller) {
    return null
  }
  if (
    (plan.promptAttachments?.length ?? 0) > 0 ||
    (plan.promptSkills?.length ?? 0) > 0 ||
    plan.preparePrompt ||
    routePromptDelivery === 'draft'
  ) {
    return null
  }
  const executionHostId =
    plan.executionHostId ?? resolveStructuredAgentSessionOwner(state, worktreeId)
  if (!isLocalExecutionHost(executionHostId)) {
    return null
  }
  if (isWebRuntimeSessionActive(runtimeEnvironmentIdOrLocalUnlessTwin(state, worktreeId))) {
    return null
  }
  const worktree = findKnownWorktreeById(state, worktreeId, executionHostId ?? undefined)
  if (!worktree?.path) {
    return null
  }
  return { directory: worktree.path }
}

export type OpenCode2EmbeddedLaunchPreparation = {
  plan: AgentSessionLaunchPlan
  embedded: { directory: string; prompt?: string; onPromptDelivered?: () => void }
}

/** Strip the opening prompt from the ACP plan and hand it to the embedded server after create. */
export function prepareOpenCode2EmbeddedLaunch(input: {
  state: ReturnType<typeof useAppStore.getState>
  agent: TuiAgent
  plan: AgentSessionLaunchPlan
  worktreeId: string
  routePromptDelivery: NativeChatLaunchPromptDelivery
  prompt: string
}): OpenCode2EmbeddedLaunchPreparation | null {
  const resolved = resolveOpenCode2EmbeddedLaunch(input)
  if (!resolved) {
    return null
  }
  const {
    prompt: _prompt,
    promptAttachments: _promptAttachments,
    promptSkills: _promptSkills,
    preparePrompt: _preparePrompt,
    promptDelivery: _promptDelivery,
    onPromptDelivered,
    ...baseVerdict
  } = input.plan
  const prompt = input.prompt.trim()
  return {
    plan: adoptAgentSessionLaunchVerdict(baseVerdict),
    embedded: {
      directory: resolved.directory,
      ...(prompt ? { prompt } : {}),
      ...(onPromptDelivered ? { onPromptDelivered } : {})
    }
  }
}

/** Ensure the server session exists and send the opening prompt through the embedded server API. */
export async function deliverOpenCode2EmbeddedInitialPrompt(input: {
  sessionId: string
  worktreeId: string
  directory: string
  prompt?: string
  onPromptDelivered?: () => void
}): Promise<StructuredPromptDeliveryResult> {
  const api = window.api?.openCode2Embedded
  if (!api) {
    return { delivered: false, failureNotified: false }
  }
  const ensured = await api.ensure({
    sessionId: input.sessionId,
    worktreeId: input.worktreeId,
    directory: input.directory
  })
  if (!ensured.ok) {
    notifyAgentLaunchFailure('opencode2')
    return { delivered: false, failureNotified: true }
  }
  const text = input.prompt?.trim() ?? ''
  if (!text) {
    return { delivered: true, failureNotified: false }
  }
  const sent = await api.sendPrompt({ sessionId: input.sessionId, text })
  if (!sent.ok) {
    notifyAgentLaunchFailure('opencode2')
    return { delivered: false, failureNotified: true }
  }
  input.onPromptDelivered?.()
  return { delivered: true, failureNotified: false }
}
