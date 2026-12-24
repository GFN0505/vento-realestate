import { Link } from '@tanstack/react-router'
import type { ApplicationForBuyer } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { AnswersFacts, hasAnswers } from '@/features/sales/applications/answers-facts'
import { Fact, FactCard, Facts } from '@/features/sales/applications/facts'

const link =
  'rounded-sm font-semibold text-link tabular-nums underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/**
 * "From their application" (plan §8, board BuyerProfile's card style): what an accepted
 * application told us that KYC doesn't hold: the company's questions as answered (a joint
 * applicant is information only), what they were interested in, and who declared it when, with
 * the APP number to open it. Lazy: only for buyers who applied.
 */
export function ApplicationCard({ items }: { items: readonly ApplicationForBuyer[] }) {
  return (
    <FactCard id="contact-application" title="From their application">
      <div className="flex flex-col divide-y">
        {items.map((app) => (
          <div key={app.id} className="flex flex-col gap-1 py-1 first:pt-0 last:pb-0">
            {hasAnswers(app.answers) && <AnswersFacts answers={app.answers} />}
            <Facts>
              <Fact label="Interested in">
                {app.interest ? `${app.interest} · ${app.project.name}` : app.project.name}
              </Fact>
            </Facts>
            <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 pt-2 text-[13px] text-muted-foreground">
              <span>
                Declared by {app.declaration.name} on {formatDate(app.declaration.declaredAt)}
              </span>
              <Link
                to="/sales/applications/{-$applicationId}"
                params={{ applicationId: app.id }}
                search={(prev) => ({ entity: prev.entity, project: prev.project })}
                preload="intent"
                className={link}
              >
                {app.number}
              </Link>
            </p>
          </div>
        ))}
      </div>
    </FactCard>
  )
}
