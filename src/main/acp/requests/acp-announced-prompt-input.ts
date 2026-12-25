// FORK(prompt-whole-command): the input of the announced call, for a request that holds none.
import { z } from 'zod'
import { lazyZodSchema } from '../../../shared/schema/lazy-zod-schema'
import {
  promptInputJson,
  withPromptCuts,
  type AgentJournalPromptCut
} from '../../../shared/agent-session/journal/agent-session-journal-prompt-facts'
import { boundJournalPromptInput } from '../../native-chat/agent-session-journal/item-lifecycle/journal-prompt-body-bounds'
import type { AcpRequestPresentation } from '../acp-dialects/acp-dialect'

// The timeline holds this in place of a running call's long input when it did not keep the whole.
const runningInputPreviewSchema = lazyZodSchema(() =>
  z.strictObject({
    truncated: z.literal(true),
    byteLength: z.number(),
    digest: z.string(),
    head: z.string()
  })
)

/** Fills an approval whose request held no input with the input of the call it names. */
export function withAnnouncedPromptInput(
  presentation: AcpRequestPresentation | undefined,
  announced: () => unknown
): AcpRequestPresentation | undefined {
  const body = presentation?.body
  if (body?.kind !== 'approval' || body.toolCall?.inputJson !== null) {
    return presentation
  }
  const input = announced()
  const preview = runningInputPreviewSchema.safeParse(input).data
  const inputJson = preview ? preview.head : promptInputJson(input)
  if (inputJson === null) {
    return presentation
  }
  const cut: AgentJournalPromptCut | null = preview
    ? {
        field: 'toolCall.inputJson',
        unit: 'bytes',
        kept: Buffer.byteLength(preview.head, 'utf8'),
        total: preview.byteLength
      }
    : null
  return {
    ...presentation!,
    body: boundJournalPromptInput(
      withPromptCuts({ ...body, toolCall: { ...body.toolCall, inputJson } }, [cut])
    )
  }
}
