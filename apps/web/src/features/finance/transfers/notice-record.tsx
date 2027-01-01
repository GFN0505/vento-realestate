import { useQuery } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'
import { LazyRecordReceipt } from '../record/record-receipt-lazy'
import { focusRowOrHeading, focusWhenSheetsClose, rowsAround } from './focus-next'
import { noticeQuery } from './transfers-queries'

/**
 * **Record receipt** from a notice (`?item=…&sheet=record-receipt`): the receipt sheet filled
 * from it, for Finance create. Cancel goes back to the notice; a recorded receipt closes both and
 * focus moves to the next notice. When it can't open (the notice is received, gone or out of
 * reach, or the member can't record), `onRefused` drops it from the address so the notice's own
 * sheet says why.
 */
export function NoticeRecord({
  id,
  onBack,
  onDone,
  onRefused,
}: {
  id: string | undefined
  onBack: () => void
  onDone: () => void
  onRefused: () => void
}) {
  const creates = can(useEffectiveAccess().permissions, 'finance', 'create')
  const query = useQuery({ ...noticeQuery(id ?? ''), enabled: id !== undefined && creates })
  const notice = query.data
  // Once open it stays open: a notice another receipt answered meanwhile says so in the sheet
  // (`notice_closed`), with everything typed kept, rather than vanishing under the person.
  const held = useRef<string | undefined>(undefined)
  const ready = creates && notice !== undefined && id === notice.id
  const open = ready && (notice.status !== 'received' || held.current === id)
  const refused = id !== undefined && !open && (!creates || ready || query.isError)
  held.current = open ? id : undefined
  const told = useRef<string | undefined>(undefined)
  if (id === undefined) told.current = undefined
  useEffect(() => {
    if (!refused || told.current === id) return
    told.current = id
    onRefused()
  }, [refused, id, onRefused])
  // The rows around this notice, read when the sheet opens: by the time the receipt is recorded
  // the list may already have read again and dropped the row, leaving nothing to count from.
  const around = useRef<string[]>([])
  useEffect(() => {
    if (open) around.current = rowsAround(id)
  }, [open, id])
  const next = useRef<string[] | null>(null)
  return (
    <LazyRecordReceipt
      open={open}
      subscriptionId={notice?.subscription.id}
      notice={notice}
      onClose={onBack}
      onRecorded={() => {
        const now = rowsAround(id)
        next.current = now.length > 0 ? now : around.current
        focusWhenSheetsClose(next.current)
        onDone()
      }}
      onCloseAutoFocus={(event) => {
        if (next.current === null) return
        event.preventDefault()
        focusRowOrHeading(next.current)
        next.current = null
      }}
    />
  )
}
