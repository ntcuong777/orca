// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import type { PluginHostListEntry } from '../../../../../shared/plugins/plugin-list-entry'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
// FORK(plugin-transient-panel) begin
import { TransientPluginPanelHost } from '../../plugins/transient-panel/TransientPluginPanelSlot'
import { handleTransientPluginPanelRequest } from '../../plugins/transient-panel/plugin-transient-panel-view-request'
// FORK(plugin-transient-panel) end
import { RetainedPluginPanels } from './RetainedPluginPanels'

const KEPT = 'plugin:samples.kept/panel'

function plugin(name: string, retainWhenHidden: boolean): PluginHostListEntry {
  const pluginKey = `samples.${name}`
  return {
    pluginKey,
    consentFingerprint: 'test',
    name,
    version: '1.0.0',
    publisher: 'samples',
    status: 'idle',
    needsReconsent: false,
    isDev: false,
    official: false,
    bundled: false,
    capabilities: [],
    panels: [
      {
        id: 'panel',
        title: name,
        tabKey: `plugin:${pluginKey}/panel`,
        ...(retainWhenHidden ? { retainWhenHidden: true as const } : {})
      }
    ],
    commands: [],
    hasWorker: false,
    restarts: 0
  }
}

let readPanelEntry: ReturnType<typeof vi.fn>

beforeAll(async () => {
  // happy-dom's `<webview>` has no IPC; a no-op send makes it a guest element to the host.
  Object.defineProperty(HTMLElement.prototype, 'send', { value: () => {}, configurable: true })
  // Load the lazy panel module once, so each test's settle only waits on React, not the import.
  await import('./PluginPanel')
}, 60_000)

afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'send')
})

beforeEach(() => {
  readPanelEntry = vi.fn(async ({ pluginKey }: { pluginKey: string }) => ({
    html: '<p>panel</p>',
    sessionToken: `session:${pluginKey}`,
    guest: { partition: `persist:plugin-${pluginKey}`, url: `orca-plugin://${pluginKey}/` }
  }))
  const plugins = [plugin('kept', true)]
  vi.stubGlobal('api', {
    plugins: {
      readPanelEntry,
      list: async () => plugins,
      onChanged: () => () => {}
    }
  })
  usePluginPanelsStore.getState().setPlugins(plugins)
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** Lets the lazy panel module and the entry read settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
  }
}

const webviewOf = (container: HTMLElement, tabKey: string): Element | null =>
  container.querySelector(
    `webview[src="orca-plugin://${tabKey.slice('plugin:'.length, -'/panel'.length)}/"]`
  )

function frameOf(container: HTMLElement, tabKey: string): HTMLElement {
  const frame = webviewOf(container, tabKey)
  if (!(frame instanceof HTMLElement)) {
    throw new Error(`no frame for ${tabKey}`)
  }
  return frame
}

// FORK(plugin-transient-panel) begin
it('uses a single guest when its panel is requested in the sidebar and over the app', async () => {
  const tree = (shown: string | null) => (
    <>
      <TransientPluginPanelHost />
      <RetainedPluginPanels shownTabKey={shown} />
    </>
  )
  const view = render(tree(null))
  const handle = '00000000-0000-4000-8000-000000000001'
  function request(kind: 'show-transient-panel' | 'dismiss-transient-panel') {
    act(() => {
      expect(
        handleTransientPluginPanelRequest({
          ...(kind === 'show-transient-panel' ? { kind, input: { text: 'selection' } } : { kind }),
          handle,
          requestId: 'test',
          pluginKey: 'samples.kept',
          panelId: 'panel'
        }).ok
      ).toBe(true)
    })
  }

  request('show-transient-panel')
  await settle()
  const transientGuest = frameOf(view.container, KEPT)
  view.rerender(tree(KEPT))
  await settle()
  expect(frameOf(view.container, KEPT)).toBe(transientGuest)
  expect(readPanelEntry).toHaveBeenCalledTimes(1)

  request('dismiss-transient-panel')
  await settle()
  const sidebarGuest = frameOf(view.container, KEPT)
  expect(transientGuest.isConnected).toBe(false)

  const send = vi.fn()
  Object.defineProperty(sidebarGuest, 'send', { value: send })
  sidebarGuest.tabIndex = 0
  act(() => sidebarGuest.dispatchEvent(new Event('dom-ready')))
  request('show-transient-panel')
  expect(frameOf(view.container, KEPT)).toBe(sidebarGuest)
  expect(document.activeElement).toBe(sidebarGuest)
  expect(send).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      event: 'plugin.push',
      payload: { kind: 'transient', payload: { handle, open: true, input: { text: 'selection' } } }
    })
  )
  expect(readPanelEntry).toHaveBeenCalledTimes(2)
  request('dismiss-transient-panel')
  expect(frameOf(view.container, KEPT)).toBe(sidebarGuest)
  expect(send).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({
      event: 'plugin.push',
      payload: { kind: 'transient', payload: { handle, open: false } }
    })
  )
})
// FORK(plugin-transient-panel) end
