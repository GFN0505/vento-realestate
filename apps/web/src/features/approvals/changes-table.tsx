import { useRouter } from '@tanstack/react-router'
import type { ApprovalChange } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { appPath } from './app-path'

const DASH = '—'

const filled = (value: string | null) => value !== null && value.trim() !== '' && value !== DASH

/**
 * Field · Before · After (board Approvals): before struck through and muted, after in weight.
 * A real table so screen readers announce each column. Below 768 px each row stacks, the field
 * over its value (before struck through above it, only when there is one), so long values (a
 * buyer, a balance, a date) never clip; a single word ("Blocked") never splits.
 * A side that's empty ("—") on every row isn't drawn, so the values get the width on a phone.
 * `adds` (a BoQ import: everything is new) draws Field · After only; a row that does have a
 * before (the budget) reads "before → after" in it. An Undo keeps both columns.
 */
export function ChangesTable({
  changes,
  adds = false,
}: {
  changes: readonly ApprovalChange[]
  adds?: boolean
}) {
  const router = useRouter()
  if (changes.length === 0) return null
  const before = !adds && changes.some((c) => filled(c.before))
  const after = changes.some((c) => filled(c.after)) || !before
  const columns = ['Field', ...(before ? ['Before'] : []), ...(after ? ['After'] : [])]
  return (
    <div className="overflow-x-auto rounded-[10px] border">
      <table className="w-full text-[13px] max-md:block">
        <caption className="sr-only">What changes</caption>
        <thead className="bg-muted/40 max-md:hidden">
          <tr>
            {columns.map((label) => (
              <th
                key={label}
                scope="col"
                className="px-3 py-2 text-left font-semibold text-[11px] text-muted-foreground uppercase tracking-[0.04em]"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y border-t tabular-nums max-md:block max-md:border-0">
          {changes.map((change, index) => (
            // Fields can repeat (one row per module): the position keeps keys unique.
            // biome-ignore lint/suspicious/noArrayIndexKey: rows never reorder.
            <tr key={index} className="align-top max-md:flex max-md:flex-col max-md:py-1">
              <th
                scope="row"
                className="w-[30%] min-w-24 px-3 py-2.5 text-left font-normal text-muted-foreground max-md:w-full max-md:py-1"
              >
                {change.field}
              </th>
              {before && (
                <td
                  className={cn(
                    'break-words px-3 py-2.5 text-muted-foreground max-md:py-1',
                    !filled(change.before) && 'max-md:hidden',
                  )}
                >
                  {change.before === null ? DASH : <del>{change.before}</del>}
                </td>
              )}
              {after && (
                <td className="break-words px-3 py-2.5 font-semibold max-md:py-1">
                  {adds && filled(change.before) && (
                    <span className="font-normal text-muted-foreground">
                      <del>{change.before}</del> →{' '}
                    </span>
                  )}
                  <ChangeAfter change={change} onOpen={(href) => void router.navigate({ href })} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function ChangeAfter({
  change,
  onOpen,
}: {
  change: ApprovalChange
  onOpen: (href: string) => void
}) {
  if (change.after === null) return DASH
  const href = appPath(change.link)
  if (!href) return change.after
  // What the change names, e.g. the exact evidence a clearing request was made with.
  return (
    <a
      href={href}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return
        event.preventDefault()
        onOpen(href)
      }}
      className="rounded-sm text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring"
    >
      {change.after}
    </a>
  )
}
