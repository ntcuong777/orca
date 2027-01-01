import { afterEach, describe, expect, it } from 'vitest'
import { resolveWindowShortcutAction } from '#shared/keybindings/window-shortcut-policy'
import { forwardGuestShortcutInput } from './browser-guest-shortcut-dispatch'
import { setPluginChordSource } from '../../../../plugins/commands/plugin-chord-claims'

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

// FORK(desk-keys) begin: only isolated panels can claim standalone approved plugin chords.
describe('standalone plugin chords in guest input', () => {
  afterEach(() => setPluginChordSource(null))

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
    setPluginChordSource({
      commands: () =>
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
          : [],
      isRunnable: () => true
    })
    let prevented = false
    let sent = false
    const renderer = {
      send: (channel: string) => {
        sent = channel === 'ui:browserPageTabShortcut'
      }
    }
    const input = {
      ...makeModLInput(),
      alt,
      key: alt ? 'j' : 'F10',
      code: alt ? 'KeyJ' : 'F10',
      shift: !alt,
      isComposing: composing,
      isAutoRepeat: repeat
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
      input,
      resolveWindowShortcutAction(input, process.platform, undefined),
      undefined
    )
    expect([prevented, sent]).toEqual(expected)
  })
})
// FORK(desk-keys) end

// FORK(desk-keys) begin: local browser guests yield only safe, registered function chords.
describe('standalone plugin function chords in a browser', () => {
  afterEach(() => setPluginChordSource(null))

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
    setPluginChordSource({
      commands: () =>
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
            ],
      isRunnable: () => true
    })
    let prevented = false
    const events: string[] = []
    const renderer = { send: (channel: string) => events.push(channel) }
    const shortcutInput = { ...makeModLInput(), key: 'F10', code: 'F10', shift: true, ...keyInput }
    const keybindings = reserved ? { [reserved]: ['Mod+Shift+F10'] } : undefined
    forwardGuestShortcutInput(
      {
        browserTabId: 'browser-1',
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only send() is used.
        resolveRenderer: () => renderer as unknown as Electron.WebContents,
        isLocalRenderer: () => local,
        forwardBrowserPageZoom: () => {}
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only preventDefault() is used.
      {
        preventDefault: () => {
          prevented = true
        }
      } as unknown as Electron.Event,
      shortcutInput,
      resolveWindowShortcutAction(shortcutInput, process.platform, keybindings),
      keybindings
    )
    expect([prevented, events]).toEqual(expected)
  })
})
// FORK(desk-keys) end
