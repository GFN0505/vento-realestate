import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { type BooksStatus, type JournalDraft, lagosTodayIso } from '@vento/shared'
import { EmptyState } from '@vento/ui/components/empty-state'
import { isNotFound } from '@vento/ui/lib/error-data'
import { hasFinePointer } from '@vento/ui/lib/pointer'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { BookOpenTextIcon, NotebookPenIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { BooksNotice } from '../../books-notice'
import { draftQuery } from '../journals-queries'
import { JournalEditor } from './journal-editor'
import { JournalWaiting } from './journal-notices'
import { JournalReadOnly } from './journal-read-only'
import { JournalSheetSkeleton } from './journal-sheet-skeleton'
import { type ClearsTarget, newJournal } from './journal-values'
import { JOURNAL_COPY, sheetTitle } from './journal-words'

export type JournalSheetProps = {
  /** `new`, a draft's id, or undefined (closed). */
  journal: string | undefined
  /** The page's company; none under All companies (then the sheet asks). */
  entityId: string | undefined
  /** The page's company's books, when known: not started means no journal yet. */
  books: BooksStatus | undefined
  canCreate: boolean
  canApprove: boolean
  onClose: () => void
  onCreated: (draft: JournalDraft) => void
  /**
   * Not buyer money → Clear with a journal (Finance slice 14): a new journal starts with the
   * locked clearing line for this target.
   */
  clears?: ClearsTarget
}

/** Start on Description with a mouse; on the title on a phone, where a field would pop the keyboard. */
function focusStart(event: Event) {
  event.preventDefault()
  const sheet = event.currentTarget as HTMLElement | null
  const field = hasFinePointer()
    ? sheet?.querySelector<HTMLElement>("input[name='description']")
    : null
  ;(field ?? sheet?.querySelector<HTMLElement>('[data-slot="sheet-title"]'))?.focus()
}

/**
 * The Manual journal sheet (plan §7, `pattern`, needs-design): `?journal=new|<draftId>` over
 * Journals. Wide enough for the lines' table on a computer, full screen on a phone. A new
 * journal's first save names the draft in the address without starting the form again; a
 * posted draft opens its entry instead.
 */
export function JournalSheet(props: JournalSheetProps) {
  const { journal, onClose } = props
  const guard: Guard = useRef(null)
  const height = useVisualViewportHeight(Boolean(journal))
  // The last target stays on screen while the sheet slides out.
  const [shown, setShown] = useState(journal)
  if (journal && journal !== shown) setShown(journal)
  // A fresh form per opening, but not when a new journal's save names its draft.
  const created = useRef<string | null>(null)
  const [session, setSession] = useState(0)
  const [seen, setSeen] = useState(journal)
  if (journal !== seen) {
    setSeen(journal)
    if (journal !== created.current) setSession((n) => n + 1)
  }
  const id = shown && shown !== 'new' ? shown : undefined
  const read = useQuery({ ...draftQuery(id ?? ''), enabled: id !== undefined })
  const draft = id ? read.data : undefined
  return (
    <Sheet
      open={Boolean(journal)}
      onOpenChange={(next) => !next && (!guard.current || guard.current()) && onClose()}
    >
      <SheetFrame
        height={height}
        title={id && !draft ? JOURNAL_COPY.loadingTitle : sheetTitle(draft)}
        description={
          draft ? `${draft.companyName} · ${JOURNAL_COPY.numbered}` : JOURNAL_COPY.numbered
        }
        lead={<NotebookPenIcon aria-hidden className="size-5 text-muted-foreground" />}
        onOpenAutoFocus={focusStart}
        className="sm:w-[min(100vw,640px)] lg:w-[min(calc(100vw-4rem),1040px)]"
      >
        {shown && (
          <Body
            key={session}
            {...props}
            id={id}
            draft={draft}
            read={read}
            guard={guard}
            onCreated={(d) => {
              created.current = d.id
              props.onCreated(d)
            }}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type BodyProps = JournalSheetProps & {
  id: string | undefined
  draft: JournalDraft | undefined
  read: { isError: boolean; error: unknown; isFetching: boolean; refetch: () => unknown }
  guard: Guard
}

function Body({
  id,
  draft,
  read,
  books,
  entityId,
  canCreate,
  canApprove,
  guard,
  onClose,
  onCreated,
  clears,
}: BodyProps) {
  const navigate = useNavigate()
  const posted = draft?.status === 'posted' ? draft.entry : null
  useEffect(() => {
    if (!posted || !draft) return
    void navigate({
      to: '/finance/accounting/journals/{-$entryId}',
      params: { entryId: posted.id },
      search: { entity: draft.entityId },
      replace: true,
    })
  }, [posted, draft, navigate])
  const [today] = useState(() => lagosTodayIso())
  if (id && !draft) {
    if (!read.isError) return <JournalSheetSkeleton />
    if (isNotFound(read.error))
      return <EmptyState icon={BookOpenTextIcon}>{JOURNAL_COPY.notFound}</EmptyState>
    return (
      <LoadError
        message={JOURNAL_COPY.loadError}
        retrying={read.isFetching}
        onRetry={() => void read.refetch()}
      />
    )
  }
  if (posted) return <JournalSheetSkeleton />
  if (!draft && books && (books.state === 'not_started' || books.state === 'sent')) {
    return <BooksNotice books={books} />
  }
  if (draft && (draft.status !== 'draft' || !canCreate)) {
    return (
      <div className="flex flex-col gap-5">
        {draft.status === 'sent' && (
          <JournalWaiting draft={draft} onCancelled={() => void read.refetch()} />
        )}
        {draft.status === 'draft' && (
          <p className="text-muted-foreground text-sm">{JOURNAL_COPY.readOnly}</p>
        )}
        <JournalReadOnly draft={draft} />
      </div>
    )
  }
  if (!canCreate) return <p className="text-muted-foreground text-sm">{JOURNAL_COPY.noCreate}</p>
  return (
    <JournalEditor
      draft={draft ?? null}
      fresh={newJournal(entityId ?? '', today, draft ? undefined : clears)}
      clears={draft ? undefined : clears}
      today={today}
      startOn={
        books && books.entityId === (draft?.entityId ?? entityId) ? books.ledgerStartOn : null
      }
      pickCompany={!draft && !entityId}
      canApprove={canApprove}
      guard={guard}
      onClose={onClose}
      onCreated={onCreated}
    />
  )
}
