import { Maximize2, Minimize2 } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { usePluginPanelFillStore } from '@/store/plugins/navigation/plugin-panel-fill'

/** Lets the shown plugin panel cover the workspace, and puts it back. */
export function PluginPanelFillButton({
  tabKey,
  fills
}: {
  /** The shown plugin panel, or null when another tab is shown. */
  tabKey: string | null
  fills: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  if (tabKey === null) {
    return null
  }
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
          aria-pressed={fills}
          onClick={() => usePluginPanelFillStore.getState().setFilled(tabKey, !fills)}
        >
          <Icon className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
