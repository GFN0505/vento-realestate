import { useQuery } from '@tanstack/react-query'
import { moneyText, type WorkedOut } from '@vento/shared'
import { TeamPagination } from '@vento/ui/team/pagination'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { Skeleton } from '@vento/ui/ui/skeleton'
import { LockIcon } from 'lucide-react'
import { useState } from 'react'
import { LoadError } from '@/features/contacts/contacts-states'
import { WORKED_OUT_PAGE_SIZE, workedOutQuery } from '../books-queries'
import { fromText } from './worked-out'

type Props = {
  entityId: string
  /** The line to show, or undefined (closed). */
  line: WorkedOut | undefined
  onClose: () => void
}

/** One worked-out line's detail (`?sheet=worked&kind=`): sale or vendor, project, amount. */
export function WorkedOutSheet({ entityId, line, onClose }: Props) {
  const [shown, setShown] = useState(line)
  if (line && line !== shown) setShown(line)
  return (
    <Sheet open={Boolean(line)} onOpenChange={(next) => !next && onClose()}>
      <SheetFrame
        title={shown ? `${shown.code} ${shown.accountName}` : ''}
        description={
          shown ? `Worked out from ${fromText(shown)}. These lines can’t be typed.` : undefined
        }
        lead={<LockIcon aria-hidden className="size-5 text-muted-foreground" />}
      >
        {shown && <Detail key={shown.kind} entityId={entityId} line={shown} />}
      </SheetFrame>
    </Sheet>
  )
}

function Detail({ entityId, line }: { entityId: string; line: WorkedOut }) {
  const [page, setPage] = useState(1)
  const rows = useQuery(workedOutQuery(entityId, line.kind, page))
  const data = rows.data
  return (
    <div className="flex flex-col gap-4">
      <p className="flex items-baseline justify-between gap-3 rounded-[10px] border px-3.5 py-3 text-sm">
        <span className="text-muted-foreground">Credit at the start</span>
        <span className="font-semibold tabular-nums">{moneyText(line.ngn, 'NGN')}</span>
      </p>
      {rows.isError && !data ? (
        <LoadError
          message="These lines couldn't load. Check your connection and try again."
          onRetry={() => void rows.refetch()}
          retrying={rows.isFetching}
        />
      ) : !data ? (
        <div aria-hidden className="flex flex-col gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      ) : (
        <ul aria-busy={rows.isFetching || undefined} className="divide-y rounded-[10px] border">
          {data.items.map((r, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: lines have no id; a page is fixed.
            <li key={`${page}-${i}`} className="flex items-start gap-3 px-3.5 py-2.5 text-sm">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{r.label}</span>
                {r.projectName && (
                  <span className="truncate text-muted-foreground text-xs">{r.projectName}</span>
                )}
              </span>
              <span className="flex shrink-0 flex-col items-end tabular-nums">
                <span className="font-medium">
                  {r.side === 'debit' ? '−' : ''}
                  {moneyText(r.ngn, 'NGN')}
                </span>
                {r.currency !== 'NGN' && (
                  <span className="text-muted-foreground text-xs">
                    {moneyText(r.amount, r.currency)}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data && (
        <TeamPagination
          page={page}
          pageSize={WORKED_OUT_PAGE_SIZE}
          total={data.total}
          onPage={setPage}
        />
      )}
    </div>
  )
}
