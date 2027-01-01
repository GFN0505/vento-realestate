import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { TransferNoticeItem } from '@vento/shared'
import { LightbulbIcon } from 'lucide-react'
import { seesStatements } from '@/features/finance/statements/statement-access'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { orpc } from '@/lib/orpc'
import { lineAbout, TRANSFERS_COPY } from './transfers-words'

const link =
  'shrink-0 rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * An imported statement credit that may be this transfer (reconciled plan, B4): an open line the
 * rules propose for the same sale, for the same amount. Only a suggestion, never one click: **Open
 * line** goes to the line in Unmatched money in, where a person matches it. Nothing shows while
 * it loads, fails, or finds none (the sheet is whole without it).
 */
export function NoticeLines({ n }: { n: TransferNoticeItem }) {
  const access = useEffectiveAccess()
  const asked = seesStatements(access) && n.status !== 'received'
  const lines = useQuery({
    ...orpc.statements.noticeLines.queryOptions({
      input: { noticeId: n.id },
      staleTime: 30_000,
      retry: 1,
    }),
    enabled: asked,
  })
  const items = asked ? (lines.data?.items ?? []) : []
  if (items.length === 0) return null
  return (
    <section
      aria-labelledby={`lines-${n.id}`}
      className="flex flex-col gap-2 rounded-[10px] border border-dashed px-3.5 py-3 text-[13px]"
    >
      <h3 id={`lines-${n.id}`} className="flex items-center gap-2 font-semibold">
        <LightbulbIcon aria-hidden className="size-4 text-muted-foreground" />
        {TRANSFERS_COPY.linesHeading}
      </h3>
      <ul className="flex flex-col gap-1.5">
        {items.map((l) => (
          <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span className="min-w-0 tabular-nums">
              {lineAbout(l)}
              <span className="block text-muted-foreground text-xs [overflow-wrap:anywhere]">
                {l.narration}
              </span>
            </span>
            <Link
              to="/finance/unmatched"
              search={{ entity: l.account.company.id, source: 'statement', line: l.id }}
              preload="intent"
              className={link}
            >
              Open line
            </Link>
          </li>
        ))}
      </ul>
      <p className="text-muted-foreground text-xs">{TRANSFERS_COPY.linesHint}</p>
    </section>
  )
}
