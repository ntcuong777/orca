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
  const unregister = registerTransientPanelSlot(tabKey, dialog)
  try {
    expect(showTransientPluginPanel(tabKey, 'One')).toBe(true)
    expect(showTransientPluginPanel(tabKey, 'One')).toBe(true)
    expect(showTransientPluginPanel(otherKey, 'Two')).toBe(false)
    expect(dismissTransientPluginPanel(otherKey)).toBe(false)
    expect(dialog.open).toBe(true)
    expect(dialog.firstChild).toBe(draft)
    expect(draft.value).toBe('My draft')
    expect(dismissTransientPluginPanel(tabKey)).toBe(true)
    expect(dialog.open).toBe(false)
    expect(document.activeElement).toBe(trigger)
  } finally {
    dismissTransientPluginPanel(tabKey)
    unregister()
  }
})
