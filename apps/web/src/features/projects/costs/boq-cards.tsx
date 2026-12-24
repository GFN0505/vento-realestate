import {
  type BoqItemRow,
  type BoqPendingChange,
  type BoqSummary,
  PHASE_LABELS,
} from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { ChevronRightIcon, Clock3Icon } from 'lucide-react'
import type { ReactNode } from 'react'
import { itemDetails, usedText, workingLine } from './boq-words'
import { editLine, itemWaitingLine } from './budget-change-words'
import { naira } from './money-words'
import type { PendingGroups } from './pending-groups'
import { CancelRequest } from './pending-parts'
import { PendingStrip } from './pending-strip'
import { RateNews } from './rate-cell'

type Props = {
  items: readonly BoqItemRow[]
  summary: BoqSummary
  pending: PendingGroups
  projectId: string
  onOpen: ((id: string) => void) | null
  onIntent: () => void
}

/**
 * Phones (plan §9): one card per item under its phase's heading and total: the description,
 * "18,400 bag × ₦8,600" and the amount, then the material's latest price. A tap opens it.
 */
export function BoqCards({ items, summary, pending, projectId, onOpen, onIntent }: Props) {
  const groups: { phaseId: string; items: BoqItemRow[] }[] = []
  for (const item of items) {
    const last = groups.at(-1)
    if (last?.phaseId === item.phaseId) last.items.push(item)
    else groups.push({ phaseId: item.phaseId, items: [item] })
  }
  return (
    <div className="flex flex-col gap-4">
      {groups.map((group) => {
        const phase = summary.phases.find((p) => p.phaseId === group.phaseId)
        const name = phase ? PHASE_LABELS[phase.phase] : ''
        return (
          <section key={group.phaseId} aria-label={name} className="flex flex-col gap-2">
            {/* The total lines up with the cards' amounts (their padding, and the chevron). */}
            {phase && (
              <h3
                className={cn(
                  'flex justify-between gap-3 pl-1 font-semibold text-sm',
                  onOpen ? 'pr-10' : 'pr-3.5',
                )}
              >
                <span>{name}</span>
                <span className="tabular-nums">{naira(phase.budget)}</span>
              </h3>
            )}
            <PendingStrip
              changes={pending.byPhase.get(group.phaseId) ?? []}
              projectId={projectId}
            />
            <ul className="flex flex-col gap-2">
              {group.items.map((item) => {
                const waiting = pending.byItem.get(item.id)
                return (
                  <li key={item.id} className="flex flex-col gap-1.5">
                    <Card item={item} waiting={waiting} onOpen={onOpen} onIntent={onIntent} />
                    {/* Its own button, never inside the card's (one control each). */}
                    {waiting?.mine && (
                      <CancelRequest
                        requestId={waiting.requestId}
                        projectId={projectId}
                        label={`Cancel request for ${item.description}`}
                        className="self-end"
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function Card({
  item,
  waiting,
  onOpen,
  onIntent,
}: { item: BoqItemRow; waiting: BoqPendingChange | undefined } & Pick<
  Props,
  'onOpen' | 'onIntent'
>) {
  const details = itemDetails(item)
  const body: ReactNode = (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 font-semibold text-sm">{item.description}</span>
        <span className="shrink-0 font-semibold text-sm tabular-nums">{naira(item.amount)}</span>
      </span>
      <span className="text-muted-foreground text-xs tabular-nums">{workingLine(item)}</span>
      {item.used && (
        <span className="text-muted-foreground text-xs tabular-nums">Used {usedText(item)}</span>
      )}
      {details && <span className="truncate text-muted-foreground text-xs">{details}</span>}
      <RateNews item={item} className="text-xs" />
      {waiting && (
        <span className="inline-flex items-start gap-1.5 font-semibold text-status-amber-fg text-xs">
          <Clock3Icon aria-hidden className="mt-px size-3.5 shrink-0" />
          {itemWaitingLine(waiting)}
        </span>
      )}
      {waiting?.line && <span className="text-xs tabular-nums">{editLine(waiting)}</span>}
    </span>
  )
  const box = cn(
    'flex w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left',
    waiting && 'border-status-amber-border',
  )
  if (!onOpen) return <div className={box}>{body}</div>
  return (
    <button
      type="button"
      onClick={() => onOpen(item.id)}
      onPointerDown={onIntent}
      className={`${box} outline-hidden transition-colors active:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring`}
    >
      {body}
      <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}
