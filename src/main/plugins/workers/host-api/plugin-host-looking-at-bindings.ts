import { PLUGIN_HOST_API } from '../../../../shared/plugins/workers/plugin-host-api'
import { askPluginHostRenderer } from '../../view/plugin-host-renderer-actions'
import { bind, type BoundPluginHostMethod } from './plugin-host-method-bind'
import { PLUGIN_CHAT_SEND_HANDLERS } from './plugin-host-chat-send-binding'
// FORK(prompt-whole-command) begin: the read of waiting prompts
import { PLUGIN_CHAT_PROMPTS_HANDLERS } from './plugin-host-chat-prompts-binding'
// FORK(prompt-whole-command) end

const api = PLUGIN_HOST_API

export const PLUGIN_LOOKING_AT_HANDLERS = {
  ...PLUGIN_CHAT_SEND_HANDLERS,
  // FORK(prompt-whole-command) begin: the read of waiting prompts
  ...PLUGIN_CHAT_PROMPTS_HANDLERS,
  // FORK(prompt-whole-command) end
  'chat.reveal': bind(
    api['chat.reveal'],
    async ({ workspaceId, chatSessionId, messageId }, { pluginId, scope, services }) => {
      const wslHosts = (await services.wslHosts?.list().catch(() => null)) ?? null
      scope.assertActive()
      await askPluginHostRenderer(
        {
          kind: 'reveal-chat',
          worktreeId: workspaceId,
          chatSessionId,
          wslHosts,
          ...(messageId ? { messageId } : {})
        },
        pluginId,
        scope
      )
      return { opened: true as const }
    }
  ),
  'context.readLookingAt': bind(api['context.readLookingAt'], async (_params, ctx) => {
    ctx.scope.assertActive()
    const reply = await askPluginHostRenderer({ kind: 'read-looking-at' }, ctx.pluginId, ctx.scope)
    if (!reply.lookingAt) {
      return null
    }
    const { terminal, ...rest } = reply.lookingAt
    if (!terminal) {
      return rest
    }
    // Without the list only the terminal's id is missing; the selection still reaches the plugin.
    const listed = await ctx.services
      .listWorktreeTerminals(rest.workspaceId)
      .catch((error: unknown) => {
        ctx.scope.log?.(`context.readLookingAt: no terminal id: ${String(error)}`)
        return []
      })
    const terminalId = listed.find((entry) => entry.paneKey === terminal.paneKey)?.id
    ctx.scope.assertActive()
    return {
      ...rest,
      terminal: {
        ...(terminalId ? { terminalId } : {}),
        ...(terminal.selection ? { selection: terminal.selection } : {})
      }
    }
  })
} satisfies Record<string, BoundPluginHostMethod>
