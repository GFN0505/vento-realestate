import { registrationBodyName, type VendorRegistration } from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { LazyMenu, type LazyMenuProps } from '@vento/ui/ui/lazy-menu'
import { EllipsisIcon, EyeIcon, LoaderCircleIcon } from 'lucide-react'
import { type ComponentType, useCallback, useRef } from 'react'
import type { RegistrationMenuActions } from './vendor-menus'
import { rowMenuTrigger } from './vendor-row-trigger'
import { registrationWords } from './vendor-words'

type Props = {
  registration: VendorRegistration
  onRemove: ((registrationId: string) => void) | null
  onView: (registrationId: string) => void
  onDownload: (registrationId: string) => void
  busy: string | null
  /** In the history: renewed or removed. */
  past?: boolean
}

const TONE_TEXT = { amber: 'text-status-amber-fg', rose: 'text-status-rose-fg' } as const

/**
 * "COREN · R.48213" with "Expires 31 Mar 2027" (amber within 30 days, rose once expired), then
 * **View certificate** and ⋯ (Download, Remove). A removed one is struck through with its reason.
 */
export function RegistrationRow({
  registration: r,
  onRemove,
  onView,
  onDownload,
  busy,
  past = false,
}: Props) {
  const body = registrationBodyName(r.body, r.bodyOther)
  const words = registrationWords(r)
  const viewing = busy === `${r.id}:inline`
  const menuLabel = `More for ${body} ${r.number}`
  const actions = useRef<RegistrationMenuActions>({
    label: menuLabel,
    download: () => {},
    remove: null,
  })
  actions.current = {
    label: menuLabel,
    download: () => onDownload(r.id),
    remove: onRemove && !r.removed ? () => onRemove(r.id) : null,
  }
  const loadMenu = useCallback(
    () =>
      import('./vendor-menus').then(
        (m): ComponentType<LazyMenuProps> =>
          (props) => <m.RegistrationMenu {...props} actions={actions.current} />,
      ),
    [],
  )
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-[13px]">
        <span className={cn('min-w-0 break-words', r.removed && 'line-through')}>
          <span className="font-semibold">{body}</span>
          <span className="text-muted-foreground"> · </span>
          <span className="tabular-nums">{r.number}</span>
        </span>
        {r.removed ? (
          <span className="text-muted-foreground text-xs">
            Removed by {r.removed.byName} on {formatDate(r.removed.at)}: {r.removed.reason}
          </span>
        ) : (
          <span
            className={cn(
              'text-xs tabular-nums',
              !past && words.tone
                ? `font-semibold ${TONE_TEXT[words.tone]}`
                : 'text-muted-foreground',
            )}
          >
            {words.when}
            {past && ' · renewed'}
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => onView(r.id)}
          disabled={viewing}
          aria-label={`View ${body} certificate`}
          className="max-md:size-11"
        >
          {viewing ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <EyeIcon aria-hidden />
          )}
          <span className="max-md:sr-only">Certificate</span>
        </Button>
        <LazyMenu load={loadMenu} className={rowMenuTrigger} label={menuLabel}>
          <EllipsisIcon aria-hidden className="size-4" />
        </LazyMenu>
      </div>
    </li>
  )
}
