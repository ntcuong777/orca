// @vitest-environment happy-dom
import { expect, it } from 'vitest'
import {
  dismissTransientPluginPanel,
  registerTransientPanelSlot,
  showTransientPluginPanel
} from './transient-plugin-panel'

it('keeps one dialog and its draft until the owning panel dismisses it', () => {
  const trigger = document.createElement('button')
  const dialog = document.createElement('dialog')
  const draft = document.createElement('input')
  draft.value = 'My draft'
  dialog.append(draft)
  document.body.replaceChildren(trigger, dialog)
  trigger.focus()
  const tabKey = 'plugin:samples.one/panel'
  const otherKey = 'plugin:samples.two/panel'
  const presentation = { handle: '00000000-0000-4000-8000-000000000001' }
  const next = { handle: '00000000-0000-4000-8000-000000000002' }
  const unregister = registerTransientPanelSlot(tabKey, dialog)
  try {
    expect(showTransientPluginPanel(tabKey, 'One', presentation)).toBe(presentation.handle)
    expect(showTransientPluginPanel(tabKey, 'One', next)).toBe(presentation.handle)
    expect(showTransientPluginPanel(otherKey, 'Two', next)).toBeNull()
    expect(dismissTransientPluginPanel(tabKey, next.handle)).toBe(false)
    expect(dismissTransientPluginPanel(otherKey)).toBe(false)
    expect(dialog.open).toBe(true)
    expect(dialog.firstChild).toBe(draft)
    expect(draft.value).toBe('My draft')
    expect(dismissTransientPluginPanel(tabKey)).toBe(true)
    expect(dialog.open).toBe(false)
    expect(dismissTransientPluginPanel(tabKey, presentation.handle)).toBe(true)
    expect(document.activeElement).toBe(trigger)
  } finally {
    dismissTransientPluginPanel(tabKey)
    unregister()
  }
})
