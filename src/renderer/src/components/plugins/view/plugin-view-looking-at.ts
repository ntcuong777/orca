import type {
  PluginViewReply,
  PluginViewRequest
} from '../../../../../shared/plugins/view/plugin-view-protocol'
import {
  PLUGIN_LOOKING_AT_SELECTION_MAX,
  type PluginWindowLookingAt
} from '../../../../../shared/plugins/workers/plugin-host-api-looking-at'
import {
  nativeChatSelectionText,
  shadowTreeSelection
} from '../../../../../shared/native-chat/input/quotes/native-chat-quote-selection'
import { sliceAtCodeUnitLimit } from '../../../../../shared/text/surrogate-safe-text-slice'
import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { editorTabModelUri } from '@/lib/editor/monaco/editor-code-view-tab'
import { forEachVisibleInternalPane } from '@/lib/pane-manager/pane-manager-registry'
import { activateAiVaultStructuredSession } from '@/lib/agent-session/open/activate-ai-vault-structured-session'
import { requestNativeChatMessageReveal } from '@/components/native-chat/composer/reply/native-chat-reply-context'
import { resolvePluginHostWorkspace } from './plugin-view-host-workspace'

/** A plugin worker's `chat.reveal` and `context.readLookingAt`, answered by this window. */

/** How often, and with what pause, to look for the message of a chat that is still loading. */
const REVEAL_TRIES = 40
const REVEAL_PAUSE_MS = 100

export async function revealChat(
  request: Extract<PluginViewRequest, { kind: 'reveal-chat' }>
): Promise<PluginViewReply> {
  const { requestId, worktreeId, chatSessionId, messageId } = request
  const workspace = resolvePluginHostWorkspace(worktreeId, request.wslHosts)
  if ('code' in workspace) {
    return {
      requestId,
      ok: false,
      code: workspace.code,
      message: workspace.message
    }
  }
  const opened = await activateAiVaultStructuredSession({
    structuredSession: { sessionId: chatSessionId, workspaceId: workspace.id },
    executionHostId: workspace.hostId
  })
  if (!opened) {
    return {
      requestId,
      ok: false,
      code: 'chat_unavailable',
      message: 'Orca cannot open that chat.'
    }
  }
  if (messageId) {
    await revealMessage(messageId)
  }
  return { requestId, ok: true }
}

/** Jumps to the message once a shown chat holds it; a message that is not loaded is left alone. */
async function revealMessage(messageId: string, tries = REVEAL_TRIES): Promise<void> {
  const root = [...document.querySelectorAll('[data-native-chat-root]')].find(
    (entry) =>
      isShown(entry) && requestNativeChatMessageReveal(entry, { messageId }, { probe: true })
  )
  if (root) {
    requestNativeChatMessageReveal(root, { messageId }, { probe: false })
  } else if (tries > 1) {
    await new Promise((resolve) => setTimeout(resolve, REVEAL_PAUSE_MS))
    await revealMessage(messageId, tries - 1)
  }
}

export function readLookingAt(
  request: Extract<PluginViewRequest, { kind: 'read-looking-at' }>
): PluginViewReply {
  const lookingAt = lookingAtNow(useAppStore.getState())
  return { requestId: request.requestId, ok: true, ...(lookingAt ? { lookingAt } : {}) }
}

function lookingAtNow(state: AppState): PluginWindowLookingAt | null {
  const workspaceId = state.activeWorktreeId
  if (state.activeView !== 'terminal' || !workspaceId) {
    return null
  }
  const base = { workspaceId, tabType: state.activeTabType }
  switch (state.activeTabType) {
    case 'editor': {
      const file = state.openFiles.find((entry) => entry.id === state.activeFileId)
      return file && isFileTab(file) ? { ...base, file: lookedAtFile(state, file) } : base
    }
    case 'terminal': {
      const terminal = state.activeTabId ? lookedAtTerminal(state.activeTabId) : null
      return terminal ? { ...base, terminal } : base
    }
    case 'agent-session': {
      const groupId = state.activeGroupIdByWorktree[workspaceId]
      const tabId = state.groupsByWorktree[workspaceId]?.find(
        (group) => group.id === groupId
      )?.activeTabId
      const tab = state.unifiedTabsByWorktree[workspaceId]?.find(
        (entry) => entry.id === tabId && entry.contentType === 'agent-session'
      )
      return tab
        ? {
            ...base,
            chat: {
              chatSessionId: tab.entityId,
              ...chosen(chatSelection(overlayOf('structured-agent-session', tab.id)))
            }
          }
        : base
    }
    case 'browser':
    case 'simulator':
      return base
  }
}

