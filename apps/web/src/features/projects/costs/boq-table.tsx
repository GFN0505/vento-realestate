import {
  type BoqItemRow,
  type BoqPendingChange,
  type BoqSummary,
  PHASE_LABELS,
} from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Fragment } from 'react'
import { itemDetails, quantityText, usedText } from './boq-words'
import { itemCount } from './costs-words'
import { naira } from './money-words'
import type { PendingGroups } from './pending-groups'
import { PendingStrip } from './pending-strip'
import { RateNews } from './rate-cell'
import { WaitingLine } from './waiting-line'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'px-3 py-2.5 align-top first:pl-5 last:pr-5'

type Props = {
  items: readonly BoqItemRow[]
  summary: BoqSummary
  /** Changes waiting for approval (decision 0038): on their rows, or in their phase's strip. */
  pending: PendingGroups
  projectId: string
  /** Opens an item's sheet; null for someone who can only read the BoQ. */
  onOpen: ((id: string) => void) | null
  onIntent: () => void
}

/**
 * The BoQ (board ProjectDetail, BoQ table): Item (description, then specification, ref, area and
 * material) · Unit · Qty · Rate (with the material's latest price) · Amount, in phase order with
 * a header row per phase and its total. The whole row opens the item; its description is the
 * keyboard target.
 */
export function BoqTable({ items, summary, pending, projectId, onOpen, onIntent }: Props) {
  // *Used* (slice 4): only where purchasing sends it.
  const used = items.some((i) => i.used !== null)
  const span = used ? 6 : 5
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Bill of quantities</caption>
        <colgroup>
          <col />
          {/* Amount fits a phase total to the ₦100bn (UI re-check N1); Unit and Qty give way. */}
          <col className="w-16" />
          <col className="w-24" />
          <col className="w-[22%]" />
          {used && <col className="w-[18%] max-2xl:collapse" />}
          <col className="w-40" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Item
            </th>
            <th scope="col" className={th}>
              Unit
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Qty
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Rate
            </th>
            {used && (
              <th scope="col" className={cn(th, 'text-right')}>
                Used
              </th>
            )}
            <th scope="col" className={cn(th, 'text-right')}>
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((item, i) => {
            const phase = summary.phases.find((p) => p.phaseId === item.phaseId)
            const starts = i === 0 || items[i - 1]?.phaseId !== item.phaseId
            const strip = starts ? pending.byPhase.get(item.phaseId) : undefined
            return (
              <Fragment key={item.id}>
                {starts && phase && (
                  <tr className="border-b bg-muted/40">
                    <th
                      scope="rowgroup"
                      colSpan={span - 1}
                      className={cn(td, 'text-left font-semibold')}
                    >
                      {PHASE_LABELS[phase.phase]}
                      <span className="font-normal text-muted-foreground">
                        {' '}
                        · {itemCount(phase.itemCount)}
                      </span>
                    </th>
                    <td className={cn(td, 'pr-5 text-right font-semibold tabular-nums')}>
                      {naira(phase.budget)}
                    </td>
                  </tr>
                )}
                {strip && (
                  <tr className="border-b">
                    <td colSpan={span} className="px-5 py-2.5">
                      <PendingStrip changes={strip} projectId={projectId} />
                    </td>
                  </tr>
                )}
                <Row
                  item={item}
                  used={used}
                  waiting={pending.byItem.get(item.id)}
                  projectId={projectId}
                  onOpen={onOpen}
                  onIntent={onIntent}
                />
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function Row({
  item,
  used,
  waiting,
  projectId,
  onOpen,
  onIntent,
}: {
  item: BoqItemRow
  used: boolean
  waiting: BoqPendingChange | undefined
  projectId: string
  onOpen: Props['onOpen']
  onIntent: () => void
}) {
  const details = itemDetails(item)
  return (
    <>
      <tr
        onClick={onOpen ? () => onOpen(item.id) : undefined}
        onPointerEnter={onOpen ? onIntent : undefined}
        className={cn(
          waiting ? 'bg-status-amber-bg/40' : 'border-b last:border-b-0',
          onOpen && 'cursor-pointer transition-colors hover:bg-muted/50',
        )}
      >
        <td className={td}>
          <span className="flex min-w-0 flex-col">
            {onOpen ? (
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation()
                  onOpen(item.id)
                }}
                onFocus={onIntent}
                className="w-fit max-w-full rounded-sm text-left font-medium outline-hidden hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                {item.description}
              </button>
            ) : (
              <span className="font-medium">{item.description}</span>
            )}
            {details && <span className="text-muted-foreground text-xs">{details}</span>}
            {/* Below 1536 px the Used column steps aside; its words sit under the item. */}
            {item.used && (
              <span className="text-muted-foreground text-xs tabular-nums 2xl:hidden">
                Used {usedText(item)}
              </span>
            )}
          </span>
        </td>
        <td className={cn(td, 'text-muted-foreground')}>{item.unit}</td>
        <td className={cn(td, 'text-right tabular-nums')}>{quantityText(item.quantity)}</td>
        <td className={cn(td, 'text-right tabular-nums')}>
          {naira(item.rate)}
          <RateNews item={item} />
        </td>
        {used && (
          <td className={cn(td, 'text-right text-muted-foreground tabular-nums')}>
            {usedText(item) ?? '—'}
          </td>
        )}
        <td className={cn(td, 'pr-5 text-right font-semibold tabular-nums')}>
          {naira(item.amount)}
        </td>
      </tr>
      {/* The full width under the row, so the note and Cancel request don't wrap in one cell. */}
      {waiting && (
        <tr className="border-b bg-status-amber-bg/40 last:border-b-0">
          <td colSpan={used ? 6 : 5} className="px-5 pt-0 pb-2.5">
            <WaitingLine
              change={waiting}
              projectId={projectId}
              item={item.description}
              className="mt-0"
            />
          </td>
        </tr>
      )}
    </>
  )
}
