import { z } from 'zod'
import { lazyZodSchema } from '../../../../shared/schema/lazy-zod-schema'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import { pluginHostEffect, pluginHostRpc } from './plugin-host-runtime-call'

/** The same budget a launched agent has to reach its composer. */
const READY_TIMEOUT_MS = 60_000

const waitAnswer = lazyZodSchema(() =>
  z.object({ wait: z.object({ satisfied: z.boolean() }).optional() })
)

/** Sends `text` to a just-resumed agent once it is idle, so it goes on. Runs after the call has
 *  answered; a prompt that cannot be sent is only logged, since the terminal is already open. */
export async function submitResumePrompt(
  ctx: PluginHostMethodContext,
  terminal: string,
  text: string
): Promise<void> {
  try {
    const answer = waitAnswer.parse(
      await pluginHostRpc(ctx.services)('terminal.wait', {
        terminal,
        for: 'tui-idle',
        timeoutMs: READY_TIMEOUT_MS
      })
    )
    if (answer.wait?.satisfied !== true) {
      ctx.scope.log?.(`agent.resume: ${terminal} did not become ready; its prompt was not sent`)
      return
    }
    await pluginHostEffect(ctx, 'terminal.send', {
      terminal,
      text,
      enter: true,
      agentPrompt: true
    })
  } catch (error) {
    ctx.scope.log?.(`agent.resume: the prompt did not reach ${terminal}: ${String(error)}`)
  }
}
