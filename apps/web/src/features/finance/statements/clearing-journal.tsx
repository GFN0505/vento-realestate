import type { JournalDraft } from '@vento/shared'
import { type ComponentType, lazy, Suspense } from 'react'
import { canDraftJournals } from '@/features/finance/accounting/accounting-nav'
import type { JournalSheetProps } from '@/features/finance/accounting/journals/manual/journal-sheet'
import type { ClearsTarget } from '@/features/finance/accounting/journals/manual/journal-values'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'

// The Manual journal sheet's own chunk (not Journals' door, which reads Journals' address).
let chunk: Promise<
  typeof import('@/features/finance/accounting/journals/manual/journal-sheet')
> | null = null
const load = () => {
  chunk ??= import('@/features/finance/accounting/journals/manual/journal-sheet').catch(
    (error: unknown) => {
      chunk = null
      throw error
    },
  )
  return chunk
}
/** On the way to Clear with a journal: the sheet is ready by the time it opens. */
export const preloadClearingJournal = () => void load().catch(() => {})

const Sheet: ComponentType<JournalSheetProps> = lazy(() =>
  load().then((m) => ({ default: m.JournalSheet })),
)

type Props = {
  /** `new` or the draft's id; undefined when closed. */
  journal: string | undefined
  entityId: string
  /** What a new journal clears; a saved draft knows its own. */
  clears: ClearsTarget | undefined
  onCreated: (draft: JournalDraft) => void
  onClose: () => void
}

/**
 * **Clear with a journal** (plan §2 rule 11, decision 0095): the Manual journal sheet over the
 * page it was asked from, with the clearing line fixed. It goes through *Post a manual journal*
 * as any journal; the line or row clears when it posts. The sheet's code loads on first use.
 */
export function ClearingJournal({ journal, entityId, clears, onCreated, onClose }: Props) {
  const access = useEffectiveAccess()
  // A new journal needs its target in hand (the line on the page as read).
  if (!journal || (journal === 'new' && !clears)) return null
  return (
    <Suspense fallback={null}>
      <Sheet
        journal={journal}
        entityId={entityId}
        // The server refuses a journal before the books start, in words under the date.
        books={undefined}
        canCreate={canDraftJournals(access)}
        canApprove={can(access.permissions, 'accounting', 'approve')}
        clears={journal === 'new' ? clears : undefined}
        onClose={onClose}
        onCreated={onCreated}
      />
    </Suspense>
  )
}
