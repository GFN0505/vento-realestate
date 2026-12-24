import type { UnitListSort, UnitRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Checkbox } from '@vento/ui/ui/checkbox'
import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react'
import { naira } from '@/features/projects/costs/money-words'
import { UnitStatusBadge } from '../unit/unit-status-badge'
import { sqm } from './unit-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-4 last:pr-5'
const td = 'h-[56px] px-3 py-2 align-middle first:pl-4 last:pr-5'

export type Selection = {
  ids: ReadonlySet<string>
  toggle: (id: string) => void
  all: (on: boolean) => void
}

type Props = {
  rows: readonly UnitRow[]
  showProject: boolean
  sort: UnitListSort
  dir: 'asc' | 'desc'
  onSort: (sort: UnitListSort) => void
  onOpen: (id: string) => void
  /** Release and Hold back for a selection: absent without Sales edit. */
  selection?: Selection
}

function SortHeader({
  label,
  sort,
  props,
  className,
}: {
  label: string
  sort: UnitListSort
  props: Props
  className?: string
}) {
  const on = props.sort === sort
  const Arrow = props.dir === 'desc' ? ArrowDownIcon : ArrowUpIcon
  return (
    <th
      scope="col"
      aria-sort={on ? (props.dir === 'desc' ? 'descending' : 'ascending') : 'none'}
      className={cn(th, className)}
    >
      <button
        type="button"
        onClick={() => props.onSort(sort)}
        className="inline-flex items-center gap-1 rounded-sm uppercase outline-hidden hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
      >
        {label}
        {on && <Arrow aria-hidden className="size-3" />}
      </button>
    </th>
  )
}

/**
 * The Units list (board Units, slice 1 columns): Unit (type · size under it) · Project (under All
 * projects) · Block · Price · Status. A row opens the unit sheet; with Sales edit, rows can be
 * picked for Release or Hold back. Buyer · plan and Paid arrive with slice 3 and payments.
 */
export function UnitsTable(props: Props) {
  const { rows, showProject, onOpen, selection } = props
  const allOn =
    selection !== undefined && rows.length > 0 && rows.every((r) => selection.ids.has(r.id))
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[560px] text-sm">
        <caption className="sr-only">Units</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            {selection && (
              <th scope="col" className={cn(th, 'w-10')}>
                <Checkbox
                  aria-label="Select all units on this page"
                  checked={allOn}
                  onCheckedChange={(on) => selection.all(on === true)}
                />
              </th>
            )}
            <SortHeader label="Unit" sort="number" props={props} />
            {showProject && (
              <th scope="col" className={th}>
                Project
              </th>
            )}
            <th scope="col" className={th}>
              Block
            </th>
            <SortHeader label="Price" sort="price" props={props} className="text-right" />
            <SortHeader label="Status" sort="status" props={props} />
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.id}
              onClick={() => onOpen(row.id)}
              className={cn(
                'cursor-pointer border-b last:border-b-0 hover:bg-muted/40',
                row.archivedAt && 'opacity-70',
              )}
            >
              {selection && (
                <td className={td}>
                  <Checkbox
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`Select ${row.number}`}
                    checked={selection.ids.has(row.id)}
                    onCheckedChange={() => selection.toggle(row.id)}
                  />
                </td>
              )}
              <td className={td}>
                <button
                  type="button"
                  data-unit-id={row.id}
                  onClick={(e) => {
                    e.stopPropagation()
                    onOpen(row.id)
                  }}
                  className="rounded-sm font-semibold outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {row.number}
                </button>
                <span className="block truncate text-muted-foreground text-xs">
                  {row.type.name} · {sqm(row.sizeSqm)}
                </span>
              </td>
              {showProject && <td className={cn(td, 'truncate')}>{row.project.name}</td>}
              <td className={cn(td, 'text-muted-foreground')}>{row.area?.name ?? '—'}</td>
              <td
                className={cn(
                  td,
                  'text-right tabular-nums',
                  !row.listPrice && 'text-muted-foreground',
                )}
              >
                {row.listPrice ? naira(row.listPrice) : 'No price'}
              </td>
              <td className={td}>
                {row.archivedAt ? (
                  <span className="text-muted-foreground text-xs">Archived</span>
                ) : (
                  <UnitStatusBadge unit={row} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Phones: one card per unit, the same facts, with its tick when picking is on. */
export function UnitsCards({ rows, showProject, onOpen, selection }: Props) {
  return (
    <ul className="flex flex-col overflow-hidden rounded-lg border bg-card">
      {rows.map((row) => (
        <li key={row.id} className="flex items-center gap-3 border-b px-4 last:border-b-0">
          {selection && (
            <Checkbox
              aria-label={`Select ${row.number}`}
              checked={selection.ids.has(row.id)}
              onCheckedChange={() => selection.toggle(row.id)}
              className="size-5"
            />
          )}
          <button
            type="button"
            data-unit-id={row.id}
            onClick={() => onOpen(row.id)}
            className="flex min-h-16 min-w-0 flex-1 items-center justify-between gap-3 py-2.5 text-left outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="flex min-w-0 flex-col">
              <span className="font-semibold text-sm">{row.number}</span>
              <span className="truncate text-muted-foreground text-xs">
                {[
                  row.type.name,
                  sqm(row.sizeSqm),
                  row.area?.name,
                  showProject ? row.project.name : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
              {row.archivedAt ? (
                <span className="text-muted-foreground text-xs">Archived</span>
              ) : (
                <UnitStatusBadge unit={row} />
              )}
              <span
                className={cn('text-xs tabular-nums', !row.listPrice && 'text-muted-foreground')}
              >
                {row.listPrice ? naira(row.listPrice) : 'No price'}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
