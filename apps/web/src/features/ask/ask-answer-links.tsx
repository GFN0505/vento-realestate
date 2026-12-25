import { useLocation } from '@tanstack/react-router'
import type { AskLink } from '@vento/shared'
import { ArrowRightIcon } from 'lucide-react'
import { HrefLink } from '@/components/href-link'

/**
 * Where a link takes the person, from the page they're on:
 * - `away`: another page (its title takes focus, as any page change does);
 * - `same_page`: the page they're on, so the panel closes onto its top and title;
 * - `same_activity`: the record they're on, at its Activity (the page lands there itself).
 */
export type AskLinkLanding = 'away' | 'same_page' | 'same_activity'

/** Pure, for tests: an answer's link (an app path) against the current pathname. */
export function landingOf(href: string, pathname: string): AskLinkLanding {
  const target = new URL(href, 'http://app.invalid')
  if (target.pathname !== pathname) return 'away'
  return target.searchParams.get('activity') === '1' ? 'same_activity' : 'same_page'
}

/**
 * Up to 3 pages to act on (the server built and checked each URL). Rows of 44 px on phones. A
 * plain click stays in the app; a modified click opens a new tab. A link to the page already
 * open replaces the history entry, so one Back still leaves the record.
 */
export function AskLinks({
  links,
  onLink,
}: {
  links: readonly AskLink[]
  onLink: (landing: AskLinkLanding) => void
}) {
  const pathname = useLocation({ select: (l) => l.pathname })
  if (links.length === 0) return null
  return (
    <ul className="flex flex-col gap-1.5">
      {links.map((link) => {
        const landing = landingOf(link.href, pathname)
        return (
          <li key={link.href}>
            <HrefLink
              href={link.href}
              replace={landing !== 'away'}
              onClick={() => onLink(landing)}
              className="group flex min-h-11 items-center gap-2 rounded-lg border bg-card px-3.5 py-2 font-semibold text-link text-sm outline-hidden transition-colors hover:bg-muted focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring sm:min-h-10"
            >
              <span className="min-w-0 flex-1 truncate" title={link.label}>
                {link.label}
              </span>
              <ArrowRightIcon
                aria-hidden
                className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
              />
            </HrefLink>
          </li>
        )
      })}
    </ul>
  )
}
