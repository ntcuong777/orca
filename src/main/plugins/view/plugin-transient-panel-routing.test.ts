import { expect, it } from 'vitest'
import type { PluginTransientPanelRequest } from '../../../shared/plugins/workers/plugin-host-api-transient-panel'
import type { PluginViewReply } from '../../../shared/plugins/view/plugin-view-protocol'
import { createTransientPanelRouter } from './plugin-transient-panel-routing'

it('dismisses only the admitted handle in its opening window', async () => {
  const received: { windowId: number; kind: string }[] = []
  function windowRoute(windowId: number) {
    return {
      windowId,
      request: async (request: PluginTransientPanelRequest): Promise<PluginViewReply> => {
        received.push({ windowId, kind: request.kind })
        return {
          requestId: 'test',
          ok: true,
          ...(request.kind === 'show-transient-panel'
            ? { transientPanelHandle: request.handle }
            : {})
        }
      },
      onGone: () => {}
    }
  }

  let focused = windowRoute(1)
  const route = createTransientPanelRouter(() => focused)
  const target = {
    pluginKey: 'samples.guide',
    panelId: 'guide',
    handle: '00000000-0000-4000-8000-000000000001'
  }
  const dismiss = { ...target, kind: 'dismiss-transient-panel' } as const
  await route({ ...target, kind: 'show-transient-panel' })
  focused = windowRoute(2)
  await expect(route({ ...dismiss, pluginKey: 'other.guide' })).rejects.toThrow('owner')
  await expect(route({ ...dismiss, panelId: 'other' })).rejects.toThrow('owner')
  await expect(route(dismiss)).resolves.toMatchObject({ ok: true })
  await expect(route(dismiss)).rejects.toThrow('owner')
  expect(received).toEqual([
    { windowId: 1, kind: 'show-transient-panel' },
    { windowId: 1, kind: 'dismiss-transient-panel' }
  ])
})
