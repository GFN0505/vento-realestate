import { type ContactDetail, segmentLabel } from '@vento/shared'
import { Avatar } from '@vento/ui/components/avatar'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { LazyMenu, type LazyMenuProps } from '@vento/ui/ui/lazy-menu'
import {
  ArchiveRestoreIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  MessageCircleIcon,
  PencilIcon,
  PhoneIcon,
  UserPlusIcon,
} from 'lucide-react'
import { type ComponentType, useCallback, useRef } from 'react'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import { preloadNewSubscription } from '@/features/subscriptions/new/new-subscription-lazy'
import type { ContactMenuActions } from './contact-menu'
import { buyerSinceText, phoneText, telHref, whatsappHref } from './contact-words'
import { localTimeLine } from './local-time'
import { FactChip, RoleChips } from './role-chips'
import { useNow } from './use-now'

type Props = {
  contact: ContactDetail
  /** Each is null when the viewer can't take it. */
  onEdit: (() => void) | null
  onArchive: (() => void) | null
  onRestore: (() => void) | null
  onAddBuyer: (() => void) | null
  /** **Start subscription**: a live buyer, for those who create sales. */
  onStart: (() => void) | null
  busy: 'archive' | 'restore' | null
  /** Heading for Edit or Add as buyer: the sheet's code starts loading. */
  onIntent: () => void
}

const iconButton = 'max-md:size-11'

/**
 * The profile's header (boards ContactProfile, BuyerProfile): initials, name, roles and where
 * they live; then phone, email, their local time when abroad and "Buyer since". **WhatsApp** and
 * **Call** use the phone's own apps (no provider); **Edit buyer**, ⋯ **Archive buyer**, or
 * **Restore buyer**; **Add as buyer** for a contact who isn't one yet.
 */
export function ContactHeader({
  contact: c,
  onEdit,
  onArchive,
  onRestore,
  onAddBuyer,
  onStart,
  busy,
  onIntent,
}: Props) {
  const now = useNow(Boolean(c.timeZone))
  const segment = segmentLabel(c.segment)
  const localTime = localTimeLine(c, now)
  const whatsapp = whatsappHref(c.phone)
  const facts = [
    phoneText(c.phone),
    c.email,
    localTime ?? c.city,
    c.buyer && buyerSinceText(c.buyer.since, 'inline'),
  ].filter(Boolean)
  const actions = useRef<ContactMenuActions>({ archive: () => {}, archiving: false })
  actions.current = { archive: onArchive ?? (() => {}), archiving: busy === 'archive' }
  const loadMenu = useCallback(
    () =>
      import('./contact-menu').then(
        (m): ComponentType<LazyMenuProps> =>
          (props) => <m.ContactMenu {...props} actions={actions.current} />,
      ),
    [],
  )
  return (
    <header className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-x-4">
      <div className="flex min-w-0 flex-1 items-start gap-3.5">
        <Avatar name={c.name} className="mt-0.5 size-11 text-sm max-sm:hidden" />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1
              tabIndex={-1}
              className="min-w-0 break-words font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
            >
              {c.name}
            </h1>
            <RoleChips roles={c.roles} />
            {segment && <FactChip>{segment}</FactChip>}
            {c.buyer?.archivedAt && <StatusBadge tone="slate">Archived buyer</StatusBadge>}
          </div>
          {facts.length > 0 && (
            <p className="text-pretty text-[13px] text-muted-foreground tabular-nums wrap-anywhere">
              {facts.join(' · ')}
            </p>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        {whatsapp && (
          <Button variant="outline" asChild className={iconButton}>
            <a
              href={whatsapp}
              target="_blank"
              rel="noreferrer"
              aria-label="WhatsApp"
              title="WhatsApp"
            >
              <MessageCircleIcon aria-hidden />
              <span className="max-md:hidden">WhatsApp</span>
            </a>
          </Button>
        )}
        {c.phone && (
          <Button variant="outline" asChild className={iconButton}>
            <a href={telHref(c.phone)} aria-label="Call" title="Call">
              <PhoneIcon aria-hidden />
              <span className="max-md:hidden">Call</span>
            </a>
          </Button>
        )}
        {onRestore && (
          <Button
            variant="outline"
            onClick={onRestore}
            disabled={busy === 'restore'}
            className="max-md:h-11"
          >
            {busy === 'restore' ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <ArchiveRestoreIcon aria-hidden />
            )}
            Restore buyer
          </Button>
        )}
        {onEdit && (
          <Button
            variant="outline"
            onClick={onEdit}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            aria-label="Edit buyer"
            title="Edit buyer"
            className={iconButton}
          >
            <PencilIcon aria-hidden />
            <span className="max-md:hidden">Edit buyer</span>
          </Button>
        )}
        {onAddBuyer && (
          <Button
            onClick={onAddBuyer}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className="max-md:h-11"
          >
            <UserPlusIcon aria-hidden />
            Add as buyer
          </Button>
        )}
        {onStart && (
          <Button
            onClick={onStart}
            onPointerEnter={preloadNewSubscription}
            onFocus={preloadNewSubscription}
            className="max-md:h-11"
          >
            Start subscription
          </Button>
        )}
        {onArchive && (
          <LazyMenu load={loadMenu} className={menuTrigger} label="More actions">
            <EllipsisIcon aria-hidden className="size-4" />
          </LazyMenu>
        )}
      </div>
    </header>
  )
}
