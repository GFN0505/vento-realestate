import type { AskLink } from '@vento/shared'
import { ArrowRightIcon } from 'lucide-react'
import { HrefLink } from '@/components/href-link'

/**
 * Up to 3 pages to act on (the server built and checked each URL). Rows of 44 px on phones. A
 * plain click stays in the app; a modified click opens a new tab.
 */
export function AskLinks({ links, onLink }: { links: readonly AskLink[]; onLink: () => void }) {
  if (links.length === 0) return null
  return (
    <ul className="flex flex-col gap-1.5">
      {links.map((link) => (
        <li key={link.href}>
          <HrefLink
            href={link.href}
            onClick={onLink}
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
      ))}
    </ul>
  )
}
