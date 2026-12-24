import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import { chatPaneKey } from '../../../../shared/agent-session/view/chat-pane-address'
import {
  structuredAgentSessionMessageSendMutation,
  structuredAgentSessionSendBody
} from '../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import type { AgentStatusState } from '../../../../shared/agent-status/contracts/agent-status-types'
import {
  getConnectionExecutionHostId,
  LOCAL_EXECUTION_HOST_ID
} from '../../../../shared/execution-host/execution-host'
import { PLUGIN_CHAT_SEND_API } from '../../../../shared/plugins/workers/plugin-host-api-chat-send'
import { mintAgentSessionOperationId } from '../../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import { PluginHostCallError, PluginRuntimeCallError } from './plugin-host-call-scope'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import {
  pluginHostEffect,
  pluginHostRpc,
  pluginWorkspaceSelector
} from './plugin-host-runtime-call'
import type { PluginAgentStatusRow } from './plugin-workspace-projection'

const worktreeShowAnswer = lazyZodSchema(() =>
  z.object({ worktree: z.object({ id: z.string(), hostId: z.string().optional() }) })
)
const historyAnswer = lazyZodSchema(() =>
  z.object({ page: z.object({ fence: z.number().int().positive().optional() }) })
)
const sendAnswer = lazyZodSchema(() =>
  z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true) }),
    z.object({
      ok: z.literal(false),
      refusal: z.object({ code: z.string(), message: z.string() })
    })
  ])
)

/** A chat's status row carries more than the fields `PluginAgentStatusRow` names. */
type ChatStatusRow = PluginAgentStatusRow & {
  structuredHost?: string
  mainAgent?: { state: AgentStatusState }
}

/** Why the chat must not be sent to now, by its status row; null when it may. A chat closed for
 *  good has no row. */
function chatSendRefusal(
  rows: readonly ChatStatusRow[],
  chat: { chatSessionId: string; worktreeId: string; hostId: string }
): string | null {
  const row = rows.find(
    (candidate) =>
      candidate.structuredHost !== undefined &&
      candidate.paneKey === chatPaneKey(chat.chatSessionId) &&
      candidate.worktreeId === chat.worktreeId &&
      getConnectionExecutionHostId(candidate.connectionId) === chat.hostId
  )
  if (!row) {
    return 'Orca has no such chat.'
  }
  const asked = [row.state, row.mainAgent?.state].some(
    (state) => state === 'blocked' || state === 'waiting'
  )
  if (asked) {
    return 'That chat waits for an answer.'
  }
  return row.state === 'working' ? 'That chat is working.' : null
}

export const PLUGIN_CHAT_SEND_HANDLERS = {
  'chat.send': bind(
    PLUGIN_CHAT_SEND_API['chat.send'],
    async ({ workspaceId, chatSessionId, text }, ctx) => {
      const shown = worktreeShowAnswer.parse(
        await pluginHostRpc(ctx.services)('worktree.show', {
          worktree: pluginWorkspaceSelector(workspaceId)
        })
      ).worktree
      const refusal = chatSendRefusal(ctx.services.listAgentStatuses(), {
        chatSessionId,
        worktreeId: shown.id,
        hostId: shown.hostId ?? LOCAL_EXECUTION_HOST_ID
      })
      if (refusal) {
        throw new PluginHostCallError('action_failed', refusal)
      }
      const { page } = historyAnswer.parse(
        await pluginHostRpc(ctx.services)('agentSession.history', {
          sessionId: chatSessionId,
          direction: 'tail',
          limit: 1
        })
      )
      const answer = sendAnswer.parse(
        await pluginHostEffect(
          ctx,
          'agentSession.send',
          structuredAgentSessionMessageSendMutation({
            sessionId: chatSessionId,
            clientOperationId: mintAgentSessionOperationId(Date.now()),
            expectedRuntimeFence: page.fence ?? null,
            // Why: a turn that starts after the check above holds the text; it is never steered in.
            delivery: 'queue-if-active',
            body: structuredAgentSessionSendBody(text, [])
          })
        )
      )
      if (!answer.ok) {
        throw new PluginRuntimeCallError(
          'action_failed',
          `Orca did not send the message: ${answer.refusal.code}`,
          undefined,
          answer.refusal.message
        )
      }
      return { sent: true as const }
    }
  )
} satisfies Record<string, BoundPluginHostMethod>
