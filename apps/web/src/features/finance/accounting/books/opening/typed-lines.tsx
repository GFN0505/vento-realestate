import { useQuery } from '@tanstack/react-query'
import { moneyText, type OpeningLine } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@vento/ui/ui/dropdown-menu'
import { EllipsisIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { orpc } from '@/lib/orpc'

const trigger =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-hidden transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring data-[state=open]:bg-muted data-[state=open]:text-foreground md:size-8'

type Props = {
  caption: string
  entityId: string
  lines: readonly OpeningLine[]
  /** Edit and Remove, while the round is a draft and the viewer can change it. */
  editable: boolean
  busy: ReadonlySet<string>
  onEdit: (l: OpeningLine) => void
  onRemove: (l: OpeningLine) => void
  phone: boolean
}

/** Names for the lines' projects and other companies (read only when a line has one). */
function useNames(entityId: string, lines: readonly OpeningLine[]) {
  const projects = useQuery({
    ...orpc.projects.options.queryOptions({
      input: { entityId, pageSize: 100 },
      staleTime: 60_000,
    }),
    enabled: lines.some((l) => l.projectId),
  }).data?.items
  const companies = useQuery({
    ...entitiesQuery(),
    enabled: lines.some((l) => l.counterpartyEntityId),
  }).data?.items
  return (l: OpeningLine) =>
    [
      l.projectId ? (projects?.find((p) => p.id === l.projectId)?.name ?? '…') : null,
      l.counterpartyEntityId
        ? (companies?.find((c) => c.id === l.counterpartyEntityId)?.name ?? '…')
        : null,
    ]
      .filter(Boolean)
      .join(' · ')
}

/** "₦2,000,000.00", with the currency amount first for a foreign bank account's line. */
function amountOf(l: OpeningLine) {
  return l.currency === 'NGN' ? moneyText(l.ngn, 'NGN') : moneyText(l.amount, l.currency)
}

/**
 * From your old books (plan §8): Code · Account (its project, other company and memo under it) ·
 * Debit · Credit, ⋯ **Edit** and **Remove**; on phones one card per line.
 */
export function TypedLines({
  caption,
  entityId,
  lines,
  editable,
  busy,
  onEdit,
  onRemove,
  phone,
}: Props) {
  const where = useNames(entityId, lines)
  const menu = (l: OpeningLine) =>
    editable && <LineMenu line={l} onEdit={onEdit} onRemove={onRemove} />
  if (phone) {
    return (
      <ul className="divide-y">
        {lines.map((l) => (
          <li
            key={l.id}
            aria-busy={busy.has(l.id) || undefined}
            className={cn('flex items-start gap-2 py-3 pr-1 pl-4', busy.has(l.id) && 'opacity-60')}
          >
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-sm">
                <span className="font-semibold tabular-nums">{l.code}</span> {l.accountName}
              </span>
              <span className="font-medium text-sm tabular-nums">
                {amountOf(l)} {l.side === 'debit' ? 'debit' : 'credit'}
              </span>
              {l.currency !== 'NGN' && (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {moneyText(l.ngn, 'NGN')} at ₦{l.fx?.rate.replace(/\.?0+$/, '')}
                </span>
              )}
              {where(l) && (
                <span className="truncate text-muted-foreground text-xs">{where(l)}</span>
              )}
              {l.memo && <span className="truncate text-muted-foreground text-xs">{l.memo}</span>}
            </div>
            {menu(l)}
          </li>
        ))}
      </ul>
    )
  }
  return (
    // Fixed columns: a long account, project or memo truncates instead of widening the card.
    <table className="w-full table-fixed text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead className="border-b bg-muted/40 text-left text-muted-foreground text-xs uppercase tracking-[0.04em]">
        <tr>
          <th scope="col" className="h-10 w-20 pl-5 font-semibold">
            Code
          </th>
          <th scope="col" className="h-10 px-3 font-semibold">
            Account
          </th>
          <th scope="col" className="h-10 w-32 px-3 text-right font-semibold">
            Debit
          </th>
          <th scope="col" className="h-10 w-32 pl-3 text-right font-semibold">
            Credit
          </th>
          <th scope="col" className="h-10 w-12 pr-2">
            <span className="sr-only">Actions</span>
          </th>
        </tr>
      </thead>
      <tbody className="divide-y">
        {lines.map((l) => (
          <tr
            key={l.id}
            aria-busy={busy.has(l.id) || undefined}
            className={cn(busy.has(l.id) && 'opacity-60')}
          >
            <td className="py-2.5 pl-5 font-semibold tabular-nums">{l.code}</td>
            <td className="px-3 py-2.5">
              <span className="block truncate" title={l.accountName}>
                {l.accountName}
              </span>
              {l.currency !== 'NGN' && (
                <span className="block text-muted-foreground text-xs tabular-nums">
                  {moneyText(l.amount, l.currency)} at ₦{l.fx?.rate.replace(/\.?0+$/, '')}
                </span>
              )}
              {where(l) && (
                <span className="block truncate text-muted-foreground text-xs" title={where(l)}>
                  {where(l)}
                </span>
              )}
              {l.memo && (
                <span className="block truncate text-muted-foreground text-xs" title={l.memo}>
                  {l.memo}
                </span>
              )}
            </td>
            <td className="px-3 py-2.5 text-right font-medium tabular-nums">
              {l.side === 'debit' ? moneyText(l.ngn, 'NGN') : ''}
            </td>
            <td className="py-2.5 pl-3 text-right font-medium tabular-nums">
              {l.side === 'credit' ? moneyText(l.ngn, 'NGN') : ''}
            </td>
            <td className="pr-2 text-right">{menu(l)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function LineMenu({
  line,
  onEdit,
  onRemove,
}: {
  line: OpeningLine
  onEdit: (l: OpeningLine) => void
  onRemove: (l: OpeningLine) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={trigger}
        aria-label={`Actions for ${line.code} ${line.accountName}`}
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onEdit(line)}>
          <PencilIcon aria-hidden />
          Edit
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => onRemove(line)}>
          <Trash2Icon aria-hidden />
          Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
