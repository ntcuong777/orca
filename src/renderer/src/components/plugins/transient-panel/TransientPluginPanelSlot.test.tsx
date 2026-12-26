// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it } from 'vitest'
import { showTransientPluginPanel, useTransientPluginPanel } from './transient-plugin-panel'
import { TransientPluginPanelSlot } from './TransientPluginPanelSlot'

const TAB_KEY = 'plugin:samples.one/panel'
const FIRST = { handle: '00000000-0000-4000-8000-000000000001' }

it('forgets a popup that the browser closed without a cancel event', async () => {
  const place = document.createElement('div')
  document.body.replaceChildren(place)
  const root = createRoot(place)
  try {
    await act(() =>
      root.render(
        <TransientPluginPanelSlot tabKey={TAB_KEY} sidebarVisible>
          draft
        </TransientPluginPanelSlot>
      )
    )
    await act(() => {
      expect(showTransientPluginPanel(TAB_KEY, 'One', FIRST)).toBe(FIRST.handle)
    })
    const dialog = place.querySelector('dialog')

    // The late close event of an earlier popup leaves the one that is open.
    await act(() => dialog?.dispatchEvent(new Event('close')))
    expect(useTransientPluginPanel.getState().panel?.open).toBe(true)

    dialog?.removeAttribute('open')
    await act(() => dialog?.dispatchEvent(new Event('close')))
    expect(useTransientPluginPanel.getState().panel).toBeNull()
    expect(document.body.hasAttribute('data-transient-plugin-panel-open')).toBe(false)
  } finally {
    await act(() => root.unmount())
  }
})
