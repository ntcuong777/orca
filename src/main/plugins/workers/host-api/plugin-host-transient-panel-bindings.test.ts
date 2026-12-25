import { expect, it } from 'vitest'
import { setPluginHostRendererRequest } from '../../view/plugin-host-renderer-actions'
import type { PluginViewRequestBody } from '../../../../shared/plugins/view/plugin-view-protocol'
import type { PluginHostServices } from './plugin-host-method-bindings'
import { executePluginHostCallRequest } from './plugin-host-call-adapter'

it('takes panel ownership only from the admitted worker identity', async () => {
  const requests: PluginViewRequestBody[] = []
  setPluginHostRendererRequest(async (request) => {
    requests.push(request)
    return { requestId: 'test', ok: true }
  })
  const call = (request: unknown, surface: 'worker' | 'panel' = 'worker') =>
    executePluginHostCallRequest({
      pluginKey: 'samples.guide',
      request,
      surface,
      resolvePolicy: () => ({
        grantedCapabilities: [],
        // oxlint-disable-next-line typescript/consistent-type-assertions -- The renderer binding does not use services.
        services: {} as PluginHostServices,
        audit: { record: async () => {} }
      })
    })

  try {
    const params = { panelId: 'guide' }
    await expect(call({ method: 'panel.showTransient', params })).resolves.toEqual({
      ok: true,
      value: { ok: true }
    })
    await expect(
      call({ method: 'panel.dismissTransient', params: { ...params, pluginKey: 'other.guide' } })
    ).resolves.toMatchObject({ ok: false, code: 'invalid_params' })
    await expect(call({ method: 'panel.showTransient', params }, 'panel')).resolves.toMatchObject({
      ok: false
    })
    expect(requests).toEqual([
      { kind: 'show-transient-panel', panelId: 'guide', pluginKey: 'samples.guide' }
    ])
  } finally {
    setPluginHostRendererRequest(null)
  }
})
