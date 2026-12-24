// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { readLookingAt } from './plugin-view-looking-at'

beforeEach(() => useAppStore.setState(useAppStore.getInitialState(), true))

const read = () => readLookingAt({ kind: 'read-looking-at', requestId: 'r' })

it('reads nothing while no workspace is shown', () => {
  useAppStore.setState({ activeView: 'settings', activeWorktreeId: 'w' })
  expect(read()).toEqual({ requestId: 'r', ok: true })
})

it('names the open file and cuts a long selection', () => {
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: 'w',
    activeTabType: 'editor',
    activeFileId: 'f',
    openFiles: [
      {
        id: 'f',
        filePath: '/w/a.ts',
        relativePath: 'a.ts',
        worktreeId: 'w',
        language: 'typescript',
        mode: 'edit',
        isDirty: false
      }
    ]
  })
  const Uri = {
    file: (path: string) => fakeUri(path),
    parse: (path: string) => fakeUri(path),
    from: ({ path }: { path: string }) => fakeUri(path)
  }
  const model = {
    uri: fakeUri('/w/a.ts'),
    getValueInRange: () => 'x'.repeat(9000)
  }
  const unregister = editorModelRegistry.register({
    Uri,
    editor: {
      getEditors: () => [
        {
          getModel: () => model,
          hasTextFocus: () => true,
          getSelection: () => ({ isEmpty: () => false, startLineNumber: 3 })
        }
      ]
    }
  } as never)
  try {
    expect(read()).toMatchObject({
      lookingAt: {
        workspaceId: 'w',
        tabType: 'editor',
        file: { path: '/w/a.ts', line: 3, selection: 'x'.repeat(8000) }
      }
    })
  } finally {
    unregister()
  }
})

it('takes no words from an editor that shows another file', () => {
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: 'w',
    activeTabType: 'editor',
    activeFileId: 'f',
    openFiles: [
      {
        id: 'f',
        filePath: '/w/a.ts',
        relativePath: 'a.ts',
        worktreeId: 'w',
        language: 'typescript',
        mode: 'edit',
        isDirty: false
      }
    ]
  })
  const unregister = editorModelRegistry.register({
    Uri: { file: fakeUri, parse: fakeUri, from: ({ path }: { path: string }) => fakeUri(path) },
    editor: {
      getEditors: () => [
        {
          getModel: () => ({ uri: fakeUri('/w/b.ts'), getValueInRange: () => 'of b' }),
          hasTextFocus: () => true,
          getSelection: () => ({ isEmpty: () => false, startLineNumber: 7 })
        }
      ]
    }
  } as never)
  try {
    expect(read()).toEqual({
      requestId: 'r',
      ok: true,
      lookingAt: { workspaceId: 'w', tabType: 'editor', file: { path: '/w/a.ts' } }
    })
  } finally {
    unregister()
  }
})

it('takes the words of the shown chat only', () => {
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: 'w',
    activeTabType: 'agent-session',
    activeGroupIdByWorktree: { w: 'g' },
    groupsByWorktree: { w: [{ id: 'g', activeTabId: 'one' }] },
    unifiedTabsByWorktree: { w: [{ id: 'one', entityId: 's1', contentType: 'agent-session' }] }
  } as never)
  document.body.innerHTML = ['one', 'two']
    .map(
      (id) =>
        `<div data-structured-agent-session-overlay-tab-id="${id}"><div data-native-chat-root="true"><p id="p-${id}">said in ${id}</p></div></div>`
    )
    .join('')
  const select = (id: string) =>
    window.getSelection()?.selectAllChildren(document.getElementById(`p-${id}`)!)
  select('two')
  expect(read()).toEqual({
    requestId: 'r',
    ok: true,
    lookingAt: { workspaceId: 'w', tabType: 'agent-session', chat: { chatSessionId: 's1' } }
  })
  select('one')
  expect(read()).toMatchObject({
    lookingAt: { chat: { chatSessionId: 's1', selection: 'said in one' } }
  })
})

/** Enough of a Monaco URI for the model-key rules: the path is its own spelling. */
function fakeUri(path: string) {
  const uri = {
    authority: '',
    path,
    fsPath: path,
    fragment: '',
    with: () => uri,
    toString: () => path
  }
  return uri
}
