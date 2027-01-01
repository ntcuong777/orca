import type { PluginViewWslHost } from '../view/plugin-view-protocol'
import { z } from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'
import {
  pluginTerminalIdSchema,
  pluginWorkspaceIdSchema
} from './plugin-host-api-workspace-methods'
import { PLUGIN_CHAT_SEND_API } from './plugin-host-api-chat-send'
// FORK(prompt-whole-command) begin: the read of waiting prompts
import { PLUGIN_CHAT_PROMPTS_API } from './plugin-host-api-chat-prompts'
// FORK(prompt-whole-command) end
import { spec, WORKER_ONLY } from './plugin-host-method-spec'

/** Fork methods: show one chat and say what the person is looking at (both ask Orca's window), and
 *  `chat.send` from its own file. */

export const PLUGIN_LOOKING_AT_SELECTION_MAX = 8000
const ID_MAX = 8192

const selection = lazyZodSchema(() =>
  z.string().min(1).max(PLUGIN_LOOKING_AT_SELECTION_MAX).optional()
)
const lookingAtShape = () => ({
  workspaceId: z.string().min(1).max(ID_MAX),
  tabType: z.string().min(1).max(64),
  file: z
    .object({
      path: z.string().min(1).max(ID_MAX),
      line: z.number().int().positive().optional(),
      selection
    })
    .optional(),
  chat: z.object({ chatSessionId: z.string().min(1).max(ID_MAX), selection }).optional()
})

/** What the window answers: it knows a terminal pane, not the id plugins use for it. */
export const pluginWindowLookingAtSchema = lazyZodSchema(() =>
  z.object({
    ...lookingAtShape(),
    terminal: z.object({ paneKey: z.string().max(ID_MAX), selection }).optional()
  })
)
export type PluginWindowLookingAt = z.output<typeof pluginWindowLookingAtSchema>

const readLookingAtResult = lazyZodSchema(() =>
  z
    .object({
      ...lookingAtShape(),
      /** `terminalId` is absent when Orca cannot name the pane's terminal. */
      terminal: z.object({ terminalId: pluginTerminalIdSchema.optional(), selection }).optional()
    })
    .nullable()
)

const chatRevealParams = lazyZodSchema(() =>
  z.strictObject({
    workspaceId: pluginWorkspaceIdSchema,
    chatSessionId: z.string().min(1).max(ID_MAX),
    messageId: z.string().min(1).max(ID_MAX).optional()
  })
)
const chatRevealResult = lazyZodSchema(() => z.object({ opened: z.literal(true) }))

/** What Orca's window is asked, on the channel `editor.open` uses. */
export type PluginChatViewRequestBody =
  | {
      kind: 'reveal-chat'
      worktreeId: string
      chatSessionId: string
      messageId?: string
      wslHosts: readonly PluginViewWslHost[] | null
    }
  | { kind: 'read-looking-at' }

export const PLUGIN_LOOKING_AT_API = {
  ...PLUGIN_CHAT_SEND_API,
  // FORK(prompt-whole-command) begin: the read of waiting prompts
  ...PLUGIN_CHAT_PROMPTS_API,
  // FORK(prompt-whole-command) end
  'chat.reveal': spec({
    summary:
      "Shows an agent chat in Orca's window, at the message `messageId` when the chat has it loaded; desktop app only.",
    since: 7,
    proposed: true,
    scope: 'any-workspace',
    capability: 'workspace:write',
    mutation: true,
    surfaces: WORKER_ONLY,
    params: chatRevealParams,
    result: chatRevealResult
  }),
  'context.readLookingAt': spec({
    summary: `Reads once what the person is looking at in Orca's window, or null: the workspace, the kind of tab, and then the open file's path, cursor line and selected text, or the terminal's or chat's selected text (at most ${PLUGIN_LOOKING_AT_SELECTION_MAX} characters each); desktop app only.`,
    since: 7,
    proposed: true,
    scope: 'desktop',
    // Why: a plugin that may type and run commands can already see as much.
    capability: 'terminal:send',
    mutation: false,
    surfaces: WORKER_ONLY,
    params: lazyZodSchema(() => z.strictObject({}).optional()),
    result: readLookingAtResult
  })
}
