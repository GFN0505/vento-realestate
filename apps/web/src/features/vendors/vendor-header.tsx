import { Link } from '@tanstack/react-router'
import {
  companyTinLast4,
  type RegistrationSummary,
  registrationBodyName,
  taxIdMaskText,
  type VendorDetail,
} from '@vento/shared'
import { StatusBadge, type StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'
import { Button } from '@vento/ui/ui/button'
import { LazyMenu, type LazyMenuProps } from '@vento/ui/ui/lazy-menu'
import {
  ArchiveRestoreIcon,
  ClipboardPlusIcon,
  EllipsisIcon,
  LoaderCircleIcon,
  PencilIcon,
} from 'lucide-react'
import { type ComponentType, useCallback, useRef } from 'react'
import { menuTrigger } from '@/features/land/detail/menu-trigger'
import type { VendorMenuActions } from './vendor-menus'
import { rolesLine, tradesLine } from './vendor-words'

type Props = {
  vendor: VendorDetail
  /** Each is null when the viewer can't take it (or the vendor is archived). */
  onEdit: (() => void) | null
  onArchive: (() => void) | null
  onRestore: (() => void) | null
  /** **New purchase order** for those who draft POs on a live vendor (slice 4 PR 5). */
  newPo?: boolean
  busy: string | null
  onIntent: () => void
}

/**
 * The profile's header (board ContractorProfile): name and the registration's state first, then
 * trades, roles, RC number, TIN and VAT. **New purchase order** is the primary (off, with why,
 * while the registration is expired), then **Edit vendor** beside ⋯ (icons on phones), which
 * holds **Archive**; an archived vendor shows **Restore vendor** instead. No **Contact** (the
 * details card has the phone and email).
 */
export function VendorHeader({
  vendor: v,
  onEdit,
  onArchive,
  onRestore,
  newPo = false,
  busy,
  onIntent,
}: Props) {
  const badge = headerBadge(v)
  const onIntentRef = useRef(onIntent)
  onIntentRef.current = onIntent
  const actions = useRef<VendorMenuActions>({ archive: () => {}, archiving: false })
  actions.current = { archive: onArchive ?? (() => {}), archiving: busy === 'archive' }
  // The menu's Radix code loads on intent (with the sheet's, so Edit opens at once); its
  // actions are read when it renders.
  const loadMenu = useCallback(() => {
    onIntentRef.current()
    return import('./vendor-menus').then(
      (m): ComponentType<LazyMenuProps> =>
        (props) => <m.VendorMenu {...props} actions={actions.current} />,
    )
  }, [])
  return (
    <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1
            tabIndex={-1}
            className="min-w-0 break-words font-heading font-semibold text-[22px] leading-tight tracking-[-0.02em] outline-hidden sm:text-2xl"
          >
            {v.name}
          </h1>
          {badge && <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>}
        </div>
        <Facts vendor={v} />
      </div>
      <div className="flex shrink-0 items-center gap-2">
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
            Restore vendor
          </Button>
        )}
        {onEdit && (
          <Button
            variant="outline"
            onClick={onEdit}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            aria-label="Edit vendor"
            title="Edit vendor"
            className="max-md:size-11"
          >
            <PencilIcon aria-hidden />
            <span className="max-md:hidden">Edit vendor</span>
          </Button>
        )}
        {newPo && <NewPoButton vendor={v} />}
        {onArchive && (
          <LazyMenu load={loadMenu} className={menuTrigger} label="More actions">
            <EllipsisIcon aria-hidden className="size-4" />
          </LazyMenu>
        )}
      </div>
    </header>
  )
}

/**
 * New purchase order for this vendor: the PO page asks which project. An expired registration
 * refuses new POs (plan §2), so the button is off and its title says why.
 */
function NewPoButton({ vendor: v }: { vendor: VendorDetail }) {
  const r = v.registration
  const expired =
    r?.state === 'expired'
      ? `${v.name}'s ${registrationBodyName(r.body, r.bodyOther)} registration expired on ${formatDate(r.expiresOn)}. Upload the renewed certificate to raise a PO.`
      : null
  const label = (
    <>
      <ClipboardPlusIcon aria-hidden />
      <span className="max-md:hidden">New purchase order</span>
    </>
  )
  if (expired) {
    return (
      <Button
        disabled
        aria-label="New purchase order"
        aria-describedby="new-po-off"
        className="max-md:size-11"
      >
        {label}
        <span id="new-po-off" className="sr-only">
          {expired}
        </span>
      </Button>
    )
  }
  return (
    <Button asChild className="max-md:size-11">
      <Link
        to="/purchase-orders/$poId"
        params={{ poId: 'new' }}
        search={{ vendor: v.id }}
        aria-label="New purchase order"
        title="New purchase order"
      >
        {label}
      </Link>
    </Button>
  )
}

/**
 * "Cement and blocks · Vendor · RC 1029384 · TIN ••••0001 · VAT registered": the TIN masked as
 * on Tax details and the bill (the full number is in Edit vendor).
 */
function Facts({ vendor: v }: { vendor: VendorDetail }) {
  const facts = [tradesLine(v.trades), rolesLine(v.roles), v.rcNumber]
  return (
    <p className="text-pretty text-[13px] text-muted-foreground tabular-nums">
      {facts.filter(Boolean).join(' · ')}
      {v.tin ? (
        <> · {taxIdMaskText('company_tin', companyTinLast4(v.tin))}</>
      ) : (
        v.kind === 'company' && (
          <>
            {' · '}
            <span className="font-semibold text-status-amber-fg">No TIN</span>
          </>
        )
      )}
      {v.vatRegistered && <> · VAT registered</>}
    </p>
  )
}

/**
 * Archived, or the registration closest to expiry when it needs a look: "CORBON expires
 * 16 Dec 2026", "COREN expired 7 Oct 2026". From the server's state and the date, never this
 * device's clock, so it can't contradict the list or the banner.
 */
function headerBadge(v: VendorDetail): { label: string; tone: StatusTone } | null {
  if (v.archivedAt) return { label: 'Archived', tone: 'slate' }
  const r: RegistrationSummary | null = v.registration
  if (!r || r.state === 'valid') return null
  const body = registrationBodyName(r.body, r.bodyOther)
  const date = formatDate(r.expiresOn)
  return r.state === 'expired'
    ? { label: `${body} expired ${date}`, tone: 'rose' }
    : { label: `${body} expires ${date}`, tone: 'amber' }
}
