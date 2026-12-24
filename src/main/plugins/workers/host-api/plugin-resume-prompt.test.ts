import { expect, it } from 'vitest'
import type { PluginHostMethodContext } from './plugin-host-method-bind'
import { submitResumePrompt } from './plugin-resume-prompt'

/** What a terminal holds after the prompt was offered to it. */
async function typedInto(satisfied: boolean): Promise<string> {
  let typed = ''
  const ctx = {
    pluginId: 'p',
    scope: { assertActive: () => {} },
    services: {
      runtimeRpc: async (method: string, params: { text?: string }) => {
        typed += method === 'terminal.send' ? (params.text ?? '') : ''
        return { wait: { satisfied } }
      }
    }
  } as unknown as PluginHostMethodContext
  await submitResumePrompt(ctx, 'term', 'Go on.')
  return typed
}

it('types the prompt only into an agent that became ready, never into a plain shell', async () => {
  expect(await typedInto(true)).toBe('Go on.')
  expect(await typedInto(false)).toBe('')
})
