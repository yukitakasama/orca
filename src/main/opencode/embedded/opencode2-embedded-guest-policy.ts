import { session, type WebContents } from 'electron'
import { OPENCODE2_EMBEDDED_GUEST_PARTITION } from '../../../shared/opencode2-embedded/contract'

let serverOrigin: string | null = null
let allowedSessionIds: ReadonlySet<string> = new Set()
const attachedGuests = new WeakSet<WebContents>()
let permissionSessionInstalled = false

export function setOpenCode2EmbeddedGuestPolicy(
  origin: string | null,
  sessionIds: Iterable<string> = []
): void {
  serverOrigin = origin
  allowedSessionIds = new Set(sessionIds)
}

function isAllowedGuestUrl(src: string): boolean {
  if (!serverOrigin) {
    return false
  }
  try {
    return new URL(src).origin === serverOrigin
  } catch {
    return false
  }
}

/** Only a loopback URL served by this run's OpenCode server for a tracked session may attach. */
export function admitOpenCode2EmbeddedGuestAttach(src: string): boolean {
  if (!serverOrigin) {
    return false
  }
  let url: URL
  try {
    url = new URL(src)
  } catch {
    return false
  }
  if (url.origin !== serverOrigin || url.username || url.password) {
    return false
  }
  const pathSession = url.pathname.match(/^\/session\/([A-Za-z0-9_-]+)$/)?.[1] ?? null
  const sessionId = url.pathname === '/' ? url.searchParams.get('session') : pathSession
  return sessionId !== null && allowedSessionIds.has(sessionId)
}

/** Install navigation, popup and permission fences once the guest attaches. */
export function attachOpenCode2EmbeddedGuest(guest: WebContents): boolean {
  if (guest.session !== session.fromPartition(OPENCODE2_EMBEDDED_GUEST_PARTITION)) {
    return false
  }
  if (attachedGuests.has(guest)) {
    return true
  }
  attachedGuests.add(guest)
  guest.setMaxListeners(100)
  guest.setWindowOpenHandler(() => ({ action: 'deny' }))
  guest.on('will-attach-webview', (event) => event.preventDefault())
  guest.on('will-navigate', (event, url) => {
    if (!isAllowedGuestUrl(url)) {
      event.preventDefault()
    }
  })
  guest.on('will-redirect', (event, url) => {
    if (!isAllowedGuestUrl(url)) {
      event.preventDefault()
    }
  })
  guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  if (!permissionSessionInstalled) {
    permissionSessionInstalled = true
    const guestSession = session.fromPartition(OPENCODE2_EMBEDDED_GUEST_PARTITION)
    guestSession.setPermissionRequestHandler((contents, permission, callback) => {
      callback(permission === 'clipboard-sanitized-write' && isAllowedGuestUrl(contents.getURL()))
    })
    guestSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) => {
      return permission === 'clipboard-sanitized-write' && isAllowedGuestUrl(requestingOrigin)
    })
    guestSession.on('will-download', (event) => event.preventDefault())
  }
  return true
}
