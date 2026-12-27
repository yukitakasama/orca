import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useEffect, useState, type JSX } from 'react'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import type { NativeChatStructuredViewProps } from '../../native-chat-view-types'
import {
  isOpenCode2EmbeddedSessionMarked,
  markOpenCode2EmbeddedSession
} from '@/lib/agent-session/launch/opencode2-embedded/embedded-session-marks'

const NativeChatView = lazy(() => import('../../NativeChatView'))
const OpenCode2EmbeddedChat = lazy(() =>
  import('../../opencode2-embedded/OpenCode2EmbeddedChat').then((module) => ({
    default: module.OpenCode2EmbeddedChat
  }))
)

export type NativeChatOrOpenCode2SurfaceProps = {
  mode: 'structured'
  tabId: string
  groupId?: string
  sessionId: string
  target: NativeChatStructuredViewProps['target']
  agent: NativeChatStructuredViewProps['agent']
  isVisible: boolean
  isFocusedGroup: boolean
  worktreeId: string
  executionHostId?: ExecutionHostId
}

/** OpenCode 2 chats mapped to an embedded server session render the official UI; others stay native. */
export function NativeChatOrOpenCode2Surface({
  mode,
  tabId,
  groupId,
  sessionId,
  target,
  agent,
  isVisible,
  isFocusedGroup,
  worktreeId,
  executionHostId
}: NativeChatOrOpenCode2SurfaceProps): JSX.Element | null {
  const [resolved, setResolved] = useState<{ sessionId: string; embedded: boolean } | null>(() => {
    if (agent !== 'opencode2') {
      return { sessionId, embedded: false }
    }
    return window.api?.openCode2Embedded && isOpenCode2EmbeddedSessionMarked(sessionId)
      ? { sessionId, embedded: true }
      : null
  })

  useEffect(() => {
    if (agent !== 'opencode2') {
      setResolved({ sessionId, embedded: false })
      return
    }
    if (isOpenCode2EmbeddedSessionMarked(sessionId)) {
      setResolved({ sessionId, embedded: true })
      return
    }
    const api = window.api?.openCode2Embedded
    if (!api) {
      setResolved({ sessionId, embedded: false })
      return
    }
    let cancelled = false
    setResolved(null)
    void api
      .getSession(sessionId)
      .then((record) => {
        if (cancelled) {
          return
        }
        if (record) {
          markOpenCode2EmbeddedSession(sessionId)
        }
        setResolved({ sessionId, embedded: Boolean(record) })
      })
      .catch(() => {
        if (!cancelled) {
          setResolved({ sessionId, embedded: false })
        }
      })
    return () => {
      cancelled = true
    }
  }, [agent, sessionId])

  if (!resolved || resolved.sessionId !== sessionId) {
    return null
  }
  if (resolved.embedded) {
    return (
      <OpenCode2EmbeddedChat
        tabId={tabId}
        sessionId={sessionId}
        worktreeId={worktreeId}
        executionHostId={executionHostId}
      />
    )
  }
  return (
    <NativeChatView
      mode={mode}
      tabId={tabId}
      groupId={groupId}
      sessionId={sessionId}
      agent={agent}
      isVisible={isVisible}
      isFocusedGroup={isFocusedGroup}
      target={target}
    />
  )
}
