import { Link } from '@tanstack/react-router'
import { CONTACT_KIND_LABELS, type VendorRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { cn } from '@vento/ui/lib/utils'
import { RegistrationCell, ScoreCell } from './vendor-cells'
import { openPosLine, rolesLine, tradesLine, vendorStatus } from './vendor-words'

const th =
  'h-10 px-3 text-left align-middle font-semibold text-xs text-muted-foreground uppercase tracking-[0.04em] first:pl-5 last:pr-5'
const td = 'h-[60px] px-3 align-middle first:pl-5 last:pr-5'

/**
 * Vendors and contractors (board Contractors): Vendor (kind and role under it) · Trade ·
 * Registration · Score (from 1280 px) · Open POs ("2 · ₦31.4m", from 1024 px) · Status. The name
 * is a link (keyboard and preload); the whole row opens the profile.
 */
export function VendorsTable({ rows }: { rows: readonly VendorRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">Vendors and contractors</caption>
        <colgroup>
          <col />
          <col className="w-[22%]" />
          <col className="w-[20%]" />
          <col className="hidden xl:table-column xl:w-[20%]" />
          <col className="hidden lg:table-column lg:w-28" />
          <col className="w-28" />
        </colgroup>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>
              Vendor
            </th>
            <th scope="col" className={th}>
              Trade
            </th>
            <th scope="col" className={th}>
              Registration
            </th>
            <th scope="col" className={cn(th, 'max-xl:hidden')}>
              Score
            </th>
            <th scope="col" className={cn(th, 'text-right max-lg:hidden')}>
              Open POs
            </th>
            <th scope="col" className={th}>
              Status
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((v) => (
            <Row key={v.id} vendor={v} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Row({ vendor: v }: { vendor: VendorRow }) {
  const status = vendorStatus(v)
  const trades = tradesLine(v.trades)
  return (
    <tr className="relative transition-colors hover:bg-muted/50">
      <td className={td}>
        <Link
          to="/vendors/{-$vendorId}"
          params={{ vendorId: v.id }}
          preload="intent"
          title={v.name}
          // The link covers the row (after:inset-0), so a click anywhere opens the profile.
          className="block max-w-full truncate rounded-sm font-semibold outline-hidden after:absolute after:inset-0 hover:underline hover:underline-offset-4 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {v.name}
        </Link>
        <span className="block truncate text-muted-foreground text-xs">
          {CONTACT_KIND_LABELS[v.kind]} · {rolesLine(v.roles)}
        </span>
      </td>
      <td className={td} title={trades}>
        <span className="line-clamp-2">{trades}</span>
      </td>
      <td className={td}>
        <RegistrationCell registration={v.registration} stacked />
      </td>
      <td className={cn(td, 'truncate max-xl:hidden')}>
        <ScoreCell scorecard={v.scorecard} />
      </td>
      <td className={cn(td, 'text-right tabular-nums max-lg:hidden')}>
        {openPosLine(v.openPos) ?? <span className="text-muted-foreground">—</span>}
      </td>
      <td className={td}>
        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
      </td>
    </tr>
  )
}
