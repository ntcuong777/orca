import type { WebContents } from 'electron'
import {
  replayableShortcut,
  type BrowserPageTabShortcut
} from '../../../shared/browser/guest-lifecycle/browser-page-command-target'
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
import { isPluginErrored } from '../activation/plugin-activation-policy'
import type { PluginService } from '../plugin-service'
import type { PluginCommandRegistration } from './plugin-command-registry'

export type PluginChordSource = {
  commands: () => readonly PluginCommandRegistration[]
  /** Read per match: the command list trails a disable, removal or crash until the next reconcile. */
  isRunnable: (pluginKey: string) => boolean
}

const NO_PLUGIN_CHORDS: PluginChordSource = { commands: () => [], isRunnable: () => false }

let chordSource = NO_PLUGIN_CHORDS

export function setPluginChordSource(source: PluginChordSource | null): void {
  chordSource = source ?? NO_PLUGIN_CHORDS
}

export function pluginServiceChordSource(
  readService: () => Pick<
    PluginService,
    'contentPacks' | 'findApprovedPlugin' | 'workerState' | 'activationError'
  > | null
): PluginChordSource {
  return {
    commands: () => readService()?.contentPacks.commands.list() ?? [],
    isRunnable: (pluginKey) => {
      const service = readService()
      // Why a refresh pause still claims: running a command waits for the refresh to settle.
      return (
        service !== null &&
        service.findApprovedPlugin(pluginKey, true) !== null &&
        !isPluginErrored(service, pluginKey)
      )
    }
  }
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
  // FORK(desk-keys) begin: leave input with a guest whose renderer has closed.
  // was: if (action.type === 'forceReload' || textInputOwnsComposition(input)) {
  if (
    (action === null && !target) ||
    action?.type === 'forceReload' ||
    textInputOwnsComposition(input)
  ) {
    // FORK(desk-keys) end
    return false
  }
  const command = chordSource
    .commands()
    .find(
      (candidate) =>
        (includeWorkspaceCommands || !isWorkspaceScopedPluginContext(candidate.context)) &&
        pluginCommandMatchesChord(candidate, input, process.platform, keybindings, matchOptions) &&
        chordSource.isRunnable(candidate.pluginKey)
    )
  if (!command) {
    return false
  }
  // A held key runs the command once; its repeats are swallowed.
  if (!isAutoRepeat) {
    const { pluginKey, id, context, handler } = command
    target?.send('ui:browserPageTabShortcut', {
      ...replayableShortcut(input),
      pluginCommand: { pluginKey, id, context, handler }
    } satisfies BrowserPageTabShortcut)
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
