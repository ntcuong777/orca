import {
  PLUGIN_VIEW_NO_WORKSPACE_CODE,
  type PluginViewReply,
  type PluginViewRequestBody
} from '../../../shared/plugins/view/plugin-view-protocol'
import type { PluginCommandAliasActionId } from '../../../shared/plugins/contributions/plugin-command-actions'
import { errorMessage } from '../../../shared/errors/error-message'
import { PluginHostCallError } from '../workers/host-api/plugin-host-call-scope'

/** What a worker's `editor.open` and `commands.run` ask of Orca's window. */
export type PluginHostRendererActions = {
  openFile(worktreeId: string, relativePath: string): Promise<void>
  runAction(action: PluginCommandAliasActionId): Promise<void>
  openFolderWorkspace(folderWorkspaceId: string): Promise<void>
}

/** Sends one request to the main window's renderer; null when there is no window to ask. */
export type PluginHostRendererRequest = (
  body: PluginViewRequestBody
) => Promise<PluginViewReply> | null

// Set by the desktop app's view binding (Electron stays out of this module); null in headless serve.
let request: PluginHostRendererRequest | null = null

export function setPluginHostRendererRequest(next: PluginHostRendererRequest | null): void {
  request = next
}

// FORK(desk-hooks) begin: other fork host methods send their own requests and read the reply
// was: async function ask(body: PluginViewRequestBody): Promise<void> {
export async function askPluginHostRenderer(
  body: PluginViewRequestBody
): Promise<Extract<PluginViewReply, { ok: true }>> {
  // FORK(desk-hooks) end
  const pending = request?.(body) ?? null
  if (!pending) {
    throw new PluginHostCallError('unavailable', 'Orca has no window open to do this in')
  }
  const reply = await pending.catch((error: unknown) => {
    throw new PluginHostCallError('unavailable', errorMessage(error))
  })
  if (!reply.ok) {
    const unavailable =
      reply.code === PLUGIN_VIEW_NO_WORKSPACE_CODE || reply.code === 'action_unavailable'
    throw new PluginHostCallError(unavailable ? 'unavailable' : 'action_failed', reply.message)
  }
  // FORK(desk-hooks) begin: the reply carries what was read
  return reply
  // FORK(desk-hooks) end
}

export function getPluginHostRendererActions(): PluginHostRendererActions | null {
  return request
    ? {
        // FORK(desk-hooks) begin: `ask` is exported under its own name
        // was: ask({ kind: ... }) in the three entries
        openFile: (worktreeId, relativePath) =>
          askPluginHostRenderer({ kind: 'open-file', worktreeId, relativePath }).then(() => {}),
        runAction: (action) => askPluginHostRenderer({ kind: 'run-action', action }).then(() => {}),
        openFolderWorkspace: (folderWorkspaceId) =>
          askPluginHostRenderer({ kind: 'open-folder-workspace', folderWorkspaceId }).then(() => {})
        // FORK(desk-hooks) end
      }
    : null
}
