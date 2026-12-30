import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { periodLabel, type RemitStart, type WhtPeriodKey, whtAuthorityLabel } from '@vento/shared'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LandmarkIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { periodDomKey } from './focus-later'
import { RemitForm } from './remit-form'
import { keyInput, remitStartQuery } from './taxes-queries'
import { TAXES_COPY } from './taxes-words'

export type RemitSheetProps = {
  open: boolean
  periodKey: WhtPeriodKey | null
  /** Under the title until the sheet's read names it. */
  companyName: string | null
  onClose: () => void
}

/**
 * Where focus goes as the sheet closes: recorded, the card's heading (its Record button may be
 * gone); kept, back to Record remittance. The card is the month's: `key` holds the month.
 */
function backToCard(key: string, recorded: { current: boolean }) {
  return (event: Event) => {
    const heading = document.querySelector<HTMLElement>(`[data-period-heading="${key}"]`)
    const button = document.querySelector<HTMLElement>(`[data-remit="${key}"]`)
    const back =
      (recorded.current ? heading : (button ?? heading)) ??
      document.querySelector<HTMLElement>('main h1')
    if (!back) return
    event.preventDefault()
    back.focus()
  }
}

/**
 * Record remittance (no board: the pay sheet's pattern, plan §7): "Remit WHT to the NRS" ·
 * "December 2026 · Victoria Gardens Dev. Ltd", the figure first, then *Paid on*, *From account*
 * and the tax office's receipt reference, and **Record ₦892,000.00 remittance**. Full screen on
 * phones with the button stuck to the bottom. Closing with anything typed asks first.
 */
export function RemitSheet({ open, periodKey, companyName, onClose }: RemitSheetProps) {
  const guard: Guard = useRef(null)
  const recorded = useRef(false)
  const height = useVisualViewportHeight(open)
  const label = periodKey ? whtAuthorityLabel(periodKey.authority, periodKey.state) : ''
  const key = periodKey ? periodDomKey(periodKey.month, periodKey.entityId, periodKey.state) : ''
  if (!open) recorded.current = false
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      {open && periodKey && (
        <SheetFrame
          height={height}
          className="sm:w-[min(100vw,560px)]"
          title={`Remit WHT to the ${label}`}
          description={[periodLabel(`${periodKey.month}-01`), companyName]
            .filter(Boolean)
            .join(' · ')}
          lead={<LandmarkIcon aria-hidden className="size-5 text-muted-foreground" />}
          onOpenAutoFocus={(event) => {
            // The title first: the form moves to the reference on desktop once it's there.
            event.preventDefault()
            ;(event.currentTarget as HTMLElement)
              .querySelector<HTMLElement>('[data-slot="sheet-title"]')
              ?.focus()
          }}
          onCloseAutoFocus={backToCard(key, recorded)}
        >
          <Body
            periodKey={periodKey}
            guard={guard}
            onClose={onClose}
            onRecorded={() => {
              recorded.current = true
            }}
          />
        </SheetFrame>
      )}
    </Sheet>
  )
}

function Body({
  periodKey,
  guard,
  onClose,
  onRecorded,
}: {
  periodKey: WhtPeriodKey
  guard: Guard
  onClose: () => void
  onRecorded: () => void
}) {
  // The day the figure is for: the server's today until another day is picked.
  const [day, setDay] = useState<string | undefined>(undefined)
  // Once anything is typed the form stays, whatever the next read says: a refusal is then said
  // at Paid on, and nothing typed is lost.
  const [typed, setTyped] = useState(false)
  const start = useQuery(remitStartQuery({ ...keyInput(periodKey), paidOn: day }))
  const data = start.data
  if (start.isError && !data) {
    return (
      <div className="flex flex-col items-start gap-3">
        <p role="alert" className="text-[13px]">
          {TAXES_COPY.startError}
        </p>
        <Button
          variant="outline"
          onClick={() => void start.refetch()}
          disabled={start.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </div>
    )
  }
  if (!data) {
    return (
      <div aria-hidden className="flex flex-col gap-4">
        <Skeleton className="h-16 w-full" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[11rem_1fr]">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
        <Skeleton className="h-11 w-full" />
      </div>
    )
  }
  // Refused on opening: the words, not the form. Once something is typed, a refusal for another
  // day shows at the field instead, so nothing typed is lost.
  if (data.blocked && day === undefined && !typed) return <Blocked start={data} onClose={onClose} />
  if (data.accounts.length === 0) return <NoAccount company={data.companyName} />
  return (
    <RemitForm
      start={data}
      reading={start.isFetching}
      onDay={setDay}
      onTyped={setTyped}
      refresh={() => void start.refetch()}
      guard={guard}
      onClose={onClose}
      onRecorded={onRecorded}
    />
  )
}

/** A reversal waiting, books locked through today, nothing to remit: the words, not the form. */
function Blocked({ start, onClose }: { start: RemitStart; onClose: () => void }) {
  const access = useEffectiveAccess()
  const blocked = start.blocked
  if (!blocked) return null
  return (
    <div className="flex flex-col items-start gap-3 text-[13px] leading-relaxed">
      <p role="alert" className="text-pretty">
        {blocked.message}
      </p>
      <div className="flex flex-wrap gap-2">
        {blocked.requestId && access.approvals === true && (
          <Button asChild variant="outline" className="max-md:h-11">
            <Link to="/approvals" search={{ id: blocked.requestId }}>
              See the request
            </Link>
          </Button>
        )}
        <Button variant="ghost" onClick={onClose} className="max-md:h-11">
          Close
        </Button>
      </div>
    </div>
  )
}

function NoAccount({ company }: { company: string }) {
  const edits = can(useEffectiveAccess().permissions, 'finance', 'edit')
  return (
    <div className="flex flex-col items-start gap-3 text-[13px] leading-relaxed">
      <p role="alert" className="text-pretty">
        {company} has no NGN bank account to remit from.{' '}
        {edits
          ? 'Add one in Bank accounts.'
          : 'Ask someone in Finance who manages bank accounts to add one.'}
      </p>
      {edits && (
        <Button asChild variant="outline" className="max-md:h-11">
          <Link to="/finance/bank-accounts" search={(prev) => ({ entity: prev.entity })}>
            Open Bank accounts
          </Link>
        </Button>
      )}
    </div>
  )
}
