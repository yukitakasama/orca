import type { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { resolveMainBundleDir } from '../../worker-threads/worker-thread-entry-path'
import { registerHostFrameNavigationGuard } from './host-frame-navigation-guard'
import { installPrivilegedWindowNavigationPolicy } from './privileged-window-navigation'
import { hardenPluginFrameGuestPreferences } from './plugin-frame-guest-preferences'
import { installNativeChatVisualGuestTheme } from '../../host/native-chat-visual-guest-theme'
import {
  admitPluginFrameAttach,
  attachPluginFrameGuest,
  isPluginFramePartition
} from '../../plugins/panels/guest-isolation/plugin-frame-guest-registry'
import { whenBrowserHubLoaded } from '../../browser/hub/browser-hub-loader'
import type { BrowserWebviewHostPolicy } from './browser-webview-host-policy'
import { OPENCODE2_EMBEDDED_GUEST_PARTITION } from '../../../shared/opencode2-embedded/contract'
import {
  admitOpenCode2EmbeddedGuestAttach,
  attachOpenCode2EmbeddedGuest
} from '../../opencode/embedded/opencode2-embedded-guest-policy'

export function installMainWindowWebviewSecurity(mainWindow: BrowserWindow): void {
  const host = mainWindow.webContents
  installNativeChatVisualGuestTheme(mainWindow)
  installPrivilegedWindowNavigationPolicy(host)
  // Why: plugin panels are frames of this renderer; same IP-handling fence as doc preview guests.
  host.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  // Install containment before any plugin/chat srcdoc frame is created.
  registerHostFrameNavigationGuard(host)

  let browserPolicy: BrowserWebviewHostPolicy | null = null
  const stopWaiting = whenBrowserHubLoaded((hub) => {
    if (!host.isDestroyed()) {
      browserPolicy = hub.installBrowserWebviewHostPolicy(mainWindow)
    }
  })
  host.once('destroyed', stopWaiting)

  const pluginFrameGuestPreload = join(
    resolveMainBundleDir(__dirname),
    'plugin-frame-guest-preload.js'
  )
  host.on('will-attach-webview', (event, webPreferences, params) => {
    const partition = typeof webPreferences.partition === 'string' ? webPreferences.partition : ''
    // The official OpenCode 2 UI gets a hardened, preload-free guest bound to Orca's loopback server.
    if (partition === OPENCODE2_EMBEDDED_GUEST_PARTITION) {
      if (!admitOpenCode2EmbeddedGuestAttach(typeof params.src === 'string' ? params.src : '')) {
        event.preventDefault()
        return
      }
      delete params.preload
      delete params.allowpopups
      delete webPreferences.preload
      Reflect.deleteProperty(webPreferences, 'preloadURL')
      delete webPreferences.additionalArguments
      webPreferences.nodeIntegration = false
      webPreferences.nodeIntegrationInSubFrames = false
      webPreferences.contextIsolation = true
      webPreferences.sandbox = true
      webPreferences.webSecurity = true
      webPreferences.allowRunningInsecureContent = false
      webPreferences.enableBlinkFeatures = ''
      webPreferences.disableBlinkFeatures = ''
      webPreferences.partition = partition
      return
    }
    // Plugin partitions are their own rule: never a browser guest, never another plugin's origin.
    if (isPluginFramePartition(partition)) {
      if (!admitPluginFrameAttach(partition, typeof params.src === 'string' ? params.src : '')) {
        event.preventDefault()
        return
      }
      hardenPluginFrameGuestPreferences(webPreferences, pluginFrameGuestPreload, partition)
      delete params.preload
      delete params.allowpopups
      return
    }
    // Browser, document and extension guests attach only after the IPC that minted them loaded the hub.
    if (!browserPolicy) {
      event.preventDefault()
      return
    }
    browserPolicy.willAttach(event, webPreferences, params)
  })

  host.on('did-attach-webview', (_event, guest) => {
    if (attachOpenCode2EmbeddedGuest(guest)) {
      return
    }
    if (attachPluginFrameGuest(guest, host)) {
      return
    }
    browserPolicy?.didAttach(guest)
  })
}
