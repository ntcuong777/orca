import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { pluginWorkspaceIdSchema } from './plugin-host-api-workspace-methods'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Fork method: read what the waiting chats of a workspace ask permission for. */

const chatPromptsParams = lazyZodSchema(() =>
  z.strictObject({
    workspaceId: pluginWorkspaceIdSchema,
    chatSessionId: z.string().min(1).max(8192).optional()
  })
)

const chatPromptsResult = lazyZodSchema(() =>
  z.object({
    prompts: z.array(
      z.object({
        chatSessionId: z.string(),
        agent: z.string().optional(),
        itemId: z.string(),
        revision: z.number(),
        agentId: z.string().optional(),
        shortened: z.boolean().optional(),
        // Loose: the journal's own shape, which gains keys without a new plugin API.
        body: z.looseObject({ kind: z.literal('approval'), title: z.string() })
      })
    ),
    // Waiting chats whose prompts could not be read: they still wait.
    unread: z.array(z.object({ chatSessionId: z.string() }))
  })
)

export const PLUGIN_CHAT_PROMPTS_API = {
  'chat.readPrompts': spec({
    summary:
      'The permission prompts waiting in the chats of the workspace (or in `chatSessionId` alone): what would run, the agent’s own words, and what Orca cut. `unread` names the waiting chats that could not be read. Answers none of them.',
    since: 7,
    proposed: true,
    scope: 'any-workspace',
    // Why: what a chat would run is content, so status alone does not give it. A right of its own, so
    // that reading the prompts does not take reading every terminal.
    capability: 'prompt:read',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: chatPromptsParams,
    result: chatPromptsResult
  })
}
