import { useQueryClient } from '@tanstack/react-query'
import type { StatementLineRow } from '@vento/shared'
import { toast } from 'sonner'
import { MATCH_COPY } from '@/features/finance/unmatched/match-words'
import { NoteForm, refreshOnConflict } from '@/features/finance/unmatched/note-form'
import { client } from '@/lib/orpc'
import { refreshStatements } from './statement-queries'

/**
 * **Leave for later** on a statement credit (plan §2 rule 9): a note of 5–500 characters, with
 * who and when. It stays in the queue and in the balance check until it's matched.
 */
export function LeaveLine({
  line,
  onDone,
  onCancel,
}: {
  line: StatementLineRow
  onDone: () => void
  onCancel: () => void
}) {
  const queryClient = useQueryClient()
  return (
    <NoteForm
      draftKey={`line:${line.id}`}
      submitLabel={MATCH_COPY.saveNote}
      initial={line.left?.note ?? ''}
      onCancel={onCancel}
      onSubmit={async (note) => {
        const refresh = () => refreshStatements(queryClient)
        await refreshOnConflict(
          () => client.statements.leaveLine({ lineId: line.id, note }),
          refresh,
        )
        await refresh()
        toast.success(MATCH_COPY.noteSaved)
        onDone()
      }}
    />
  )
}
