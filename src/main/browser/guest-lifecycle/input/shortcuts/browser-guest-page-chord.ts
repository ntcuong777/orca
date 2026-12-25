import { keybindingMatchesAction } from '../../../../../shared/keybindings/matching'
import type { KeybindingOverrides } from '../../../../../shared/keybindings/types'
import type { WindowShortcutInput } from '../../../../../shared/keybindings/window-shortcut-policy'

// In precedence order: the first match wins, for the dispatch chain and the plugin-claim exclusion alike.
const BROWSER_PAGE_CHORDS = [
  'browser.focusAddressBar',
  'browser.showHistory',
  'browser.hardReload',
  'browser.reload',
  'browser.find',
  'browser.annotateElement',
  'browser.back',
  'browser.forward'
] as const

export type BrowserPageChord = (typeof BROWSER_PAGE_CHORDS)[number]

export function matchBrowserPageChord(
  input: WindowShortcutInput,
  keybindings: KeybindingOverrides | undefined,
  hasWorkspace: () => boolean
): BrowserPageChord | null {
  return (
    BROWSER_PAGE_CHORDS.find(
      (id) =>
        keybindingMatchesAction(id, input, process.platform, keybindings) &&
        // Client-hosted panes have no workspace or annotation listener; leave the chord to the page.
        (id !== 'browser.annotateElement' || hasWorkspace())
    ) ?? null
  )
}
