import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import { forwardGuestShortcutInput } from './browser-guest-shortcut-dispatch'
import { setPluginChordCommands } from '../../../../plugins/commands/plugin-chord-claims'
import { setupGuestShortcutForwarding } from './browser-guest-shortcut-forwarding'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../../shared/workspace/identity/floating-workspace-id'
import type { KeybindingOverrides } from '../../../../../shared/keybindings/types'

const mod = process.platform === 'darwin'

function makeModLInput(): {
  type: 'keyDown'
  key: string
  code: string
  meta: boolean
  control: boolean
  alt: boolean
  shift: boolean
} {
  return {
    type: 'keyDown',
    key: 'l',
    code: 'KeyL',
    meta: mod,
    control: !mod,
    alt: false,
    shift: false
  }
}

describe('forwardGuestShortcutInput address bar focus handoff', () => {
  it('transfers WebContents focus to the host renderer before sending ui:focusBrowserAddressBar', () => {
    const events: string[] = []
    let prevented = false
    const renderer = {
      focus: () => {
        events.push('renderer.focus')
      },
      send: (channel: string, payload?: unknown) => {
        events.push(`send:${channel}:${JSON.stringify(payload)}`)
      }
    }
    const event = {
      preventDefault: () => {
        prevented = true
      }
    }

    const handled = forwardGuestShortcutInput(
      {
        browserTabId: 'page-42',
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only focus() and send() are used on the resolved host WebContents.
        resolveRenderer: () => renderer as unknown as Electron.WebContents,
        forwardBrowserPageZoom: () => {}
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is invoked on the before-input-event object.
      event as unknown as Electron.Event,
      makeModLInput()
    )

    expect(handled).toBe(true)
    expect(prevented).toBe(true)
    expect(events).toEqual([
      'renderer.focus',
      'send:ui:focusBrowserAddressBar:{"browserPageId":"page-42"}'
    ])
  })

  it('routes Mod+L on non-browser plugin frames to toggleRightSidebar without focusing the address bar', () => {
    const events: string[] = []
    const renderer = {
      focus: () => {
        events.push('renderer.focus')
      },
      send: (channel: string) => {
        events.push(`send:${channel}`)
      }
    }
    const event = { preventDefault: () => {} }

    const handled = forwardGuestShortcutInput(
      {
        browserTabId: 'plugin-1',
        browserPage: false,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only focus() and send() are used on the resolved host WebContents.
        resolveRenderer: () => renderer as unknown as Electron.WebContents,
        forwardBrowserPageZoom: () => {}
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is invoked on the before-input-event object.
      event as unknown as Electron.Event,
      makeModLInput()
    )

    expect(handled).toBe(true)
    expect(events).toEqual(['send:ui:toggleRightSidebar'])
  })
})

describe('forwardGuestShortcutInput tab close', () => {
  it.each(['wt-normal', FLOATING_TERMINAL_WORKTREE_ID])(
    'sends the shared close command for a page in %s',
    (worktreeId) => {
      const sent: unknown[] = []
      const renderer = { send: (...args: unknown[]) => sent.push(args) }
      forwardGuestShortcutInput(
        {
          browserTabId: 'page-7',
          browserPage: true,
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only send() is used on the resolved host WebContents.
          resolveRenderer: () => renderer as unknown as Electron.WebContents,
          resolveWorktreeId: () => worktreeId,
          forwardBrowserPageZoom: () => {}
        },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is invoked on the before-input-event object.
        { preventDefault: () => {} } as unknown as Electron.Event,
        { ...makeModLInput(), key: 'w', code: 'KeyW' }
      )
      expect(sent).toEqual([['ui:closeActiveTab', { sourceId: 'page-7' }]])
    }
  )
})

describe('forwardGuestShortcutInput worktree navigation', () => {
  function forward(
    input: { key: string; code: string; shift: boolean; isAutoRepeat?: boolean },
    keybindings: KeybindingOverrides
  ): { handled: boolean; sent: string[] } {
    const sent: string[] = []
    const renderer = { send: (channel: string) => sent.push(channel) }
    const handled = forwardGuestShortcutInput(
      {
        browserTabId: 'page-1',
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only send() is used on the resolved host WebContents.
        resolveRenderer: () => renderer as unknown as Electron.WebContents,
        getKeybindings: () => keybindings,
        forwardBrowserPageZoom: () => {}
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is invoked on the before-input-event object.
      { preventDefault: () => {} } as unknown as Electron.Event,
      { type: 'keyDown', meta: mod, control: !mod, alt: false, ...input }
    )
    return { handled, sent }
  }

  it('hands a rebound chord from a focused page to Orca, even from a page text field', () => {
    const keybindings = { 'worktree.navigateUp': ['Mod+Shift+K'] }
    expect(forward({ key: 'K', code: 'KeyK', shift: true }, keybindings)).toEqual({
      handled: true,
      sent: ['ui:browserPageTabShortcut']
    })
    // A held chord acts once, like a tab chord.
    expect(
      forward({ key: 'K', code: 'KeyK', shift: true, isAutoRepeat: true }, keybindings)
    ).toEqual({ handled: true, sent: [] })
  })
})

describe('setupGuestShortcutForwarding pageZoomId for non-browser-page guests', () => {
  function setup(options: { pageZoomId?: () => string | null }): {
    guest: EventEmitter
    sent: unknown[][]
    dispose: () => void
  } {
    const guest = new EventEmitter()
    const sent: unknown[][] = []
    const renderer = { send: (...args: unknown[]) => sent.push(args) }
    const dispose = setupGuestShortcutForwarding({
      browserTabId: 'workspace-doc:9',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only event registration methods are used on the guest WebContents.
      guest: guest as unknown as Electron.WebContents,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only send() is used on the resolved host WebContents.
      resolveRenderer: () => renderer as unknown as Electron.WebContents,
      browserPage: false,
      ...options
    })
    return { guest, sent, dispose }
  }

  function emitKey(guest: EventEmitter, key: string, code: string): boolean {
    let prevented = false
    guest.emit(
      'before-input-event',
      { preventDefault: () => (prevented = true) },
      { type: 'keyDown', key, code, meta: mod, control: !mod, alt: false, shift: false }
    )
    return prevented
  }

  it('forwards zoom chords and zoom-changed to ui:zoomBrowserPage while keeping non-zoom browser chords on the document', () => {
    let boundId: string | null = 'doc-page-1'
    const { guest, sent, dispose } = setup({ pageZoomId: () => boundId })

    expect(emitKey(guest, '=', 'Equal')).toBe(true)
    expect(emitKey(guest, '-', 'Minus')).toBe(true)
    expect(emitKey(guest, '0', 'Digit0')).toBe(true)
    let zoomChangedPrevented = false
    guest.emit('zoom-changed', { preventDefault: () => (zoomChangedPrevented = true) }, 'in')
    expect(zoomChangedPrevented).toBe(true)

    // Non-zoom browser chords stay with the document (#41066).
    expect(emitKey(guest, 'r', 'KeyR')).toBe(false)

    // Unbound guest skips sending instead of falling back to browserTabId.
    boundId = null
    expect(emitKey(guest, '=', 'Equal')).toBe(true)

    expect(sent).toEqual([
      ['ui:zoomBrowserPage', { browserPageId: 'doc-page-1', direction: 'in' }],
      ['ui:zoomBrowserPage', { browserPageId: 'doc-page-1', direction: 'out' }],
      ['ui:zoomBrowserPage', { browserPageId: 'doc-page-1', direction: 'reset' }],
      ['ui:zoomBrowserPage', { browserPageId: 'doc-page-1', direction: 'in' }]
    ])
    dispose()
  })

  it('keeps plugin frames without pageZoomId on terminal:zoom and ignores zoom-changed', () => {
    const { guest, sent, dispose } = setup({})

    expect(emitKey(guest, '=', 'Equal')).toBe(true)
    let zoomChangedPrevented = false
    guest.emit('zoom-changed', { preventDefault: () => (zoomChangedPrevented = true) }, 'in')
    expect(zoomChangedPrevented).toBe(false)
    expect(sent).toEqual([['terminal:zoom', 'in']])
    dispose()
  })
})

describe('forwardGuestShortcutInput plugin keys', () => {
  afterEach(() => setPluginChordCommands(() => []))

  it('runs a plugin bound to a key Orca takes from the page, and leaves the page its own keys', () => {
    const press = (key: string): string[] => {
      setPluginChordCommands(() => [
        {
          pluginKey: 'local.sample',
          id: 'go',
          title: 'Go',
          context: 'global',
          handler: { type: 'worker' },
          keybindings: [{ key: `Mod+${key.toUpperCase()}`, when: 'global' }]
        }
      ])
      const sent: string[] = []
      const renderer = { send: (channel: string) => sent.push(channel) }
      forwardGuestShortcutInput(
        {
          browserTabId: 'page-1',
          // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only send() is used on the resolved host WebContents.
          resolveRenderer: () => renderer as unknown as Electron.WebContents,
          forwardBrowserPageZoom: () => {}
        },
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is invoked on the before-input-event object.
        { preventDefault: () => {} } as unknown as Electron.Event,
        { ...makeModLInput(), key, code: `Key${key.toUpperCase()}` }
      )
      return sent
    }
    expect(press('n')).toEqual(['ui:browserPageTabShortcut'])
    // Mod+L is the browser page's address bar, whatever a plugin binds
    expect(press('l')).toEqual(['ui:focusBrowserAddressBar'])
  })
})

// FORK(desk-keys) begin: only isolated panels can claim standalone approved plugin chords.
describe('standalone plugin chords in guest input', () => {
  afterEach(() => setPluginChordCommands(() => []))

  it.each([
    {
      name: 'isolated panel',
      panel: true,
      registered: true,
      composing: false,
      alt: mod,
      repeat: false,
      expected: [true, true]
    },
    {
      name: 'browser page',
      panel: false,
      registered: true,
      composing: false,
      alt: mod,
      repeat: false,
      expected: [false, false]
    },
    {
      name: 'command withdrawn',
      panel: true,
      registered: false,
      composing: false,
      alt: mod,
      repeat: false,
      expected: [false, false]
    },
    {
      name: 'composing',
      panel: true,
      registered: true,
      composing: true,
      alt: mod,
      repeat: false,
      expected: [false, false]
    },
    {
      name: 'held key',
      panel: true,
      registered: true,
      composing: false,
      alt: mod,
      repeat: true,
      expected: [true, false]
    },
    ...(!mod
      ? [
          {
            name: 'possible AltGr',
            panel: true,
            registered: true,
            composing: false,
            alt: true,
            repeat: false,
            expected: [false, false]
          }
        ]
      : [])
  ])('handles $name', ({ panel, registered, composing, alt, repeat, expected }) => {
    setPluginChordCommands(() =>
      registered
        ? [
            {
              pluginKey: 'local.sample',
              id: 'go',
              title: 'Go',
              context: 'global',
              handler: { type: 'worker' },
              keybindings: [
                { key: 'Mod+Alt+J', when: 'global' },
                { key: 'Mod+Shift+F10', when: 'global' }
              ]
            }
          ]
        : []
    )
    let prevented = false
    let sent = false
    const renderer = {
      send: (channel: string) => {
        sent = channel === 'ui:browserPageTabShortcut'
      }
    }
    forwardGuestShortcutInput(
      {
        browserTabId: 'guest-1',
        browserPage: !panel,
        pluginPanel: panel,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only send() is used.
        resolveRenderer: () => renderer as unknown as Electron.WebContents,
        forwardBrowserPageZoom: () => {}
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is used.
      {
        preventDefault: () => {
          prevented = true
        }
      } as unknown as Electron.Event,
      {
        ...makeModLInput(),
        alt,
        key: alt ? 'j' : 'F10',
        code: alt ? 'KeyJ' : 'F10',
        shift: !alt,
        isComposing: composing,
        isAutoRepeat: repeat
      }
    )
    expect([prevented, sent]).toEqual(expected)
  })
})
// FORK(desk-keys) end

// FORK(desk-keys) begin: local browser guests yield only safe, registered function chords.
describe('standalone plugin function chords in a browser', () => {
  afterEach(() => setPluginChordCommands(() => []))

  it.each<
    [
      Partial<{
        isAutoRepeat: boolean
        local: boolean
        reserved: 'browser.grabElement' | 'browser.find'
        isComposing: boolean
        altGraph: boolean
        key: string
        code: string
        disabled: boolean
      }>,
      [boolean, string[]]
    ]
  >([
    [{}, [true, ['ui:browserPageTabShortcut']]],
    [{ isAutoRepeat: true }, [true, []]],
    [{ local: false }, [false, []]],
    [{ reserved: 'browser.grabElement' }, [false, []]],
    [{ reserved: 'browser.find' }, [true, ['ui:findInBrowserPage']]],
    [{ isComposing: true }, [false, []]],
    [{ altGraph: true }, [false, []]],
    [{ key: 'j', code: 'KeyJ' }, [false, []]],
    [{ disabled: true }, [false, []]]
  ])('routes %j', (input, expected) => {
    const { local = true, reserved, disabled, ...keyInput } = input
    setPluginChordCommands(() =>
      disabled
        ? []
        : [
            {
              pluginKey: 'local.sample',
              id: 'go',
              title: 'Go',
              context: 'global',
              handler: { type: 'worker' },
              keybindings: [
                { key: 'Mod+Shift+F10', when: 'global' },
                { key: 'Mod+Shift+J', when: 'global' }
              ]
            }
          ]
    )
    let prevented = false
    const events: string[] = []
    const renderer = { send: (channel: string) => events.push(channel) }
    forwardGuestShortcutInput(
      {
        browserTabId: 'browser-1',
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only send() is used.
        resolveRenderer: () => renderer as unknown as Electron.WebContents,
        isLocalRenderer: () => local,
        getKeybindings: () => (reserved ? { [reserved]: ['Mod+Shift+F10'] } : undefined),
        forwardBrowserPageZoom: () => {}
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is used.
      {
        preventDefault: () => {
          prevented = true
        }
      } as unknown as Electron.Event,
      { ...makeModLInput(), key: 'F10', code: 'F10', shift: true, ...keyInput }
    )
    expect([prevented, events]).toEqual(expected)
  })
})
// FORK(desk-keys) end
