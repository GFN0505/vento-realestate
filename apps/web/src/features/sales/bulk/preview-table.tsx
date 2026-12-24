import type { UnitRunPreview } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { naira } from '@/features/projects/costs/money-words'
import { sqm } from '../units/unit-words'

const TD = 'px-2.5 py-2 align-middle'

type Item = UnitRunPreview['items'][number]

const Price = ({ item }: { item: Item }) =>
  item.listPrice ? naira(item.listPrice) : <span className="text-muted-foreground">No price</span>

const Result = ({ item }: { item: Item }) =>
  item.result === 'new' ? (
    <StatusBadge tone="emerald">New</StatusBadge>
  ) : (
    <StatusBadge tone="slate">Exists · skipped</StatusBadge>
  )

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
      {/* Columns from sm up; below it each unit is a two-line card (number and result, then
          type, size and price), so nothing wraps or clips at 375 px (UI review U1). */}
      <div className="overflow-x-auto rounded-[10px] border max-sm:hidden">
        <table className="w-full text-[13px]">
          <caption className="sr-only">Units to create</caption>
          <thead>
            <tr className="bg-muted text-left text-muted-foreground text-xs">
              <th scope="col" className={TD}>
                Unit
              </th>
              <th scope="col" className={TD}>
                Block
              </th>
              <th scope="col" className={TD}>
                Type
              </th>
              <th scope="col" className={`${TD} text-right`}>
                Price
              </th>
              <th scope="col" className={TD}>
                Result
              </th>
            </tr>
          </thead>
          <tbody>
            {preview.items.map((item) => (
              <tr key={item.number} className="border-t">
                <td className={`${TD} whitespace-nowrap font-semibold`}>{item.number}</td>
                <td className={`${TD} text-muted-foreground`}>{item.blockName ?? '—'}</td>
                <td className={TD}>
                  {item.typeName} · {sqm(item.sizeSqm)}
                </td>
                <td className={`${TD} whitespace-nowrap text-right tabular-nums`}>
                  <Price item={item} />
                </td>
                <td className={TD}>
                  <Result item={item} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <table className="w-full overflow-hidden rounded-[10px] border text-[13px] sm:hidden">
        <caption className="sr-only">Units to create</caption>
        <tbody>
          {preview.items.map((item) => (
            <tr key={item.number} className="border-t first:border-t-0">
              <td className="px-3 py-2 align-top">
                <span className="block whitespace-nowrap font-semibold">{item.number}</span>
                <span className="block text-muted-foreground">
                  {item.typeName} · {sqm(item.sizeSqm)}
                </span>
              </td>
              <td className="px-3 py-2 text-right align-top">
                <span className="block">
                  <Result item={item} />
                </span>
                <span className="block whitespace-nowrap text-muted-foreground tabular-nums">
                  <Price item={item} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
