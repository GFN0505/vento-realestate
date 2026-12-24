import { Link } from '@tanstack/react-router'
import type { ApplicationRow } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import type { ReactNode } from 'react'
import { keepList } from './applications-search'
import { APPLICATIONS_COPY, applicantText } from './applications-words'
import { preloadReview } from './review/review-lazy'

type Props = { row: ApplicationRow; className?: string; title?: string; children: ReactNode }

/**
 * A row's way into its review, stretched over the row by the caller's `after:` classes. The
 * review's code and data start loading on hover or touch.
 */
export function ReviewLink({ row, className, title, children }: Props) {
  return (
    <Link
      to="/sales/applications/{-$applicationId}"
      params={{ applicationId: row.id }}
      search={keepList}
      preload="intent"
      title={title}
      aria-label={`${applicantText(row) ?? APPLICATIONS_COPY.noName}, ${row.number}`}
      onPointerEnter={preloadReview}
      onFocus={preloadReview}
      className={cn(
        'rounded-sm outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        className,
      )}
    >
      {children}
    </Link>
  )
}
