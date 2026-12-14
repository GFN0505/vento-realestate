import type { ApplicationDetail } from '@vento/shared'
import { ChevronRightIcon } from 'lucide-react'
import { StatusBadge } from '@/components/status-badge'
import { formatDate } from '@/lib/format'
import { AnswersFacts, hasAnswers } from '../answers-facts'
import { Fact, FactCard, Facts } from '../facts'

/** More about them: the company's optional questions, only when they answered any. */
export function MoreCard({ a }: { a: ApplicationDetail }) {
  if (!hasAnswers(a.answers)) return null
  return (
    <FactCard id="review-more" title="More about them">
      <AnswersFacts answers={a.answers} />
    </FactCard>
  )
}

/** What they're interested in, and whether it can still be sold. */
export function InterestCard({ a }: { a: ApplicationDetail }) {
  const interest = a.interest
  return (
    <FactCard
      id="review-interest"
      title="Interested in"
      aside={
        interest &&
        (interest.sellable ? (
          <StatusBadge tone="emerald">Still available</StatusBadge>
        ) : (
          <StatusBadge tone="slate">No longer available</StatusBadge>
        ))
      }
    >
      <Facts>
        <Fact label="Project">{a.project.name}</Fact>
        <Fact label={interest?.unit ? 'Unit' : interest?.unitType ? 'Home type' : 'Unit or type'}>
          {interest?.label ?? 'Not chosen'}
        </Fact>
      </Facts>
    </FactCard>
  )
}

/**
 * The declaration: who signed it and when, and (collapsed) the text it was answered under, which
 * a later change to the company's form never alters.
 */
export function DeclarationCard({ a }: { a: ApplicationDetail }) {
  if (!a.declaration) return null
  return (
    <FactCard id="review-declaration" title="Declaration">
      <p className="text-[13px]">
        Declared by <span className="font-semibold">{a.declaration.name}</span> on{' '}
        {formatDate(a.declaration.declaredAt)}
      </p>
      {a.form && (
        <details className="group text-[13px]">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded-sm font-semibold text-link outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:min-h-0 [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon
              aria-hidden
              className="size-4 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
            />
            The declaration they agreed to
          </summary>
          <p className="mt-2 whitespace-pre-line rounded-lg border bg-muted/30 p-3 text-muted-foreground leading-relaxed">
            {a.form.declaration}
          </p>
        </details>
      )}
    </FactCard>
  )
}
