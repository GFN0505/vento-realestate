import { useQueryClient } from '@tanstack/react-query'
import type { UnmatchedItem } from '@vento/shared'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { MATCH_COPY } from './match-words'
import { NoteForm, refreshOnConflict } from './note-form'
import { invalidateQueue } from './use-match'

/**
 * **Leave for later** (plan §2 rule 7): a note on the open payment ("Asked the bank for the
 * sender's account"), by and at. It stays in the queue and on the month-end checklist.
 */
export function LeaveForLater({
  item,
  onDone,
  onCancel,
}: {
  item: UnmatchedItem
  onDone: () => void
  onCancel: () => void
}) {
  const queryClient = useQueryClient()
  return (
    <NoteForm
      draftKey={`left:${item.id}`}
      submitLabel={MATCH_COPY.saveNote}
      initial={item.left?.note ?? ''}
      onCancel={onCancel}
      onSubmit={async (note) => {
        const refresh = () => invalidateQueue(queryClient)
        await refreshOnConflict(
          () => client.paystack.leaveUnmatched({ id: item.id, note }),
          refresh,
        )
        await refresh()
        toast.success(MATCH_COPY.noteSaved)
        onDone()
      }}
    />
  )
}
