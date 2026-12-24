import type { SubscriptionDetail } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { CircleAlertIcon, CircleCheckIcon, CircleIcon } from 'lucide-react'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'

function Item({ done, label, detail }: { done: boolean; label: string; detail: string }) {
  const Icon = done ? CircleCheckIcon : CircleIcon
  return (
    <li className="flex items-start gap-2.5 py-2 text-[13px]">
      <Icon
        aria-hidden
        className={cn(
          'mt-0.5 size-4 shrink-0',
          done ? 'text-status-emerald' : 'text-muted-foreground',
        )}
      />
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">
          {label}
          <span className="sr-only">{done ? ': done' : ': not yet'}</span>
        </span>
        <span className="text-muted-foreground text-xs">{detail}</span>
      </span>
    </li>
  )
}

/**
 * What makes an offer active (plan §2): the deposit received and KYC satisfied, whichever comes
 * last. KYC's line needs Compliance view (`kycNeed` is null without it). Warnings sit above.
 */
export function ChecklistCard({ s }: { s: SubscriptionDetail }) {
  const c = s.checklist
  const offered = s.status === 'offered'
  return (
    <section aria-labelledby="checklist-card" className={CARD}>
      <h2 id="checklist-card" className={CARD_TITLE}>
        {offered ? 'Before it goes active' : 'Checklist'}
      </h2>
      {s.warnings.map((w) => (
        <p
          key={w}
          role="note"
          className="flex items-start gap-2 rounded-[10px] border border-status-amber-border bg-status-amber-bg px-3 py-2 text-[13px] text-status-amber-fg"
        >
          <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {w}
        </p>
      ))}
      <ul className="flex flex-col divide-y">
        <Item
          done={c.depositReceived}
          label="Deposit received"
          detail={c.depositReceived ? 'In full' : 'Waiting for the deposit'}
        />
        <Item
          done={c.kycVerified}
          label="KYC verified"
          detail={c.kycVerified ? 'Verified' : (c.kycNeed ?? 'Waiting for KYC')}
        />
      </ul>
    </section>
  )
}
