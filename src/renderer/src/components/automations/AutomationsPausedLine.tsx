import React from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { appStoreActions } from '@/store/actions'
import { useAppStoreKey } from '@/store/use-app-store-keys'

/** Shown while a plugin paused Orca's own automation starts; "Go on" ends the pause, also when
 *  that plugin is gone. */
export function AutomationsPausedLine(): React.JSX.Element | null {
  const pausedBy = useAppStoreKey('settings', (settings) => settings?.automationsPausedBy?.name)
  const t = useTranslate()
  if (!pausedBy) {
    return null
  }
  return (
    <div
      role="status"
      className="flex shrink-0 items-center gap-3 border-b border-border px-4 py-2 text-sm"
    >
      <span className="min-w-0 truncate">
        {t('auto.components.automations.AutomationsPausedLine.pausedBy', 'Paused by {{value0}}', {
          value0: pausedBy
        })}
      </span>
      <Button
        variant="outline"
        size="sm"
        onClick={() => void appStoreActions.updateSettings({ automationsPausedBy: null })}
      >
        {t('auto.components.automations.AutomationsPausedLine.goOn', 'Go on')}
      </Button>
    </div>
  )
}
