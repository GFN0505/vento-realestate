import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { StatementLineRow } from '@vento/shared'
import { LightbulbIcon } from 'lucide-react'
import { saleNoticesQuery } from '@/features/finance/transfers/transfers-queries'
import { TRANSFERS_COPY, toldAbout } from '@/features/finance/transfers/transfers-words'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'

const link =
  'shrink-0 rounded-sm font-semibold text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * A buyer's "I've sent it" that may be this line (three ways to get paid B4, reconciled plan):
 * a waiting notice on the sale the line proposes, for the same amount and currency. Only a
 * suggestion, never Exact and never one click: the line is matched as usual, which closes the
 * notice with it. Nothing shows while it loads, fails or finds none.
 */
export function LineNotice({ line, saleId }: { line: StatementLineRow; saleId: string }) {
  const access = useEffectiveAccess()
  const asked = access.features.has('finance.payment_page') && access.projectLimited !== true
  const notices = useQuery({ ...saleNoticesQuery(saleId), enabled: asked })
  const same = (notices.data?.items ?? []).filter(
    (n) => n.amount === line.amount && n.currency === line.currency,
  )
  const n = asked ? same[0] : undefined
  if (!n) return null
  return (
    <section
      aria-label={TRANSFERS_COPY.noticeHeading}
      className="flex flex-col gap-1.5 rounded-[10px] border border-dashed px-3.5 py-3 text-[13px]"
    >
      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="flex min-w-0 items-start gap-2 font-medium tabular-nums">
          <LightbulbIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {toldAbout(n)}
        </span>
        <Link
          to="/finance/transfers-to-check"
          search={{ entity: n.company.id, item: n.id }}
          preload="intent"
          className={link}
        >
          {TRANSFERS_COPY.openNotice}
        </Link>
      </span>
      <span className="text-muted-foreground text-xs">{TRANSFERS_COPY.noticeHint}</span>
    </section>
  )
}
