import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { Loader2, MessageSquare } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { translate } from '@/i18n/i18n'
import { agentCliProductName } from '@/components/agent-cli-update/agent-cli-product-name'
import { useWorktreeById } from '@/store/workspaces/selection/use-selected-worktree'
import {
  LOCAL_EXECUTION_HOST_ID,
  type ExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { markOpenCode2EmbeddedSession } from '@/lib/agent-session/launch/opencode2-embedded/embedded-session-marks'
import { switchOpenCode2EmbeddedToNativeChat } from './switch-opencode2-to-native'

type EmbeddedUiState =
  | { phase: 'loading' }
  | { phase: 'ready'; url: string; partition: string }
  | { phase: 'error'; error: string }

export type OpenCode2EmbeddedChatProps = {
  tabId: string
  sessionId: string
  worktreeId: string
  executionHostId?: ExecutionHostId
}

/**
 * Hosts the official OpenCode 2 web UI in a hardened guest view. Main owns the loopback server,
 * auth token, session mapping and guest policy; this component only frames the guest.
 */
export function OpenCode2EmbeddedChat({
  tabId,
  sessionId,
  worktreeId,
  executionHostId
}: OpenCode2EmbeddedChatProps): JSX.Element {
  const t = useTranslate()
  const hostId = executionHostId ?? LOCAL_EXECUTION_HOST_ID
  const directory = useWorktreeById(worktreeId, hostId)?.path ?? ''
  const [attempt, setAttempt] = useState(0)
  const [ui, setUi] = useState<EmbeddedUiState>({ phase: 'loading' })
  const [guestReady, setGuestReady] = useState(false)
  const [switching, setSwitching] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const api = window.api?.openCode2Embedded
    if (!api) {
      setUi({
        phase: 'error',
        error: translate(
          'opencode2.embedded.desktopOnly',
          'The OpenCode 2 UI is available only in the desktop app.'
        )
      })
      return
    }
    if (!directory) {
      setUi({
        phase: 'error',
        error: translate(
          'opencode2.embedded.workspaceMissing',
          'The workspace folder could not be resolved.'
        )
      })
      return
    }
    let cancelled = false
    setUi({ phase: 'loading' })
    setGuestReady(false)
    void api
      .ensure({ sessionId, worktreeId, directory })
      .then((result) => {
        if (cancelled) {
          return
        }
        if (result.ok) {
          markOpenCode2EmbeddedSession(sessionId)
          setUi({ phase: 'ready', url: result.url, partition: result.partition })
        } else {
          setUi({ phase: 'error', error: result.error })
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setUi({
            phase: 'error',
            error:
              error instanceof Error
                ? error.message
                : translate('opencode2.embedded.startFailed', 'OpenCode 2 could not start.')
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [attempt, directory, sessionId, worktreeId])

  useEffect(() => {
    const container = containerRef.current
    if (!container || ui.phase !== 'ready') {
      return
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Electron's createElement returns WebviewTag for the webview tag, which standard DOM types omit.
    const webview = document.createElement('webview') as Electron.WebviewTag
    webview.setAttribute('partition', ui.partition)
    webview.setAttribute('webpreferences', 'disableHtmlFullscreenWindowResize=true')
    webview.setAttribute('src', ui.url)
    webview.setAttribute('title', 'OpenCode 2')
    webview.style.display = 'flex'
    webview.style.flex = '1'
    webview.style.minHeight = '0'
    webview.style.width = '100%'
    webview.style.height = '100%'
    webview.style.border = '0'
    const onReady = (): void => setGuestReady(true)
    webview.addEventListener('dom-ready', onReady)
    container.appendChild(webview)
    return () => {
      webview.removeEventListener('dom-ready', onReady)
      webview.remove()
    }
  }, [ui])

  const retry = useCallback(() => setAttempt((value) => value + 1), [])
  const switchToNative = useCallback(() => {
    if (switching) {
      return
    }
    setSwitching(true)
    void switchOpenCode2EmbeddedToNativeChat({
      tabId,
      sessionId,
      worktreeId,
      ...(executionHostId ? { executionHostId } : {})
    }).finally(() => setSwitching(false))
  }, [executionHostId, sessionId, switching, tabId, worktreeId])

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{agentCliProductName('opencode2', t)}</span>
          <span className="truncate">
            {t('opencode2.embedded.subtitle', 'Official OpenCode 2 UI')}
          </span>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={switching}
          onClick={switchToNative}
          title={t('opencode2.switchToNative.tooltip', 'Continue this conversation in Orca chat')}
        >
          {switching ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <MessageSquare className="size-3.5" />
          )}
          {t('opencode2.switchToNative.label', 'Open Orca chat')}
        </Button>
      </div>
      <div className="relative flex min-h-0 w-full flex-1">
        {ui.phase === 'loading' ? (
          <div className="absolute inset-0 z-10 flex items-center justify-center bg-background">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : null}
        {ui.phase === 'error' ? (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background px-6 text-center">
            <p className="max-w-md text-sm text-muted-foreground">{ui.error}</p>
            <Button variant="outline" size="sm" onClick={retry}>
              {t('common.retry', 'Retry')}
            </Button>
          </div>
        ) : null}
        {ui.phase === 'ready' && !guestReady ? (
          <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-background">
            <Loader2 className="size-5 animate-spin text-muted-foreground" />
          </div>
        ) : null}
        <div ref={containerRef} className="flex min-h-0 w-full flex-1 bg-background" />
      </div>
    </div>
  )
}
