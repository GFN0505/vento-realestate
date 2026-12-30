import { Decimal, type WhtPeriod } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { Clock3Icon, EllipsisIcon, FileSpreadsheetIcon, TriangleAlertIcon } from 'lucide-react'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { periodDomKey } from './focus-later'
import { PeriodPayments } from './period-payments'
import { preloadRemit } from './remit-lazy'
import { RemittanceRow } from './remittance-row'
import { keyInput } from './taxes-queries'
import { periodToken, type TaxesSearch } from './taxes-search'
import {
  DUE_TONE,
  dueBadgeText,
  missingRuleText,
  partRemittedText,
  periodCounts,
  periodFigure,
  periodTitle,
  TAXES_COPY,
} from './taxes-words'
import { useScheduleExport } from './use-schedule-export'
import { useTaxesAddress } from './use-taxes-address'

const textLink =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-link text-[13px] underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

type Props = {
  period: WhtPeriod
  search: TaxesSearch
  canSeeBooks: boolean
}

/**
 * One tax office's WHT for the month (board Finance's Taxes card): "WHT to NRS" · "₦892,000.00" ·
 * "2 payments · 2 vendors" and its due badge ("Due in 5 days" amber, "3 days overdue" rose,
 * "Remitted 15 Jan 2027" emerald). **Record remittance** while anything is left; ⋯ **Export
 * schedule**; **Show payments**. Its remittances and their credit notes under it.
 */
export function PeriodCard({ period: p, search, canSeeBooks }: Props) {
  const address = useTaxesAddress()
  const online = useOnline()
  const exporter = useScheduleExport()
  const token = periodToken(p.key)
  // Ids and hooks from the month and period, DOM-safe ("Akwa Ibom" has a space).
  const key = periodDomKey(p.key.month, p.key.entityId, p.key.state)
  const headingId = `period-${key}`
  const paymentsId = `payments-${key}`
  const open = search.payments === token
  const left = new Decimal(p.left).gt(0)
  const recordable = p.can.remit && left
  const missing = missingRuleText(p)
  const part = partRemittedText(p)
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h3
            id={headingId}
            tabIndex={-1}
            data-period-heading={key}
            className="w-fit rounded-sm font-semibold text-[13px] text-muted-foreground outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            {periodTitle(p)}
          </h3>
          <p className="font-heading font-semibold text-2xl tabular-nums tracking-[-0.02em]">
            {periodFigure(p)}
          </p>
          <p className="text-[13px] text-muted-foreground tabular-nums">{periodCounts(p)}</p>
        </div>
        <StatusBadge tone={DUE_TONE[p.state]}>{dueBadgeText(p)}</StatusBadge>
      </div>
      {(missing || part || p.reversalsWaiting > 0) && (
        <div className="flex flex-col gap-1 text-[13px]">
          {part && (
            <p className="tabular-nums">
              <span className="block font-medium">{part.lead}</span>
              <span className="block text-muted-foreground">{part.why}</span>
            </p>
          )}
          {missing && (
            <p className="flex items-start gap-1.5 text-status-amber-fg">
              <TriangleAlertIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              {missing}
            </p>
          )}
          {p.reversalsWaiting > 0 && (
            <p className="flex items-start gap-1.5 text-status-amber-fg">
              <Clock3Icon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
              {p.reversalsWaiting === 1
                ? 'A payment reversal is waiting for approval. Decide it before remitting.'
                : `${p.reversalsWaiting} payment reversals are waiting for approval. Decide them before remitting.`}
            </p>
          )}
        </div>
      )}
      {/* One row on phones too: Record takes the room, the rest keep their size. */}
      <div className="flex flex-nowrap items-center gap-2">
        {recordable && (
          <Button
            data-remit={key}
            onClick={() => address.openRemit(token)}
            onPointerEnter={preloadRemit}
            onFocus={preloadRemit}
            className="min-w-0 max-md:h-11 max-sm:flex-1"
          >
            <span className="truncate">{TAXES_COPY.record}</span>
          </Button>
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? paymentsId : undefined}
          onClick={() => address.togglePayments(token, !open)}
          className={cn(textLink, 'shrink-0 px-1', !recordable && '-ml-1')}
        >
          {open ? TAXES_COPY.hidePayments : TAXES_COPY.showPayments}
        </button>
        {p.can.export && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`More actions for ${periodTitle(p)}`}
              className={cn(menuTrigger, 'ml-auto shrink-0 max-md:size-11')}
            >
              <EllipsisIcon aria-hidden className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-48">
              <DropdownMenuItem
                disabled={exporter.isPending || !online}
                onSelect={() => exporter.mutate(keyInput(p.key))}
                className="max-md:min-h-11"
              >
                <FileSpreadsheetIcon aria-hidden />
                {TAXES_COPY.export}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      {open && (
        <PeriodPayments
          id={paymentsId}
          periodKey={p.key}
          filter={search.filter}
          page={search.page ?? 1}
          onFilter={address.paymentsFilter}
          onPage={address.paymentsPage}
        />
      )}
      {p.remittances.length > 0 && (
        <ul aria-label="Remittances" className="flex flex-col divide-y border-t pt-3">
          {p.remittances.map((r) => (
            <RemittanceRow
              key={r.id}
              remittance={r}
              entityId={p.key.entityId}
              canEmail={p.can.email}
              canReverse={p.can.reverse}
              canSeeBooks={canSeeBooks}
              notesOpen={search.notes === r.id}
              onToggleNotes={(next) => address.toggleNotes(r.id, next)}
              onReverse={() => address.openReverse(r.id)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
