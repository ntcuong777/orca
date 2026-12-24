import { afterEach, expect, it } from 'vitest'
import { executePluginHostCall } from './plugin-host-methods'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { setPluginHostRendererRequest } from '../../view/plugin-host-renderer-actions'

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these two methods read only the terminal list.
const services = {
  listWorktreeTerminals: async () => [{ id: 'term_1', paneKey: 'tab-1:leaf-1' }]
} as unknown as PluginHostServices

const call = (
  method: string,
  params: unknown,
  { dev = true, granted = ['terminal:send', 'workspace:write'] as const } = {}
) =>
  executePluginHostCall({
    pluginId: 'local.desk-cards',
    method,
    params,
    surface: 'worker',
    grantedCapabilities: granted,
    allowProposed: dev,
    services,
    audit: { record: async () => {} }
  })

afterEach(() => setPluginHostRendererRequest(null))

const answering = (lookingAt?: unknown) =>
  setPluginHostRendererRequest(async () => ({
    requestId: 'r',
    ok: true as const,
    ...(lookingAt ? { lookingAt: lookingAt as never } : {})
  }))

it('reads what is looked at only for a development plugin that may type in terminals', async () => {
  answering()
  await expect(call('context.readLookingAt', {}, { dev: false })).resolves.toMatchObject({
    ok: false,
    code: 'not_permitted'
  })
  await expect(
    call('context.readLookingAt', {}, { granted: ['workspace:write'] as never })
  ).resolves.toMatchObject({
    ok: false,
    code: 'capability_denied'
  })
  await expect(call('context.readLookingAt', {})).resolves.toEqual({ ok: true, value: null })
})

it('names the looked-at terminal by the id plugins use', async () => {
  answering({
    workspaceId: 'w',
    tabType: 'terminal',
    terminal: { paneKey: 'tab-1:leaf-1', selection: 'exit 1' }
  })
  await expect(call('context.readLookingAt', {})).resolves.toEqual({
    ok: true,
    value: {
      workspaceId: 'w',
      tabType: 'terminal',
      terminal: { terminalId: 'term_1', selection: 'exit 1' }
    }
  })
})
