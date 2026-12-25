import type { WebContents } from 'electron'
import { replayableShortcut } from '../../../shared/browser/guest-lifecycle/browser-page-command-target'
import {
  textInputOwnsComposition,
  type TextShortcutInput
} from '../../../shared/keybindings/text-input-shortcut-policy'
import type { KeybindingMatchOptions, KeybindingOverrides } from '../../../shared/keybindings/types'
import {
  isPunctuationIndexJump,
  type WindowShortcutAction
} from '../../../shared/keybindings/window-shortcut-policy'
import { pluginCommandMatchesChord } from '../../../shared/plugins/contributions/plugin-command-chord-match'
import { isWorkspaceScopedPluginContext } from '../../../shared/plugins/contributions/plugin-command-contribution'
import { isPluginErrored, type PluginHealth } from '../activation/plugin-activation-policy'
import type { PluginCommandRegistration } from './plugin-command-registry'

let readCommands: () => readonly PluginCommandRegistration[] = () => []

export function setPluginChordCommands(read: () => readonly PluginCommandRegistration[]): void {
  readCommands = read
}

/** Why: the renderer runs no command of an errored plugin (isLivePlugin), so main must not claim its chords. */
export function livePluginChordCommands(
  commands: readonly PluginCommandRegistration[],
  plugins: PluginHealth
): PluginCommandRegistration[] {
  return commands.filter(({ pluginKey }) => !isPluginErrored(plugins, pluginKey))
}

/** Hands a key a live plugin binds back to the renderer in place of Orca's action; returns whether it did. */
export function claimChordForPlugin(args: {
  // FORK(desk-keys) begin: panels can claim a chord with no built-in action.
  action: WindowShortcutAction | null
  // FORK(desk-keys) end
  input: TextShortcutInput
  keybindings: KeybindingOverrides | undefined
  matchOptions: KeybindingMatchOptions
  isAutoRepeat: boolean
  target: Pick<WebContents, 'send'> | null
}): boolean {
  const { action, input, keybindings, matchOptions, isAutoRepeat, target } = args
  // Why: main does not know the active workspace, so only global commands are sure to run; on a punctuation key any plugin chord outranks the index jump.
  // FORK(desk-keys) begin: only an existing punctuation action can carry a workspace command.
  const includeWorkspaceCommands =
    action !== null && isPunctuationIndexJump(action, input, process.platform)
  // FORK(desk-keys) end
  // Why: Force Reload must not need the renderer.
  if (
    // FORK(desk-keys) begin: leave input with a guest whose renderer has closed.
    (action === null && !target) ||
    action?.type === 'forceReload' ||
    // FORK(desk-keys) end
    textInputOwnsComposition(input) ||
    !readCommands().some(
      (command) =>
        (includeWorkspaceCommands || !isWorkspaceScopedPluginContext(command.context)) &&
        pluginCommandMatchesChord(command, input, process.platform, keybindings, matchOptions)
    )
  ) {
    return false
  }
  // A held key runs the command once; its repeats are swallowed.
  if (!isAutoRepeat) {
    target?.send('ui:browserPageTabShortcut', replayableShortcut(input))
  }
  return true
}
