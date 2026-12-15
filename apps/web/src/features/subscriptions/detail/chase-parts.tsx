import { useQuery } from '@tanstack/react-query'
import type { SubscriptionDetail } from '@vento/shared'
import { useFeature } from '@/features/availability/use-available-features'
import { overdueLine } from '@/features/payments/plan-card/plan-card-words'
import { StatementMenu } from '@/features/payments/statement/statement-menu'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { LazyLogCallSheet } from '@/features/sales/overdue/log-call-lazy'
import { contactHistoryQuery } from '@/features/sales/overdue/overdue-queries'
import { LazySendReminderSheet } from '@/features/sales/overdue/send-reminder-lazy'
import { useRemindersOn } from '@/features/sales/overdue/use-reminders-on'
import { can } from '@/lib/permissions'
import type { SubscriptionsSearch } from '../subscriptions-search'
import { useSubscriptionsAddress } from '../use-subscriptions-address'
import { ContactHistoryCard } from './contact-history-card'

/**
 * Who may do what about chasing this sale (Sales slice 7 plan §6; the server decides again):
 * log a call (Sales create, an offered or active sale), send a reminder (Sales edit, an active
 * sale, payments' `finance`), remove a note (Sales edit or Compliance edit), and the statement
 * (`finance`; emailing it is Sales create or Finance edit).
 */
export function useChase(s: SubscriptionDetail) {
  const perms = useEffectiveAccess().permissions
  const money = useFeature('finance')
  return {
    logCall: can(perms, 'sales', 'create') && (s.status === 'offered' || s.status === 'active'),
    remind: money && can(perms, 'sales', 'edit') && s.status === 'active',
    removeNote: can(perms, 'sales', 'edit') || can(perms, 'compliance', 'edit'),
    statement: money,
    emailStatement: can(perms, 'sales', 'create') || can(perms, 'finance', 'edit'),
  }
}

export type Chase = ReturnType<typeof useChase>

/** **Statement** on the Payment plan card. */
export function SaleStatement({ s, chase }: { s: SubscriptionDetail; chase: Chase }) {
  if (!chase.statement) return null
  return (
    <StatementMenu
      sale={{
        subscriptionId: s.id,
        number: s.number,
        buyerName: s.buyer.name,
        emailMasked: s.buyer.emailMasked,
      }}
      canEmail={chase.emailStatement}
      className="max-md:flex-1"
    />
  )
}

/** The *Calls and reminders* card with its two sheets, opened from the address. */
export function ChaseCard({
  s,
  chase,
  sheet,
}: {
  s: SubscriptionDetail
  chase: Chase
  sheet: SubscriptionsSearch['sheet']
}) {
  const address = useSubscriptionsAddress()
  const remindersOn = useRemindersOn()
  // The card reads it too: the same query, already in the cache.
  const promiseOn = useQuery(contactHistoryQuery(s.id)).data?.promiseOn ?? null
  return (
    <>
      <ContactHistoryCard
        subscriptionId={s.id}
        onLogCall={chase.logCall ? address.openLogCall : null}
        onSendReminder={chase.remind ? address.openRemind : null}
        canRemoveNote={chase.removeNote}
      />
      <LazyLogCallSheet
        open={chase.logCall && sheet === 'log-call'}
        sale={{
          subscriptionId: s.id,
          buyerName: s.buyer.name,
          unitNumber: s.unit.number,
          owed: s.money ? overdueLine(s.money) : null,
          promiseOn,
        }}
        remindersOn={remindersOn}
        onClose={address.closeSheet}
      />
      <LazySendReminderSheet
        open={chase.remind && sheet === 'remind'}
        subscriptionIds={[s.id]}
        onSent={() => {}}
        onClose={address.closeSheet}
      />
    </>
  )
}
