import { useNavigate } from '@tanstack/react-router'
import type { RevaluationPreview, RunSummary } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { useEffect, useState } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { canChangeFxRates } from '../accounting-nav'
import { RateSheet } from '../fx/rate-sheet'
import { PostSheet } from './post-sheet'
import { picksOf, type RevaluationSearch } from './revaluation-search'
import { RunSheet } from './run-sheet'
import type { RevaluationAddress } from './use-revaluation-address'

export type RevaluationSheetsProps = {
  search: RevaluationSearch
  /** The page's preview as read now; undefined while it loads. */
  preview: RevaluationPreview | undefined
  /** May post in this company (Accounting create, and the company can run). */
  canPost: boolean
  /** May add a rate (Accounting create). */
  canAdd: boolean
  address: RevaluationAddress
  /** `revaluation_changed`: the page says the figures moved. */
  onChanged: () => void
  /** A run posted: the page keeps its date and says what's next. */
  onPosted: (run: RunSummary) => void
}

/**
 * The sheets over Revaluation, in their own chunk; each opens from the address. One this person
 * can't use (a link to Post for a view-only member, or a date that can't post) is taken out of
 * the address instead.
 */
export function RevaluationSheets(props: RevaluationSheetsProps) {
  const { search, preview, canPost, canAdd, address, onChanged, onPosted } = props
  const canChange = canChangeFxRates(useEffectiveAccess())
  const navigate = useNavigate()
  // A confirmation for a date that can't post (a link) never opens. Decided as it opens: the
  // figures changing under an open sheet (a run just posted) are said inside it, not by closing.
  const [postOk, setPostOk] = useState<boolean | null>(null)
  if (search.sheet !== 'post' && postOk !== null) setPostOk(null)
  if (search.sheet === 'post' && postOk === null && preview) setPostOk(preview.blocked === null)
  const refused =
    (search.sheet === 'post' && (!canPost || postOk === false)) ||
    (search.sheet === 'add' && !canAdd)
  const { dropSheet } = address
  useEffect(() => {
    if (refused) dropSheet()
  }, [refused, dropSheet])
  // A rate for the date being revalued; a date still to come takes today's (rates can't be ahead).
  const today = todayInLagos()
  const on = preview?.on ?? search.on
  const date = on && on <= today ? on : today
  return (
    <>
      <PostSheet
        open={search.sheet === 'post' && canPost && postOk === true}
        preview={preview}
        picks={picksOf(search)}
        onClose={address.close}
        onPosted={onPosted}
        onLookAgain={() => {
          onChanged()
          address.close()
        }}
      />
      <RateSheet
        // A fresh sheet per currency: what was typed for one never shows on another.
        key={search.currency ?? 'none'}
        open={search.sheet === 'add' && canAdd && search.currency !== undefined}
        row={null}
        preset={{ currency: search.currency, date, source: 'cbn_official' }}
        canChange={canChange}
        onClose={address.close}
        // That day's rate is on FX rates: its Correct sheet, the list narrowed to it.
        onCorrectIt={(rate, typed) =>
          void navigate({
            to: '/finance/accounting/fx-rates',
            search: {
              entity: preview?.entityId,
              currency: typed.currency,
              from: typed.date,
              to: typed.date,
              sheet: 'correct',
              rate,
            },
            replace: true,
          })
        }
        onWithdraw={() => {}}
      />
      <RunSheet open={search.sheet === 'run'} runId={search.run} onClose={address.close} />
    </>
  )
}
