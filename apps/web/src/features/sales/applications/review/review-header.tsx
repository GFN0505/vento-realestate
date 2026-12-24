import type { ApplicationDetail } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { formatDateTimeYear } from '@vento/ui/lib/format-more'
import type { RefObject } from 'react'
import { statusBadge } from '../applications-words'

/**
 * The review's header (spec UI copy): "APP-0031 · Adaeze Okonkwo · submitted 9 Dec 2026, 21:14"
 * with its status in words, then the project and who sent it.
 */
export function ReviewHeader({
  a,
  headingRef,
}: {
  a: ApplicationDetail
  /** Focus comes here after Decline or a Refresh, once the buttons have gone. */
  headingRef?: RefObject<HTMLHeadingElement | null>
}) {
  const badge = statusBadge(a.status)
  const name = a.erasedAt ? null : (a.applicant?.name ?? a.prospect?.name ?? null)
  return (
    <header className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="min-w-0 font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
        >
          <span className="tabular-nums">{a.number}</span>
          {name && (
            <>
              <span aria-hidden className="text-muted-foreground">
                {' · '}
              </span>
              <span className="sr-only">, </span>
              {name}
            </>
          )}
        </h1>
        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
      </div>
      <p className="text-pretty text-[13px] text-muted-foreground tabular-nums">
        {[
          a.project.name,
          a.submittedAt ? `submitted ${formatDateTimeYear(a.submittedAt)}` : null,
          `sent by ${a.sentByName}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </header>
  )
}
