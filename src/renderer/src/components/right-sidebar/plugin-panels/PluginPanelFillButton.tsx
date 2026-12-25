import { Maximize2, Minimize2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { keepFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import { useTranslate } from '@/i18n/use-translate'
import { usePluginPanelFillStore } from '@/store/plugins/navigation/plugin-panel-fill'

/** Lets the shown plugin panel cover the workspace, and puts it back. */
export function PluginPanelFillButton({
  tabKey,
  fills
}: {
  /** The shown plugin panel. */
  tabKey: string
  fills: boolean
}): React.JSX.Element {
  const t = useTranslate()
  // Upstream's window-control words: words of our own would touch all eleven language files.
  const label = fills ? t('auto.App.66f0a552e5', 'Restore') : t('auto.App.c9d6f98459', 'Maximize')
  const Icon = fills ? Minimize2 : Maximize2
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="sidebar-toggle"
          aria-label={label}
          onClick={() => usePluginPanelFillStore.getState().setFilled(tabKey, !fills)}
          {...keepFocusPressProps}
        >
          <Icon className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
