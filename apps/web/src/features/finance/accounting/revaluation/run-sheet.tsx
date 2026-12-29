import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { HistoryIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { rateText } from '../fx/fx-words'
import { BalanceCards } from './balance-cards'
import { revaluationRunQuery } from './revaluation-queries'
import {
  openEntryText,
  REVALUATION_COPY,
  runDateText,
  runMovedText,
  runPostedText,
} from './revaluation-words'

type Props = { open: boolean; runId: string | undefined; onClose: () => void }

const LINK =
  'inline-flex min-h-11 items-center rounded-sm font-semibold text-[13px] text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-8'

/**
 * A posted run's stored inputs, read-only (plan §7, decision 0078): every balance it looked at,
 * with the balance, carrying naira, rate, new naira and difference it posted. Never changes.
 */
export function RunSheet({ open, runId, onClose }: Props) {
  const run = useQuery({ ...revaluationRunQuery(runId ?? ''), enabled: open && Boolean(runId) })
  const r = run.data
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetFrame
        title={r ? `Revaluation ${r.number}` : 'Revaluation'}
        description={r ? `${r.companyName} · ${runDateText(r)}` : 'Loading'}
        lead={<HistoryIcon aria-hidden className="size-5 text-muted-foreground" />}
        footer={
          <div className="flex justify-end">
            <Button variant="ghost" onClick={onClose} className="max-md:h-11">
              Done
            </Button>
          </div>
        }
      >
        {run.isError && !r ? (
          <LoadError
            message={REVALUATION_COPY.runError}
            onRetry={() => void run.refetch()}
            retrying={run.isFetching}
          />
        ) : !r ? (
          <div aria-hidden className="flex flex-col gap-3">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-4 w-40" />
            <Skeleton className="h-32 w-full rounded-lg" />
          </div>
        ) : (
          <div className="flex flex-col gap-4 text-[13px]">
            <div className="flex flex-col gap-1 tabular-nums">
              <p className="text-muted-foreground">{runPostedText(r)}</p>
              <p className="font-medium">{runMovedText(r)}</p>
              {r.rates.map((x) => (
                <p key={x.id} className="text-muted-foreground">
                  <span className="font-medium text-foreground">{x.currency}</span>{' '}
                  {rateText(x.rate)} · {x.label}
                </p>
              ))}
              <Link
                to="/finance/accounting/journals/{-$entryId}"
                params={{ entryId: r.entryId }}
                search={{ entity: r.entityId }}
                className={LINK}
              >
                {openEntryText(r.number)}
              </Link>
            </div>
            <div className="overflow-hidden rounded-lg border">
              <BalanceCards units={r.units} label="Balances looked at" />
            </div>
          </div>
        )}
      </SheetFrame>
    </Sheet>
  )
}
