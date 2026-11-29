import { useRouter } from '@tanstack/react-router'
import type { ApprovalChange } from '@vento/shared'
import { appPath } from './app-path'

const DASH = '—'

/**
 * Field · Before · After (board Approvals): before struck through and muted, after in weight.
 * A real table so screen readers announce each column; on phones it stays three columns and
 * long values wrap between words rather than scroll; a single word ("Blocked") never splits.
 */
export function ChangesTable({ changes }: { changes: readonly ApprovalChange[] }) {
  const router = useRouter()
  if (changes.length === 0) return null
  return (
    <div className="overflow-x-auto rounded-[10px] border">
      <table className="w-full text-[13px]">
        <caption className="sr-only">What changes</caption>
        <thead className="bg-muted/40">
          <tr>
            {['Field', 'Before', 'After'].map((label) => (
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
        <tbody className="divide-y border-t tabular-nums">
          {changes.map((change, index) => (
            // Fields can repeat (one row per module): the position keeps keys unique.
            // biome-ignore lint/suspicious/noArrayIndexKey: rows never reorder.
            <tr key={index} className="align-top">
              <th
                scope="row"
                className="w-[30%] min-w-24 px-3 py-2.5 text-left font-normal text-muted-foreground"
              >
                {change.field}
              </th>
              <td className="break-words px-3 py-2.5 text-muted-foreground">
                {change.before === null ? DASH : <del>{change.before}</del>}
              </td>
              <td className="break-words px-3 py-2.5 font-semibold">
                <ChangeAfter change={change} onOpen={(href) => void router.navigate({ href })} />
              </td>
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
