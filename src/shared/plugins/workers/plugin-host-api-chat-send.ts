import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import { pluginWorkspaceIdSchema } from './plugin-host-api-workspace-methods'
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Fork method: tell a chat of Orca's chat view to go on, without a second agent process. */

export const PLUGIN_CHAT_SEND_TEXT_MAX = 4096

const chatSendParams = lazyZodSchema(() =>
  z.strictObject({
    workspaceId: pluginWorkspaceIdSchema,
    chatSessionId: z.string().min(1).max(8192),
    text: z
      .string()
      .min(1)
      .max(PLUGIN_CHAT_SEND_TEXT_MAX)
      // Why: the chat drops a blank text and would be left with an empty message.
      .refine((text) => text.trim().length > 0, 'text is blank')
  })
)

export const PLUGIN_CHAT_SEND_API = {
  'chat.send': spec({
    summary: `Sends \`text\` (at most ${PLUGIN_CHAT_SEND_TEXT_MAX} characters) as the person's next message to an idle chat of the workspace; refused while the chat works or waits for an answer. Never starts a second agent on the conversation.`,
    since: 7,
    proposed: true,
    scope: 'any-workspace',
    // Why: a plugin that may type and run commands can already say as much to an agent.
    capability: 'terminal:send',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: chatSendParams,
    result: lazyZodSchema(() => z.object({ sent: z.literal(true) }))
  })
}
