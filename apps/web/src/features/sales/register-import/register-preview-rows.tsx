import { type Currency, dueDateText, moneyText, type RegisterRow } from '@vento/shared'
import { Fragment } from 'react'
import { StatusBadge, type StatusTone } from '@/components/status-badge'
import { cn } from '@/lib/utils'
import { BuyerCell } from './buyer-cell'
import { type Area, hasFixes, RowFixes } from './register-fixes'
import type { RegisterFixes } from './use-register-fixes'

type Props = { rows: readonly RegisterRow[]; areas: readonly Area[]; fixes: RegisterFixes }

/** "Ready", "Needs fixing", "Skipped": in words and colour. */
function badge(row: RegisterRow): { tone: StatusTone; label: string } {
  if (row.status === 'needs_fix') return { tone: 'amber', label: 'Needs fixing' }
  if (row.status === 'skipped') return { tone: 'slate', label: 'Skipped' }
  return { tone: 'emerald', label: 'Ready' }
}

/** "Terrace 4-bed (new type) · Block A · 220 m² · already in Vento Real Estate". */
function unitLine(row: RegisterRow): string {
  const u = row.unit
  return [
    u.typeName && `${u.typeName}${u.newType ? ' (new type)' : ''}`,
    u.blockName,
    u.sizeSqm && `${u.sizeSqm} m²`,
    u.existing && 'already in Vento Real Estate',
  ]
    .filter(Boolean)
    .join(' · ')
}

/** "24 months · deposit ₦25,500,000.00". */
function planLine(row: RegisterRow): string {
  const s = row.sale
  if (!s) return ''
  return `${s.planName} · deposit ${moneyText(s.depositAmount, s.currency as Currency)}`
}

function UnitCell({ row }: { row: RegisterRow }) {
  return (
    <div className="flex min-w-0 flex-col">
      <span className="font-medium">{row.unit.number ?? '—'}</span>
      <span className="text-muted-foreground text-xs">{unitLine(row)}</span>
    </div>
  )
}

function SaleCell({ row }: { row: RegisterRow }) {
  const s = row.sale
  if (!s) return <span className="text-muted-foreground">—</span>
  return (
    <div className="flex flex-col">
      <span className="font-medium tabular-nums">
        {moneyText(s.contractPrice, s.currency as Currency)}
      </span>
      <span className="text-muted-foreground text-xs">{planLine(row)}</span>
      <span className="text-muted-foreground text-xs">Sold {dueDateText(s.subscribedOn)}</span>
    </div>
  )
}

function PaidCell({ row }: { row: RegisterRow }) {
  const o = row.opening
  if (!o) return <span className="text-muted-foreground">—</span>
  return (
    <div className="flex flex-col">
      <span className="font-medium tabular-nums">
        {moneyText(o.amount, o.currency as Currency)}
      </span>
      <span className="text-muted-foreground text-xs">as at {dueDateText(o.asAt)}</span>
    </div>
  )
}

const th =
  'h-10 px-3 text-left align-middle font-semibold text-muted-foreground text-xs uppercase tracking-[0.04em] first:pl-4 last:pr-4'
const td = 'px-3 py-2 align-top first:pl-4 last:pr-4'
const heading =
  'outline-hidden focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-solid'

/** Desktop: Row · Unit · Buyer · Sale · Paid to date · Status, the fixes under a row. */
export function RegisterTable({ rows, areas, fixes }: Props) {
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[52rem] text-sm">
        <caption className="sr-only">Rows in the file</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={cn(th, 'w-12')}>
              Row
            </th>
            <th scope="col" className={cn(th, 'min-w-36')}>
              Unit
            </th>
            <th scope="col" className={cn(th, 'min-w-48')}>
              Buyer
            </th>
            <th scope="col" className={cn(th, 'min-w-48')}>
              Sale
            </th>
            <th scope="col" className={cn(th, 'w-36')}>
              Paid to date
            </th>
            <th scope="col" className={cn(th, 'w-32 whitespace-nowrap')}>
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const b = badge(row)
            return (
              <Fragment key={row.rowNumber}>
                <tr
                  data-import-row={row.rowNumber}
                  data-needs-fix={row.status === 'needs_fix' || undefined}
                  className="border-t"
                >
                  <th
                    scope="row"
                    tabIndex={-1}
                    data-row-heading
                    className={cn(
                      td,
                      heading,
                      'text-left font-normal text-muted-foreground tabular-nums',
                    )}
                  >
                    {row.rowNumber}
                  </th>
                  <td className={td}>
                    <UnitCell row={row} />
                  </td>
                  <td className={td}>
                    <BuyerCell row={row} fixes={fixes} />
                  </td>
                  <td className={td}>
                    <SaleCell row={row} />
                  </td>
                  <td className={td}>
                    <PaidCell row={row} />
                  </td>
                  <td className={cn(td, 'whitespace-nowrap')}>
                    <StatusBadge tone={b.tone}>{b.label}</StatusBadge>
                  </td>
                </tr>
                {hasFixes(row, fixes.kept.has(row.rowNumber)) && (
                  <tr data-import-fixes={row.rowNumber}>
                    <td />
                    <td colSpan={5} className="px-3 pb-3 last:pr-4">
                      <RowFixes row={row} areas={areas} fixes={fixes} />
                    </td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Phones: one card per row, its problem and fixes under the facts. */
export function RegisterCards({ rows, areas, fixes }: Props) {
  return (
    <ul aria-label="Rows in the file" className="flex flex-col gap-2">
      {rows.map((row) => {
        const b = badge(row)
        return (
          <li
            key={row.rowNumber}
            data-import-row={row.rowNumber}
            data-needs-fix={row.status === 'needs_fix' || undefined}
            className="flex flex-col gap-2 rounded-xl border bg-card px-3.5 py-3 text-sm"
          >
            <div className="flex items-start justify-between gap-2">
              <span
                tabIndex={-1}
                data-row-heading
                className={cn(heading, 'rounded-sm text-muted-foreground tabular-nums')}
              >
                Row {row.rowNumber}
              </span>
              <StatusBadge tone={b.tone}>{b.label}</StatusBadge>
            </div>
            <UnitCell row={row} />
            <BuyerCell row={row} fixes={fixes} />
            {row.sale && (
              <div className="grid grid-cols-2 gap-2">
                <SaleCell row={row} />
                <PaidCell row={row} />
              </div>
            )}
            {hasFixes(row, fixes.kept.has(row.rowNumber)) && (
              <RowFixes row={row} areas={areas} fixes={fixes} />
            )}
          </li>
        )
      })}
    </ul>
  )
}
