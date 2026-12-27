import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import {
  normalizeOpenCode2ChatSurface,
  type OpenCode2ChatSurface
} from '../../../../../shared/native-chat/settings/opencode2-chat-surface'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { matchesSettingsSearch } from '../search/settings-search'

type OpenCode2ChatSurfaceSettingProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void | Promise<void>
  forceVisible?: boolean
}

/** New interactive OpenCode 2 chats default to the official OpenCode 2 UI, with native chat optional. */
export function OpenCode2ChatSurfaceSetting({
  settings,
  updateSettings,
  forceVisible = false
}: OpenCode2ChatSurfaceSettingProps): React.JSX.Element | null {
  const t = useTranslate()
  const query = useAppStoreKey('settingsSearchQuery')
  const title = t('settings.chat.openCode2Surface.title', 'OpenCode 2 chat interface')
  const description = t(
    'settings.chat.openCode2Surface.description',
    'New OpenCode 2 chats open the official OpenCode 2 UI inside the pane. Switch any chat to Orca chat from its header.'
  )
  if (!forceVisible && !matchesSettingsSearch(query, [{ title, description }])) {
    return null
  }
  const surface = normalizeOpenCode2ChatSurface(settings.openCode2ChatSurface)
  const choose = (next: OpenCode2ChatSurface): void => {
    void updateSettings({ openCode2ChatSurface: next })
  }
  return (
    <SettingsGroup>
      <SettingsRow
        label={<span className="text-lg font-semibold">{title}</span>}
        description={
          surface === 'embedded'
            ? t(
                'settings.chat.openCode2Surface.embeddedDescription',
                'New OpenCode 2 chats open the official OpenCode 2 UI.'
              )
            : t(
                'settings.chat.openCode2Surface.nativeDescription',
                'New OpenCode 2 chats open in Orca’s native chat UI.'
              )
        }
        control={
          <Button
            variant={surface === 'embedded' ? 'outline' : 'default'}
            onClick={() => choose(surface === 'embedded' ? 'native' : 'embedded')}
          >
            {surface === 'embedded'
              ? t('settings.chat.openCode2Surface.useNative', 'Use Orca chat')
              : t('settings.chat.openCode2Surface.useEmbedded', 'Use OpenCode 2 UI')}
          </Button>
        }
      />
    </SettingsGroup>
  )
}
