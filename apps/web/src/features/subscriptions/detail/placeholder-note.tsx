import { useQuery } from '@tanstack/react-query'
import { possessive, type SubscriptionDetail } from '@vento/shared'
import { Button } from '@/components/ui/button'
import { letterTermsQuery } from '@/features/sales/letter-terms/letter-terms-queries'

/**
 * The current letter has the placeholder terms, so it can't be emailed or shared (PR 6 review).
 * Before the project's terms exist: **Set letter terms**. After: the letter predates them, and
 * **Extend offer** issues the next version with them.
 */
export function PlaceholderNote({
  s,
  onSetTerms,
}: {
  s: SubscriptionDetail
  onSetTerms: () => void
}) {
  const terms = useQuery(letterTermsQuery(s.project.id))
  const set = terms.data && !terms.data.isPlaceholder
  return (
    <div
      role="note"
      className="mb-2 flex flex-col items-start gap-2 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3.5 py-3 text-[13px] text-status-amber-fg"
    >
      <p>
        {set
          ? `${possessive(s.project.name)} terms weren't set when this letter was issued, so it can't go to ${s.buyer.name}.${s.status === 'offered' ? ' Extend the offer to reissue it.' : ''}`
          : `${s.project.name} has no letter terms yet, so this letter can't be emailed or shared with ${s.buyer.name}.`}
      </p>
      {!set && (
        <Button size="sm" variant="outline" onClick={onSetTerms} className="max-md:h-11">
          Set letter terms
        </Button>
      )}
    </div>
  )
}
