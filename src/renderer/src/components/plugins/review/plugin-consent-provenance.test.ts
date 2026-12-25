import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { PluginConsentProvenance } from './PluginConsentProvenance'

// Why: a closed popover renders nothing, and its rows are what is checked.
vi.mock('../../ui/popover', () => {
  const Inline = ({ children }: { children: ReactNode }) => children
  return { Popover: Inline, PopoverContent: Inline, PopoverTrigger: Inline }
})

const hash = '65ab354ee941b59b25df790a5a2ff473bcbae32d30d846d5e382bd3adbe1f99a'

describe('plugin consent provenance', () => {
  it('shows no commit for a folder install, whatever its record holds there', () => {
    // A plugin that this computer's setup installed records its content hash as the commit.
    const markup = renderToStaticMarkup(
      createElement(PluginConsentProvenance, {
        official: false,
        publisher: 'local',
        source: { kind: 'local-path', reference: '/nix/store/x-desk', resolvedCommit: hash }
      })
    )

    expect(markup).toContain('/nix/store/x-desk')
    expect(markup).not.toContain(hash.slice(0, 10))
  })
})
