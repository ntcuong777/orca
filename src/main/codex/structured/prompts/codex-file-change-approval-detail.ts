import { fileChangeApprovalDetail } from '../../../native-chat/agent-session-journal/item-lifecycle/journal-file-change-approval-detail'
import { MAX_CODEX_DETAIL_BYTES } from '../journal/codex-structured-journal-limits'
import {
  readCodexItemStreamRecord,
  readCodexItemStreamString
} from '../items/codex-structured-item-stream-events'
// FORK(prompt-whole-command) begin: say how many entries the text leaves out
import { codexDroppedChangesNote } from './codex-dropped-changes'
// FORK(prompt-whole-command) end

export function codexFileChangeApprovalDetail(changes: unknown): string | null {
  if (!Array.isArray(changes)) {
    return null
  }
  const files = changes.flatMap((value) => {
    const change = readCodexItemStreamRecord(value)
    const path = readCodexItemStreamString(change, 'path')
    if (!path) {
      return []
    }
    const kind = readCodexItemStreamRecord(change.kind)
    const type = readCodexItemStreamString(kind, 'type')
    const movePath = readCodexItemStreamString(kind, 'move_path')
    const label = `${type ? `${type} ` : ''}${path}${movePath ? ` -> ${movePath}` : ''}`
    const diff = typeof change.diff === 'string' ? change.diff : ''
    const moveNote = movePath ? `\n\nMoved to: ${movePath}` : null
    return [
      {
        path,
        label,
        diff: moveNote && diff.endsWith(moveNote) ? diff.slice(0, -moveNote.length) : diff
      }
    ]
  })
  // FORK(prompt-whole-command) begin: put the omitted-entry count before the bounded preview
  // was: return fileChangeApprovalDetail(files, { inlineHeadBytes: MAX_CODEX_DETAIL_BYTES })
  const note = codexDroppedChangesNote({ listed: files.length, total: changes.length })
  const labeled = note
    ? files.map((file, index) =>
        index === 0 ? { ...file, label: `${note}\n\n${file.label}` } : file
      )
    : files
  return fileChangeApprovalDetail(labeled, { inlineHeadBytes: MAX_CODEX_DETAIL_BYTES })
  // FORK(prompt-whole-command) end
}
