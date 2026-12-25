// FORK(prompt-whole-command): the input of the announced call, for a request that holds none.
import { promptInputJson } from '../../../shared/agent-session/journal/agent-session-journal-prompt-facts'
import { boundJournalPromptInput } from '../../native-chat/agent-session-journal/item-lifecycle/journal-prompt-body-bounds'
import type { AcpRequestPresentation } from '../acp-dialects/acp-dialect'

/** Fills an approval whose request held no input with what the agent sent for the call it names.
 *  `sent` must be the agent's own arguments, never a dialect's rewrite of them for Orca's rows. */
export function withAnnouncedPromptInput(
  presentation: AcpRequestPresentation | undefined,
  sent: () => unknown
): AcpRequestPresentation | undefined {
  const body = presentation?.body
  if (body?.kind !== 'approval' || body.toolCall?.inputJson !== null) {
    return presentation
  }
  const inputJson = promptInputJson(sent())
  return inputJson === null
    ? presentation
    : {
        ...presentation!,
        body: boundJournalPromptInput({ ...body, toolCall: { ...body.toolCall, inputJson } })
      }
}
