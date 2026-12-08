import { Link } from '@tanstack/react-router'
import { CONTACT_ROLE_LABELS, type ContactDetail, VENDOR_TRADE_LABELS } from '@vento/shared'
import type { ReactNode } from 'react'
import { formatDate } from '@/lib/format'
import { phoneText, placeText, telHref } from './contact-words'

export const CARD = 'flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:p-5'
export const CARD_TITLE = 'font-heading font-semibold text-[15px]'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right font-medium wrap-anywhere">{children}</dd>
    </div>
  )
}

const link =
  'rounded-sm text-link underline-offset-4 outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center'

/** Details (board ContactProfile): only what's known, phone and email as links. */
export function ContactDetails({ contact: c }: { contact: ContactDetail }) {
  const place = placeText(c.country, c.city)
  const company = c.kind === 'company'
  return (
    <section aria-labelledby="contact-details" className={CARD}>
      <h2 id="contact-details" className={CARD_TITLE}>
        Details
      </h2>
      <dl className="flex flex-col divide-y">
        {c.phone && (
          <Row label="Phone">
            <a href={telHref(c.phone)} className={`${link} tabular-nums`}>
              {phoneText(c.phone)}
            </a>
          </Row>
        )}
        {c.email && (
          <Row label="Email">
            <a href={`mailto:${c.email}`} className={link}>
              {c.email}
            </a>
          </Row>
        )}
        {place && <Row label="Lives in">{place}</Row>}
        {c.address && <Row label={company ? 'Registered address' : 'Address'}>{c.address}</Row>}
        {company && c.rcNumber && <Row label="RC number">{c.rcNumber}</Row>}
      </dl>
      {!c.phone && !c.email && !place && !c.address && (
        <p className="text-[13px] text-muted-foreground">No details yet.</p>
      )}
    </section>
  )
}

/** "Chidi" for a person, the whole name for a company. */
const callName = (c: ContactDetail) =>
  c.kind === 'individual' ? (c.name.split(' ')[0] ?? c.name) : c.name

/**
 * Relationships (board ContactProfile): one row per role the viewer may see. A buyer's sales
 * arrive with slice 3; a vendor opens its own page for those who can see vendors.
 */
export function Relationships({
  contact: c,
  canOpenVendor,
}: {
  contact: ContactDetail
  canOpenVendor: boolean
}) {
  const vendorRole = c.roles.find((r) => r === 'vendor' || r === 'contractor')
  return (
    <section aria-labelledby="contact-relationships" className={CARD}>
      <h2 id="contact-relationships" className={CARD_TITLE}>
        Relationships
      </h2>
      <dl className="flex flex-col divide-y">
        {c.buyer && (
          <div className="flex flex-col gap-0.5 py-2 text-[13px] sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <dt className="shrink-0 text-muted-foreground">Buyer</dt>
            <dd className="min-w-0 sm:text-right">
              <span className="block font-medium">
                {c.buyer.archivedAt
                  ? `Archived ${formatDate(c.buyer.archivedAt)}`
                  : `Since ${formatDate(c.buyer.since)}`}
              </span>
              <span className="block text-muted-foreground text-xs">
                Subscriptions appear here once you sell to {callName(c)}.
              </span>
            </dd>
          </div>
        )}
        {c.vendor && vendorRole && (
          <div className="flex flex-col gap-0.5 py-2 text-[13px] sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
            <dt className="shrink-0 text-muted-foreground">
              {c.roles
                .filter((r) => r !== 'buyer')
                .map((r) => CONTACT_ROLE_LABELS[r])
                .join(' and ')}
            </dt>
            <dd className="min-w-0 sm:text-right">
              <span className="block font-medium">
                {c.vendor.trades.map((t) => VENDOR_TRADE_LABELS[t]).join(', ') || '—'}
                {c.vendor.archivedAt && ' · archived'}
              </span>
              {canOpenVendor && (
                <Link
                  to="/vendors/{-$vendorId}"
                  params={{ vendorId: c.id }}
                  preload="intent"
                  className={`${link} text-xs font-semibold`}
                >
                  Open vendor
                </Link>
              )}
            </dd>
          </div>
        )}
      </dl>
    </section>
  )
}
