import type { UnitRunPreview } from '@vento/shared'
import { StatusBadge } from '@/components/status-badge'
import { naira } from '@/features/projects/costs/money-words'
import { sqm } from '../units/unit-words'

const th = 'sticky top-0 bg-muted px-2.5 py-2 text-left font-semibold text-muted-foreground text-xs'
const td = 'px-2.5 py-2 align-middle'

/** "60 units will be created", or "Nothing new to create" when every number exists. */
export const willCreate = (n: number) =>
  n === 0 ? 'Nothing new to create' : `${n} ${n === 1 ? 'unit' : 'units'} will be created`

/**
 * Add units' Preview (board BulkCreateUnits): every number with its block, type, size and price
 * today, and whether it's new or "Exists · skipped". Nothing is written yet.
 */
export function PreviewTable({ preview }: { preview: UnitRunPreview }) {
  const priced = preview.totalValue !== '0.00'
  return (
    <div className="flex flex-col gap-3">
      <div role="status" className="flex flex-col gap-1">
        <p className="font-heading font-semibold text-base">{willCreate(preview.newCount)}</p>
        <p className="text-[13px] text-muted-foreground tabular-nums">
          {[
            preview.existsCount > 0 &&
              `${preview.existsCount} ${preview.existsCount === 1 ? 'exists' : 'exist'} · skipped`,
            preview.newCount > 0 && sqm(preview.totalSqm),
            preview.newCount > 0 &&
              (priced ? `${naira(preview.totalValue)} at current prices` : 'No prices yet'),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {preview.newBlocks.map((b) => (
          <p key={b} className="text-[13px]">
            New block: <span className="font-semibold">{b}</span>
          </p>
        ))}
      </div>
      <div className="overflow-x-auto rounded-[10px] border">
        <table className="w-full text-[13px]">
          <caption className="sr-only">Units to create</caption>
          <thead>
            <tr>
              <th scope="col" className={th}>
                Unit
              </th>
              <th scope="col" className={`${th} max-sm:hidden`}>
                Block
              </th>
              <th scope="col" className={th}>
                Type
              </th>
              <th scope="col" className={`${th} text-right`}>
                Price
              </th>
              <th scope="col" className={th}>
                Result
              </th>
            </tr>
          </thead>
          <tbody>
            {preview.items.map((item) => (
              <tr key={item.number} className="border-t">
                <td className={`${td} font-semibold`}>{item.number}</td>
                <td className={`${td} text-muted-foreground max-sm:hidden`}>
                  {item.blockName ?? '—'}
                </td>
                <td className={td}>
                  <span className="block">{item.typeName}</span>
                  <span className="block text-muted-foreground text-xs">{sqm(item.sizeSqm)}</span>
                </td>
                <td className={`${td} text-right tabular-nums`}>
                  {item.listPrice ? (
                    naira(item.listPrice)
                  ) : (
                    <span className="text-muted-foreground">No price</span>
                  )}
                </td>
                <td className={td}>
                  {item.result === 'new' ? (
                    <StatusBadge tone="emerald">New</StatusBadge>
                  ) : (
                    <StatusBadge tone="slate">Exists · skipped</StatusBadge>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
