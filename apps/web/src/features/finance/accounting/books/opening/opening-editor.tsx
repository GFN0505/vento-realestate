import type { OpeningRound } from '@vento/shared'
import { PageHeader } from '@vento/ui/components/page-header'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { toastApiError } from '@vento/ui/lib/api-errors'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon } from 'lucide-react'
import { useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { ReadOnlyNote } from '@/features/settings/read-only-note'
import { canEditBooks } from '../../accounting-nav'
import { balanceChip, OPENING_COPY, openingTitle, totalsText } from '../opening-words'
import { useAdjust } from '../use-adjust'
import { LazyTbImport } from './import/tb-import-lazy'
import type { Skipped } from './import/tb-words'
import { LineSheet } from './line-sheet'
import { OpeningFooter } from './opening-footer'
import { OpeningNotices } from './opening-notices'
import type { OpeningSearch } from './opening-search'
import { SendOpenings } from './send-openings'
import { TypedSection } from './typed-section'
import { useLineRemoval } from './use-line-removal'
import { useOpeningActions } from './use-opening-actions'
import { useOpeningAddress } from './use-opening-address'
import { WorkedOutSection } from './worked-out'
import { WorkedOutSheet } from './worked-out-sheet'

/** The old books' own figures for the worked-out accounts, per round, kept while the tab is open. */
const oldBooksByRound = new Map<string, Map<string, string>>()

type Props = { r: OpeningRound; companyName: string; search: OpeningSearch }

export function OpeningEditor({ r, companyName, search }: Props) {
  const canEdit = canEditBooks(useEffectiveAccess())
  const editable = canEdit && r.status === 'draft'
  const phone = useMediaQuery(PHONE_QUERY)
  const actions = useOpeningActions(r.entityId)
  const removal = useLineRemoval(actions)
  const address = useOpeningAddress()
  const adjust = useAdjust(r.entityId)
  const [sending, setSending] = useState(false)
  const [balancing, setBalancing] = useState(false)
  const [oldBooks, setOldBooks] = useState(() => oldBooksByRound.get(r.id) ?? new Map())
  const keepSkipped = (skipped: Skipped[]) => {
    const map = new Map(skipped.map((s) => [s.code, s.ngn]))
    oldBooksByRound.set(r.id, map)
    setOldBooks(map)
  }
  const balance = async () => {
    setBalancing(true)
    try {
      await actions.balance()
    } catch (error) {
      toastApiError(error)
    } finally {
      setBalancing(false)
    }
  }
  const lineTarget =
    !editable || search.sheet !== 'line'
      ? undefined
      : search.line
        ? r.typed.find((l) => l.id === search.line)
        : 'add'
  const worked =
    search.sheet === 'worked' ? r.workedOut.find((w) => w.kind === search.kind) : undefined

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={openingTitle(r)}
        badge={
          r.status === 'draft' && (r.typed.length > 0 || r.workedOut.length > 0) ? (
            <StatusBadge tone={r.balanced ? 'emerald' : 'amber'}>{balanceChip(r)}</StatusBadge>
          ) : null
        }
        description={companyName}
        actions={
          r.canAdjust && (
            <Button
              onClick={() => void adjust.adjust()}
              disabled={adjust.pending}
              className="max-md:h-11"
            >
              {adjust.pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
              {OPENING_COPY.adjust}
            </Button>
          )
        }
      />
      {!canEdit && <ReadOnlyNote>{OPENING_COPY.readOnly}</ReadOnlyNote>}
      <OpeningNotices r={r} />
      {r.round === 1 && (
        <WorkedOutSection
          lines={r.workedOut}
          startOn={r.startOn}
          oldBooks={oldBooks}
          onOpen={address.worked}
        />
      )}
      <TypedSection
        r={r}
        editable={editable}
        phone={phone}
        removal={removal}
        onAdd={address.addLine}
        onImport={address.importTb}
        onEdit={(l) => address.editLine(l.id)}
      />
      {/* On phones the foot keeps one line; the totals stay here. */}
      {editable && phone && (r.typed.length > 0 || r.workedOut.length > 0) && (
        <p className="text-muted-foreground text-[13px] tabular-nums">{totalsText(r)}</p>
      )}
      {/* A phone with nothing typed yet: the empty state holds the next step, no foot. */}
      {editable && !(phone && r.typed.length === 0 && r.workedOut.length === 0) && (
        <OpeningFooter
          r={r}
          balancing={balancing}
          onBalance={() => void balance()}
          onSend={() => setSending(true)}
        />
      )}
      <LineSheet
        entityId={r.entityId}
        startOn={r.startOn}
        target={lineTarget}
        actions={actions}
        onClose={address.close}
        adjusting={r.round > 1}
      />
      <LazyTbImport
        open={editable && search.sheet === 'import'}
        onClose={address.close}
        companyName={companyName}
        startOn={r.startOn}
        replacing={r.typed.length}
        actions={actions}
        onImported={keepSkipped}
      />
      <WorkedOutSheet entityId={r.entityId} line={worked} onClose={address.close} />
      {editable && (
        <SendOpenings
          r={r}
          companyName={companyName}
          open={sending}
          onOpenChange={setSending}
          actions={actions}
        />
      )}
      <p role="status" className="sr-only">
        {removal.said}
      </p>
    </div>
  )
}
