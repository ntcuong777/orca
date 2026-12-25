import type { WebContents } from 'electron'
import { replayableShortcut } from '../../../shared/browser/guest-lifecycle/browser-page-command-target'
import {
  // FORK(desk-keys) begin: preserve text input when claiming standalone browser keys.
  nativeChatPromptClaimsShortcut,
  // FORK(desk-keys) end
  textInputOwnsComposition,
  type TextShortcutInput
} from '../../../shared/keybindings/text-input-shortcut-policy'
// FORK(desk-keys) begin: resolve the primary modifier for browser plugin chords.
import { hasModifier } from '../../../shared/keybindings/parser'
// FORK(desk-keys) end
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

// FORK(desk-keys) begin: browser guests can forward only standalone primary function keys.
export function isStandaloneBrowserPluginChord(input: TextShortcutInput): boolean {
  const platform = process.platform
  const primary = platform === 'darwin' ? 'meta' : 'control'
  return (
    /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(input.key ?? '') &&
    hasModifier(input, primary) &&
    !nativeChatPromptClaimsShortcut(input, platform)
  )
}
// FORK(desk-keys) end
