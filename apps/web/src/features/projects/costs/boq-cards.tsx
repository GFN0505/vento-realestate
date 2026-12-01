import { type BoqItemRow, type BoqSummary, PHASE_LABELS } from '@vento/shared'
import { ChevronRightIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { itemDetails, workingLine } from './boq-words'
import { naira } from './money-words'
import { RateNews } from './rate-cell'

type Props = {
  items: readonly BoqItemRow[]
  summary: BoqSummary
  onOpen: ((id: string) => void) | null
  onIntent: () => void
}

/**
 * Phones (plan §9): one card per item under its phase's heading and total: the description,
 * "18,400 bag × ₦8,600" and the amount, then the material's latest price. A tap opens it.
 */
export function BoqCards({ items, summary, onOpen, onIntent }: Props) {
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
            <ul className="flex flex-col gap-2">
              {group.items.map((item) => (
                <li key={item.id}>
                  <Card item={item} onOpen={onOpen} onIntent={onIntent} />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </div>
  )
}

function Card({
  item,
  onOpen,
  onIntent,
}: { item: BoqItemRow } & Pick<Props, 'onOpen' | 'onIntent'>) {
  const details = itemDetails(item)
  const body: ReactNode = (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 font-semibold text-sm">{item.description}</span>
        <span className="shrink-0 font-semibold text-sm tabular-nums">{naira(item.amount)}</span>
      </span>
      <span className="text-muted-foreground text-xs tabular-nums">{workingLine(item)}</span>
      {details && <span className="truncate text-muted-foreground text-xs">{details}</span>}
      <RateNews item={item} className="text-xs" />
    </span>
  )
  const box = 'flex w-full items-center gap-3 rounded-xl border bg-card px-3.5 py-3 text-left'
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