/** A tab of one file; a combined diff, a check run or a graph has no file to name. */
function isFileTab(file: OpenFile): boolean {
  return (
    (file.mode === 'edit' ||
      file.mode === 'diff' ||
      file.mode === 'markdown-preview' ||
      file.mode === 'conflict-review') &&
    !file.diffSource?.startsWith('combined')
  )
}

const chosen = (text: string): { selection?: string } =>
  text.trim() ? { selection: sliceAtCodeUnitLimit(text, PLUGIN_LOOKING_AT_SELECTION_MAX) } : {}

function lookedAtFile(state: AppState, file: OpenFile): NonNullable<PluginWindowLookingAt['file']> {
  const registry = editorModelRegistry.get()
  const uri = registry
    ? registry.Uri.parse(editorTabModelUri(state, file, registry.Uri)).toString()
    : null
  // A diff draws models of its own, so there, and only there, the editor the person types in counts.
  const editors = (registry?.editor.getEditors() ?? []).filter((editor) =>
    file.mode === 'diff' ? editor.hasTextFocus() : editor.getModel()?.uri.toString() === uri
  )
  const picked = editors
    .toSorted((a, b) => Number(b.hasTextFocus()) - Number(a.hasTextFocus()))
    .map((editor) => ({ model: editor.getModel(), range: editor.getSelection() }))
    .find((entry) => entry.model && entry.range && !entry.range.isEmpty())
  const text =
    picked?.model && picked.range
      ? picked.model.getValueInRange(picked.range)
      : // Rich markdown and its preview are not Monaco: the page's own selection is theirs.
        selectionWithin('.rich-markdown-editor, .markdown-preview')
  const line = picked?.range?.startLineNumber ?? state.editorCursorLine[file.id]
  return { path: file.filePath, ...(line ? { line } : {}), ...chosen(text) }
}

function lookedAtTerminal(tabId: string): PluginWindowLookingAt['terminal'] | null {
  const roots = [...document.querySelectorAll(`[data-terminal-tab-id="${CSS.escape(tabId)}"]`)]
  const panes: { leafId: string; selection: string; focused: boolean }[] = []
  forEachVisibleInternalPane((pane) => {
    if (roots.some((root) => root.contains(pane.container))) {
      panes.push({
        leafId: pane.leafId,
        selection: pane.terminal.getSelection(),
        focused: pane.container.contains(document.activeElement)
      })
    }
  })
  const pane =
    panes.find((entry) => entry.focused) ?? panes.find((entry) => entry.selection) ?? panes[0]
  if (!pane) {
    return null
  }
  // A terminal tab may show its chat view, whose selection is the page's.
  const chat = `[data-terminal-tab-id="${CSS.escape(tabId)}"], ${overlayOf('terminal', tabId)}`
  return { paneKey: `${tabId}:${pane.leafId}`, ...chosen(pane.selection || chatSelection(chat)) }
}

const overlayOf = (kind: 'structured-agent-session' | 'terminal', tabId: string): string =>
  `[data-${kind}-overlay-tab-id="${CSS.escape(tabId)}"]`

const isShown = (element: Element): boolean => element.checkVisibility?.() !== false

/** The page's selected text when it starts inside a shown element of `selector`. */
function selectionWithin(selector: string): string {
  const selection = window.getSelection()
  const anchor = selection?.anchorNode
  const element = anchor instanceof Element ? anchor : anchor?.parentElement
  const root = element?.closest(selector)
  return selection && root && isShown(root) ? selection.toString() : ''
}

/** The selection in the chat of one tab, as its own menu reads it: no reply chrome, code blocks count. */
function chatSelection(tabSelector: string): string {
  const selection = window.getSelection()
  if (!selection) {
    return ''
  }
  const shadow = shadowTreeSelection(selection)
  const anchor = shadow ? shadow.host : selection.anchorNode
  const element = anchor instanceof Element ? anchor : anchor?.parentElement
  const root = element?.closest<HTMLElement>('[data-native-chat-root]')
  if (!root?.closest(tabSelector) || !isShown(root) || (!shadow && selection.isCollapsed)) {
    return ''
  }
  return shadow ? selection.toString() : nativeChatSelectionText(selection, root)
}
