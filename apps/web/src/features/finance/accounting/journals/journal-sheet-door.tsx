import type { JournalDraft } from '@vento/shared'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet as SheetRoot } from '@vento/ui/ui/sheet'
import { type ComponentType, lazy, Suspense, useEffect, useRef } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { canDraftJournals } from '../accounting-nav'
import type { JournalSheetProps } from './manual/journal-sheet'
import { JournalSheetSkeleton } from './manual/journal-sheet-skeleton'
import { useJournalSheetAddress } from './use-journals-address'

/*
 * The Manual journal sheet arrives in its own chunk (plan §7 budgets: ≤ 30 KB), fetched the
 * first time **New journal** or a draft is pointed at, so opening it rarely waits.
 */

let chunk: Promise<typeof import('./manual/journal-sheet')> | null = null
export function loadJournalSheet() {
  chunk ??= import('./manual/journal-sheet').catch((error: unknown) => {
    // A failed download (offline) is forgotten, so the next try fetches again.
    chunk = null
    throw error
  })
  return chunk
}

const Sheet: ComponentType<JournalSheetProps> = lazy(() =>
  loadJournalSheet().then((m) => ({ default: m.JournalSheet })),
)

type Props = Pick<JournalSheetProps, 'journal' | 'entityId' | 'books'>

/** The page's New journal button: where focus goes when the opener has gone (a sent draft). */
export const NEW_JOURNAL_ID = 'journals-new-journal'

/**
 * The sheet opens from the address, so it has no trigger of its own: focus goes back to what
 * opened it (New journal, a draft's row) once it closes, or to New journal when that row left.
 */
export function useReturnFocus(open: boolean) {
  const opener = useRef<HTMLElement | null>(null)
  const was = useRef(open)
  useEffect(() => {
    if (open && !was.current) {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    }
    if (!open && was.current) {
      const back = opener.current
      requestAnimationFrame(() => {
        const target = back?.isConnected ? back : document.getElementById(NEW_JOURNAL_ID)
        target?.focus()
      })
    }
    was.current = open
  }, [open])
}

/** Mounted once the address names a journal, and kept for the slide-out after. */
export function JournalSheetDoor({ journal, entityId, books }: Props) {
  const access = useEffectiveAccess()
  const address = useJournalSheetAddress()
  return (
    <Suspense fallback={<Waiting open={Boolean(journal)} onClose={address.close} />}>
      <Sheet
        journal={journal}
        entityId={entityId}
        books={books}
        canCreate={canDraftJournals(access)}
        canApprove={can(access.permissions, 'accounting', 'approve')}
        onClose={address.close}
        onCreated={(d: JournalDraft) => address.adopt(d.id, d.entityId)}
      />
    </Suspense>
  )
}

/** The sheet's frame while its code arrives on a slow connection: nothing jumps when it lands. */
function Waiting({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <SheetRoot open={open} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        title="Journal"
        aria-busy
        className="sm:w-[min(100vw,640px)] lg:w-[min(calc(100vw-4rem),1040px)]"
      >
        <JournalSheetSkeleton />
      </SheetFrame>
    </SheetRoot>
  )
}
