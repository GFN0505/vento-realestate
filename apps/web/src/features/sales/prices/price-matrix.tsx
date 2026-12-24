import type { PriceOverview } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { naira } from '@/features/projects/costs/money-words'
import {
  changeShown,
  chargeLine,
  columnDates,
  draftLine,
  PHASE_TONE,
  phaseLabel,
} from './price-words'

type Column = PriceOverview['columns'][number]

const th = 'px-3 py-2.5 text-left align-top font-semibold text-xs first:pl-4 last:pr-4'
const td = 'px-3 py-2.5 align-middle tabular-nums first:pl-4 last:pr-4'

/** A column's state: its phase, or for the draft whether it waits or was rejected. */
export function ColumnState({ column }: { column: Column }) {
  if (column.phase !== 'draft') {
    return <StatusBadge tone={PHASE_TONE[column.phase]}>{phaseLabel(column.phase)}</StatusBadge>
  }
  const line = draftLine(column)
  return line?.tone === 'amber' ? (
    <StatusBadge tone="amber">Waiting for approval</StatusBadge>
  ) : line?.tone === 'rose' ? (
    <StatusBadge tone="rose">Rejected</StatusBadge>
  ) : (
    <StatusBadge tone="slate">Draft</StatusBadge>
  )
}

function ColumnHead({
  columns,
  index,
  onOpen,
}: {
  columns: readonly Column[]
  index: number
  onOpen: (id: string) => void
}) {
  const column = columns[index]
  if (!column) return null
  return (
    <button
      type="button"
      onClick={() => onOpen(column.id)}
      className="flex flex-col items-start gap-1 rounded-sm text-left outline-hidden hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
    >
      <span className="font-semibold text-foreground text-sm">{column.name}</span>
      <span className="font-normal text-muted-foreground text-xs">
        {columnDates(columns, index)}
      </span>
      <ColumnState column={column} />
    </button>
  )
}

const price = (p: string | null) => (p ? naira(p) : '—')

/**
 * The price matrix (board PriceList): unit types down the side, the latest superseded, current,
 * scheduled and draft lists across, and the change on the last column; per-unit prices and each
 * list's charges below. A column opens its list.
 */
export function PriceMatrix({
  overview,
  onOpen,
}: {
  overview: PriceOverview
  onOpen: (id: string) => void
}) {
  const { columns, rows, unitPrices } = overview
  return (
    <div className="overflow-x-auto rounded-[10px] border bg-card">
      <table className="w-full min-w-[560px] text-sm">
        <caption className="sr-only">Prices by unit type and list</caption>
        <thead className="border-b bg-muted/40 text-muted-foreground">
          <tr>
            <th scope="col" className={th}>
              Unit type
            </th>
            <th scope="col" className={cn(th, 'text-right')}>
              Units
            </th>
            {columns.map((c, i) => (
              <th key={c.id} scope="col" className={th}>
                <ColumnHead columns={columns} index={i} onOpen={onOpen} />
              </th>
            ))}
            <th scope="col" className={cn(th, 'text-right')}>
              Change
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.type.id} className="border-b last:border-b-0">
              <th scope="row" className={cn(td, 'text-left font-medium')}>
                {row.type.name}
              </th>
              <td className={cn(td, 'text-right text-muted-foreground')}>{row.unitCount}</td>
              {row.prices.map((p, i) => (
                <td key={columns[i]?.id ?? i} className={cn(td, !p && 'text-muted-foreground')}>
                  {price(p)}
                </td>
              ))}
              <td className={cn(td, 'text-right font-semibold')}>{changeShown(row.change)}</td>
            </tr>
          ))}
          {unitPrices.map((u) => (
            <tr key={u.unit.id} className="border-b bg-muted/40 last:border-b-0">
              <th scope="row" className={cn(td, 'text-left font-normal')}>
                Unit {u.unit.number}
                <span className="block text-muted-foreground text-xs">Its own price</span>
              </th>
              <td className={td} />
              {u.prices.map((p, i) => (
                <td key={columns[i]?.id ?? i} className={cn(td, !p && 'text-muted-foreground')}>
                  {price(p)}
                </td>
              ))}
              <td className={td} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Phones: each list a card, its type prices and charges, newest last as on the matrix. */
export function PriceCards({
  overview,
  onOpen,
}: {
  overview: PriceOverview
  onOpen: (id: string) => void
}) {
  const { columns, rows, unitPrices } = overview
  return (
    <ul className="flex flex-col gap-3">
      {columns.map((column, i) => (
        <li key={column.id} className="flex flex-col gap-3 rounded-[10px] border bg-card p-4">
          <ColumnHead columns={columns} index={i} onOpen={onOpen} />
          <dl className="flex flex-col text-sm">
            {rows.map((row) => (
              <div
                key={row.type.id}
                className="flex justify-between gap-3 border-t py-2 first:border-t-0"
              >
                <dt className="min-w-0 truncate">{row.type.name}</dt>
                <dd className="tabular-nums">{price(row.prices[i] ?? null)}</dd>
              </div>
            ))}
            {unitPrices
              .filter((u) => u.prices[i])
              .map((u) => (
                <div key={u.unit.id} className="flex justify-between gap-3 border-t py-2">
                  <dt className="text-muted-foreground">Unit {u.unit.number}</dt>
                  <dd className="tabular-nums">{price(u.prices[i] ?? null)}</dd>
                </div>
              ))}
          </dl>
          <Charges column={column} />
        </li>
      ))}
    </ul>
  )
}

export function Charges({ column }: { column: Column }) {
  if (column.charges.length === 0) return null
  return (
    <ul
      aria-label={`Charges on ${column.name}`}
      className="flex flex-col gap-0.5 text-muted-foreground text-xs"
    >
      {column.charges.map((c) => (
        <li key={c.position}>{chargeLine(c)}</li>
      ))}
    </ul>
  )
}
