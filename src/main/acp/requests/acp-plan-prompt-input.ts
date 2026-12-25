// FORK(prompt-whole-command): a plan an agent attaches beside the arguments joins the input.
import {
  promptInputJson,
  withPromptCuts
} from '../../../shared/agent-session/journal/agent-session-journal-prompt-facts'
import { isPlanApprovalSubject } from '../../../shared/agent-session/requests/prompts/agent-session-approval-subject'
import { isPlainRecord } from '../../../shared/validation/plain-record'
import {
  boundJournalPromptInput,
  journalMarkedTextCut
} from '../../native-chat/agent-session-journal/item-lifecycle/journal-prompt-body-bounds'
import type { AcpRequestPresentation } from '../acp-dialects/acp-dialect'

/** Puts a plan approval's plan into its input, or names the input as cut when it cannot join. */
export function withPlanPromptInput(
  presentation: AcpRequestPresentation | undefined
): AcpRequestPresentation | undefined {
  const body = presentation?.body
  if (body?.kind !== 'approval' || !body.toolCall) {
    return presentation
  }
  const { inputJson } = body.toolCall
  const { subject } = body
  // An input already cut is refused as it is, and is no longer JSON to add to.
  if (
    !isPlanApprovalSubject(subject) ||
    body.cuts?.some((cut) => cut.field === 'toolCall.inputJson')
  ) {
    return presentation
  }
  const { text, filePath } = subject
  const input: unknown = inputJson === null ? {} : JSON.parse(inputJson)
  const joins = isPlainRecord(input) && (input.plan === undefined || input.plan === text)
  const joined = joins
    ? promptInputJson({ ...(filePath ? { planFilePath: filePath } : {}), ...input, plan: text })
    : inputJson
  const cut = joins
    ? journalMarkedTextCut('toolCall.inputJson', text)
    : { field: 'toolCall.inputJson', unit: 'entries' as const, kept: 0, total: 1 }
  return {
    ...presentation!,
    body: boundJournalPromptInput(
      withPromptCuts({ ...body, toolCall: { ...body.toolCall, inputJson: joined } }, [cut])
    )
  }
}
