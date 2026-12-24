import { beforeEach, describe, expect, it, vi } from 'vitest'

const KEY = 'orca:filled-plugin-panels'

function storage(saved: string | null): Map<string, string> {
  const kept = new Map(saved === null ? [] : [[KEY, saved]])
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value)
  })
  return kept
}

async function freshStore() {
  vi.resetModules()
  return (await import('./plugin-panel-fill')).usePluginPanelFillStore
}

describe('usePluginPanelFillStore', () => {
  beforeEach(() => vi.unstubAllGlobals())

  it.each([
    ['nothing saved', null, []],
    ['text that is not JSON', '{', []],
    ['JSON that is not a list', '{"a":1}', []],
    ['a list with a wrong entry', '["a",1]', ['a']]
  ])('reads %s', async (_name, saved, expected) => {
    storage(saved)
    expect((await freshStore()).getState().filledPanels).toEqual(expected)
  })

  it('remembers a panel once, and forgets it when put back', async () => {
    const kept = storage('["a"]')
    const store = await freshStore()
    store.getState().setFilled('a', true)
    store.getState().setFilled('b', true)
    expect(kept.get(KEY)).toBe('["a","b"]')
    store.getState().setFilled('a', false)
    expect(kept.get(KEY)).toBe('["b"]')
  })

  it('steps aside, comes back, and fills again when the person asks for it', async () => {
    storage(null)
    const store = await freshStore()
    store.getState().stepAside()
    expect(store.getState().steppedAside).toBe(true)
    store.getState().comeBack()
    expect(store.getState().steppedAside).toBe(false)
    store.getState().stepAside()
    store.getState().setFilled('a', true)
    expect(store.getState().steppedAside).toBe(false)
  })
})
