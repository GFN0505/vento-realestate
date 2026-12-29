import type { UseQueryResult } from '@tanstack/react-query'
import type { FxCurrency, RevaluationPreview } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { InfoIcon, RefreshCwIcon } from 'lucide-react'
import { LoadError } from '@/features/contacts/contacts-states'
import { BalancesSection } from './balances-section'
import { deadPick, refusalText } from './preview-refusal'
import { RatesBar } from './rates-bar'
import { RevaluationFooter } from './revaluation-footer'
import { RevaluationSkeleton } from './revaluation-skeleton'
import { REVALUATION_COPY } from './revaluation-words'

type Props = {
  query: Pick<
    UseQueryResult<RevaluationPreview>,
    'data' | 'error' | 'isError' | 'isFetching' | 'isPlaceholderData' | 'refetch'
  >
  phone: boolean
  /** Accounting create: Post and its prompts show (off, with why, when it can't post). */
  canPost: boolean
  /** Why this company can't post at all (archived), beyond what the preview says. */
  companyReason: string | null
  /** `revaluation_changed` came back: say so above the fresh figures. */
  changed: boolean
  /** A picked rate was removed or withdrawn, so the offered one shows. */
  pickGone: boolean
  /** The address picks a rate (a dead one is dropped by the page). */
  picked: boolean
  onPick: (currency: FxCurrency, rateId: string) => void
  onAdd: ((currency: FxCurrency) => void) | null
  onPost: () => void
}

/**
 * One date's run as it would post now (plan §7): the closing rates, every foreign balance, the
 * total and **Post revaluation**, or why it can't post, in the server's words.
 */
export function RevaluationPreviewView(props: Props) {
  const { query, phone, canPost, companyReason, changed } = props
  const p = query.data
  // A pick the server no longer offers is dropped by the page; the offered figures follow.
  if (query.isError && props.picked && deadPick(query.error) !== undefined) {
    return <RevaluationSkeleton />
  }
  // A failed read never leaves older figures on screen as if they were current.
  if (query.isError) {
    return (
      <LoadError
        message={refusalText(query.error, REVALUATION_COPY.previewError)}
        onRetry={() => void query.refetch()}
        retrying={query.isFetching}
      />
    )
  }
  if (!p) return <RevaluationSkeleton />
  const reading = query.isPlaceholderData && query.isFetching
  if (p.units.length === 0) {
    return (
      <p className="rounded-[12px] border bg-card px-4 py-6 text-center text-[13px] text-muted-foreground sm:px-5">
        {REVALUATION_COPY.noBalances}
      </p>
    )
  }
  return (
    <div
      aria-busy={query.isFetching || undefined}
      className={cn(
        'flex flex-col gap-5 transition-opacity duration-150 motion-reduce:transition-none',
        reading && 'opacity-60',
      )}
    >
      {changed && (
        <Alert variant="warning" aria-live="polite">
          <RefreshCwIcon aria-hidden />
          <AlertDescription>{REVALUATION_COPY.changed}</AlertDescription>
        </Alert>
      )}
      {props.pickGone && (
        <Alert variant="info" aria-live="polite">
          <InfoIcon aria-hidden />
          <AlertDescription>{REVALUATION_COPY.pickGone}</AlertDescription>
        </Alert>
      )}
      {/* A month-end still to come has no closing rate to show. */}
      {p.blocked !== 'not_reached' && (
        <RatesBar preview={p} onPick={props.onPick} onAdd={props.onAdd} />
      )}
      <BalancesSection units={p.units} phone={phone} />
      <RevaluationFooter
        preview={p}
        reason={companyReason ?? p.message}
        canPost={canPost}
        reading={reading}
        onPost={props.onPost}
      />
    </div>
  )
}
