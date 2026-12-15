import { useQuery } from '@tanstack/react-query'
import type { SubscriptionDetail } from '@vento/shared'
import { NotebookPenIcon, PhoneIcon, SendIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { contactQuery } from '@/features/contacts/contacts-queries'
import { preloadLogCall } from '@/features/sales/overdue/log-call-lazy'
import { telHref } from '@/features/sales/overdue/overdue-row-menu'
import { preloadSendReminder } from '@/features/sales/overdue/send-reminder-lazy'
import { useOnline } from '@/lib/connection'
import { PHONE_QUERY, useMediaQuery } from '@/lib/use-media-query'
import type { Chase } from './chase-parts'

/**
 * On a phone, an overdue sale's chase right under the header (UI review): **Call** the buyer
 * (the phone's dialler; filled, it's the main job here), **Log call** and **Send reminder**. The
 * buyer's number comes from their contact, read only on phones and only for an overdue sale.
 */
export function ChaseStrip({
  s,
  chase,
  onLogCall,
  onRemind,
}: {
  s: SubscriptionDetail
  chase: Chase
  onLogCall: () => void
  onRemind: () => void
}) {
  const online = useOnline()
  const phone = useMediaQuery(PHONE_QUERY)
  const show = phone && s.overdue && (chase.logCall || chase.remind)
  const contact = useQuery({ ...contactQuery(s.buyer.id), enabled: show })
  if (!show) return null
  const number = contact.data?.phone
  return (
    <section aria-label={`Chase ${s.buyer.name}`} className="flex gap-2">
      {number && (
        <Button asChild className="h-11 flex-1">
          <a href={telHref(number)} aria-label={`Call ${s.buyer.name}`}>
            <PhoneIcon aria-hidden />
            Call
          </a>
        </Button>
      )}
      {chase.logCall && (
        <Button
          variant="outline"
          disabled={!online}
          onClick={onLogCall}
          onFocus={preloadLogCall}
          className="h-11 flex-1"
        >
          <NotebookPenIcon aria-hidden />
          Log call
        </Button>
      )}
      {chase.remind && (
        <Button
          variant="outline"
          disabled={!online}
          onClick={onRemind}
          onFocus={preloadSendReminder}
          className="h-11 flex-1"
        >
          <SendIcon aria-hidden />
          Send reminder
        </Button>
      )}
    </section>
  )
}
