import {
  adoptAgentSessionLaunchVerdict,
  type AgentSessionLaunchPlan
} from '@/lib/agent-session/launch/routing/agent-session-launch-plan'
import type { LaunchAgentInNewTabArgs } from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-args'
import type {
  AgentLaunchSurface,
  AgentTabLaunchOutcome
} from '@/lib/agent-session/launch/new-tab/launch-agent-in-new-tab-host-agents'
import type { StructuredAgentLaunchSettlement } from '@/lib/agent-session/launch/continuation/structured-agent-launch-settlement'
import type { StructuredPromptDeliveryResult } from '@/lib/agent-session/launch/structured-agent-session-launch-callers'
import type { StructuredLaunchTerminal } from '@/lib/agent-session/launch/structured-agent-session-launch-admission'
import { beginStructuredAgentSessionProvisionalLaunch } from '@/lib/agent-session/structured-agent-session-provisional-tab'
import { structuredLaunchTerminalFromOutcome } from '@/lib/agent-session/launch/structured-launch-terminal-outcome'
import type { NativeChatComposerFocusIntent } from '@/lib/text-input/focus/native-chat-composer-focus-intent'
import { markOpenCode2EmbeddedSession } from '@/lib/agent-session/launch/opencode2-embedded/embedded-session-marks'
import { deliverOpenCode2EmbeddedInitialPrompt } from '@/lib/agent-session/launch/opencode2-embedded/opencode2-embedded-launch'

type StructuredFromNewTab = {
  surface: AgentLaunchSurface
  pasteDraftAfterLaunch: false
  structuredSettlement: Promise<StructuredAgentLaunchSettlement>
  promptDeliveryResult?: Promise<StructuredPromptDeliveryResult>
}

/** Ask the owning host to admit chat before publication; refusal falls back to the caller’s configured surface or a terminal where the CLI is installed. */
export function launchStructuredAgentFromNewTab(args: {
  plan: AgentSessionLaunchPlan
  worktreeId: string
  groupId?: string
  focusIntent?: NativeChatComposerFocusIntent
  beforeSurfaceOpen?: LaunchAgentInNewTabArgs['beforeSurfaceOpen']
  onHostDeclined?: () => StructuredLaunchTerminal
  openTerminal: (terminalPlan: AgentSessionLaunchPlan, activate?: false) => AgentTabLaunchOutcome
  /** New OpenCode 2 chats open the official UI; the opening prompt goes to its server, not ACP. */
  embeddedOpenCode2?: {
    directory: string
    prompt?: string
    onPromptDelivered?: () => void
  }
}): StructuredFromNewTab | Extract<AgentTabLaunchOutcome, { refused: unknown }> | null {
  const { plan, beforeSurfaceOpen, embeddedOpenCode2 } = args
  if (beforeSurfaceOpen?.({ kind: 'host-published' }) === false) {
    return null
  }
  const launchPlan = embeddedOpenCode2
    ? {
        ...plan,
        begin: (
          hooks: Parameters<AgentSessionLaunchPlan['begin']>[0],
          target?: Parameters<AgentSessionLaunchPlan['begin']>[1]
        ) => {
          const handle = plan.begin(hooks, target)
          if (handle?.sessionId) {
            markOpenCode2EmbeddedSession(handle.sessionId)
          }
          return handle
        }
      }
    : plan
  const launch = beginStructuredAgentSessionProvisionalLaunch({
    plan: launchPlan,
    hooks: {},
    ...(args.focusIntent ? { focusIntent: args.focusIntent } : {}),
    target: { worktreeId: args.worktreeId },
    ...(args.groupId ? { targetGroupId: args.groupId } : {}),
    ...(args.onHostDeclined ? { declinedOpensCallerSurface: true as const } : {}),
    onHostDeclined: (_target, activate) => {
      if (args.onHostDeclined) {
        return args.onHostDeclined()
      }
      return structuredLaunchTerminalFromOutcome(
        args.openTerminal(
          adoptAgentSessionLaunchVerdict({
            route: 'terminal-tui',
            requestId: plan.requestId,
            agent: plan.agent,
            worktreeId: args.worktreeId
          }),
          activate
        )
      )
    }
  })
  if (!launch) {
    return { refused: { delivered: false, failureNotified: true } }
  }
  let promptDeliveryResult = launch.promptDeliveryResult
  if (embeddedOpenCode2) {
    const embedded = embeddedOpenCode2
    const initialDelivery = launch.settlement.then((settlement) => {
      if (settlement.kind !== 'structured') {
        return {
          delivered: false,
          failureNotified: settlement.kind === 'failed' && settlement.notified === true
        }
      }
      return deliverOpenCode2EmbeddedInitialPrompt({
        sessionId: settlement.sessionId,
        worktreeId: args.worktreeId,
        directory: embedded.directory,
        ...(embedded.prompt !== undefined ? { prompt: embedded.prompt } : {}),
        ...(embedded.onPromptDelivered ? { onPromptDelivered: embedded.onPromptDelivered } : {})
      })
    })
    if (embedded.prompt?.trim()) {
      promptDeliveryResult = initialDelivery
    } else {
      void initialDelivery.catch(() => undefined)
    }
  }
  return {
    surface: launch.tab ? { kind: 'local-chat', tabId: launch.tab.id } : { kind: 'host-published' },
    pasteDraftAfterLaunch: false,
    structuredSettlement: launch.settlement,
    ...(promptDeliveryResult ? { promptDeliveryResult } : {})
  }
}
