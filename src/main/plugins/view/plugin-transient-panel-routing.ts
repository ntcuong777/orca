import type { PluginViewReply } from '../../../shared/plugins/view/plugin-view-protocol'
import type {
  PluginTransientPanelRequest,
  PluginTransientPanelTarget
} from '../../../shared/plugins/workers/plugin-host-api-transient-panel'

type WindowRoute = {
  windowId: number
  request: (request: PluginTransientPanelRequest) => Promise<PluginViewReply>
  onGone: (forget: () => void) => void
}

type TransientPanelRoute = PluginTransientPanelTarget & WindowRoute

export function createTransientPanelRouter(focused: () => WindowRoute | null) {
  const routes = new Map<number, TransientPanelRoute>()
  const watchedWindows = new Set<number>()

  return async (request: PluginTransientPanelRequest): Promise<PluginViewReply> => {
    if (request.kind === 'dismiss-transient-panel') {
      const route = [...routes.values()].find(
        ({ handle, pluginKey, panelId }) =>
          handle === request.handle &&
          pluginKey === request.pluginKey &&
          panelId === request.panelId
      )
      if (!route) {
        throw new Error('Orca cannot reach the transient panel owner.')
      }
      const reply = await route.request(request)
      if (routes.get(route.windowId) === route) {
        routes.delete(route.windowId)
      }
      return reply
    }

    const window = focused()
    if (!window) {
      throw new Error('Orca cannot reach the active desktop window.')
    }
    const reply = await window.request(request)
    if (reply.ok && reply.transientPanelHandle) {
      if (!watchedWindows.has(window.windowId)) {
        watchedWindows.add(window.windowId)
        window.onGone(() => {
          watchedWindows.delete(window.windowId)
          routes.delete(window.windowId)
        })
      }
      routes.set(window.windowId, {
        ...window,
        pluginKey: request.pluginKey,
        panelId: request.panelId,
        handle: reply.transientPanelHandle
      })
    }
    return reply
  }
}
