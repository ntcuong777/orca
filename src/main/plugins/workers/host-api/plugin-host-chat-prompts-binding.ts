import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import type { AgentJournalRenderItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import { chatPaneKeySessionId } from '../../../../shared/agent-session/view/chat-pane-address'
import {
  getConnectionExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import { PLUGIN_CHAT_PROMPTS_API } from '../../../../shared/plugins/workers/plugin-host-api-chat-prompts'
import { PluginHostCallError } from './plugin-host-call-scope'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import {
  pluginHostRpc,
  pluginWorkspaceSelector,
  type PluginRuntimeRpc
} from './plugin-host-runtime-call'
import type { PluginAgentStatusRow } from './plugin-workspace-projection'
import type { AgentStatusState } from '../../../../shared/agent-status/contracts/agent-status-types'

// A request set that keeps changing while it is read is given up, not waited out.
const MAX_PIECES = 256
// No read ever matches it, so the first answer carries the current version.
const UNREAD_VERSION = '00000000-0000-4000-8000-000000000000'

const worktreeShowAnswer = lazyZodSchema(() =>
  z.object({ worktree: z.object({ id: z.string(), hostId: z.string().optional() }) })
)
const pieceAnswer = lazyZodSchema(() =>
  z.object({
    marker: z.object({ version: z.string() }),
    json: z.string(),
    nextCursor: z.number().int().nonnegative().nullable(),
    restart: z.literal(true).optional()
  })
)

/** A chat's status row carries more than the fields `PluginAgentStatusRow` names. */
type ChatStatusRow = PluginAgentStatusRow & {
  structuredHost?: string
  mainAgent?: { state: AgentStatusState }
}

type Read = { version: string; cursor: number; json: string; pieces: number }

/** The waiting requests of one chat, read piece by piece as a paired client reads them. */
async function currentRequests(
  rpc: PluginRuntimeRpc,
  sessionId: string,
  read: Read = { version: UNREAD_VERSION, cursor: 0, json: '', pieces: 0 }
): Promise<AgentJournalRenderItem[]> {
  if (read.pieces >= MAX_PIECES) {
    throw new PluginHostCallError('action_failed', 'The prompts kept changing; read them again.')
  }
  const piece = pieceAnswer.parse(
    await rpc('agentSession.currentRequests', {
      sessionId,
      version: read.version,
      cursor: read.cursor
    })
  )
  const pieces = read.pieces + 1
  if (piece.restart) {
    return currentRequests(rpc, sessionId, {
      version: piece.marker.version,
      cursor: 0,
      json: '',
      pieces
    })
  }
  const json = read.json + piece.json
  return piece.nextCursor === null
    ? JSON.parse(json)
    : currentRequests(rpc, sessionId, { ...read, cursor: piece.nextCursor, json, pieces })
}

/** One chat's waiting approvals. A chat that cannot be read is named, so the rest still arrive. */
async function chatPrompts(
  rpc: PluginRuntimeRpc,
  { session, agent }: { session: string; agent: string | undefined }
) {
  try {
    const prompts = (await currentRequests(rpc, session)).flatMap((item) =>
      item.body.kind === 'approval'
        ? [
            {
              chatSessionId: session,
              ...(agent ? { agent } : {}),
              itemId: item.itemId,
              revision: item.revision,
              ...(item.agentId ? { agentId: item.agentId } : {}),
              ...('shortened' in item && item.shortened === true ? { shortened: true } : {}),
              body: item.body
            }
          ]
        : []
    )
    return { prompts, unread: [] }
  } catch {
    return { prompts: [], unread: [{ chatSessionId: session }] }
  }
}

export const PLUGIN_CHAT_PROMPTS_HANDLERS = {
  'chat.readPrompts': bind(
    PLUGIN_CHAT_PROMPTS_API['chat.readPrompts'],
    async ({ workspaceId, chatSessionId }, ctx) => {
      const rpc = pluginHostRpc(ctx.services)
      const shown = worktreeShowAnswer.parse(
        await rpc('worktree.show', { worktree: pluginWorkspaceSelector(workspaceId) })
      ).worktree
      // The same chats `agents.list` and `chat.send` know: this workspace's, on its host.
      const waiting = (ctx.services.listAgentStatuses() as readonly ChatStatusRow[]).flatMap(
        (row) => {
          const session = chatPaneKeySessionId(row.paneKey)
          const asked = [row.state, row.mainAgent?.state].some(
            (state) => state === 'blocked' || state === 'waiting'
          )
          return session !== null &&
            asked &&
            row.structuredHost !== undefined &&
            row.worktreeId === shown.id &&
            getConnectionExecutionHostId(row.connectionId) ===
              (shown.hostId ?? LOCAL_EXECUTION_HOST_ID) &&
            (chatSessionId === undefined || session === chatSessionId)
            ? [{ session, agent: row.agentType }]
            : []
        }
      )
      const read = await Promise.all(waiting.map((chat) => chatPrompts(rpc, chat)))
      return {
        prompts: read.flatMap((chat) => chat.prompts),
        unread: read.flatMap((chat) => chat.unread)
      }
    }
  )
} satisfies Record<string, BoundPluginHostMethod>
