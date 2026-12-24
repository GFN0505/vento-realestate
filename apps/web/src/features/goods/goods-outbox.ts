import { fromMilli, GOODS_MESSAGES, toMilli, unitFor } from '@vento/shared'
import { connection } from '@vento/ui/lib/connection'
import { todayInLagos } from '@vento/ui/lib/format'
import { notify } from '@/lib/notify'
import { DIARY_TOAST } from '../site-diary/diary-toast'
import type { PickedPhoto } from '../site-diary/form/use-photos'
import { EntryMovedError, removeEntry, replaceEntry, saveEntry } from '../site-diary/outbox/outbox'
import type { SendNowOutcome } from '../site-diary/outbox/runner'
import type { GoodsEntry, GoodsPayload, OutboxEntry, Owner } from '../site-diary/outbox/types'
import type { PreparedPhoto } from '../site-diary/photos/prepare'
import { quantityWords } from './goods-quantity'
import { type GoodsValues, goodsPayload, type SetupPo } from './goods-values'

// Save delivery (slice 4, decision 0031): local first, as the diary is. The delivery goes into
// the outbox, online or not; online the runner sends it at once: accepted within about 3 seconds
// it's "Delivery saved", refused the form reopens it with why, otherwise it waits on the phone
// (the form's settled state, with Undo).

export const ACCEPTED_WITHIN_MS = 3000

/** "1,200 bags Cement 42.5R" and "and 2 more": the queue row's line. */
export function deliverySummary(payload: GoodsPayload, po: SetupPo): string {
  const first = payload.lines[0]
  const line = po.lines.find((l) => l.id === first?.poLineId)
  if (!first || !line) return ''
  const milli = toMilli(first.accepted) || toMilli(first.rejected ?? '0')
  const unit = unitFor(line.unit, fromMilli(milli))
  const more = payload.lines.length - 1
  return `${quantityWords(milli)} ${unit} ${line.description}${more > 0 ? ` and ${more} more` : ''}`
}

/**
 * What waits on this phone per PO line, in thousandths: accepted only, as only that uses up
 * what's left. A refused delivery holds nothing back (it's edited or removed), nor does the one
 * being edited.
 */
export function queuedByLine(entries: readonly OutboxEntry[], except?: string) {
  const out = new Map<string, number>()
  for (const entry of entries) {
    if (entry.kind !== 'goods' || entry.status === 'refused' || entry.clientId === except) continue
    for (const line of entry.payload.lines) {
      out.set(line.poLineId, (out.get(line.poLineId) ?? 0) + toMilli(line.accepted))
    }
  }
  return out
}

export type SaveResult = { clientId: string; outcome: SendNowOutcome }

type Args = {
  owner: Owner
  po: SetupPo
  values: GoodsValues
  photos: readonly PickedPhoto[]
  organizationName: string
  /** Edit and send again: the refused delivery this one replaces, in the same transaction. */
  editing: GoodsEntry | null
  /** The runner's sendNow; null when it isn't running (it starts on the next app start). */
  sendNow: ((clientId: string, withinMs: number) => Promise<SendNowOutcome>) | null
  now?: Date
}

/**
 * When the delivery happened and whether it waited. Edit and send again keeps the refused one's
 * day, save time and `queued`: it's the same delivery, put right. Only one refused for waiting
 * too long starts again from today, as its message asks.
 */
export function deliveryDates(editing: GoodsEntry | null, now: Date, online: boolean) {
  const stale = editing?.refusal?.message === GOODS_MESSAGES.receivedOnTooOldQueued
  if (editing && !stale) {
    return { savedAt: editing.savedAt, receivedOn: editing.payload.receivedOn, waited: true }
  }
  return { savedAt: now.toISOString(), receivedOn: todayInLagos(now), waited: !online }
}

export async function saveDelivery(args: Args): Promise<SaveResult> {
  const clientId = crypto.randomUUID()
  const online = connection.isOnline()
  const dates = deliveryDates(args.editing, args.now ?? new Date(), online)
  const payload = goodsPayload(args.values, args.po, dates.receivedOn)
  const ready = args.photos
    .map((p) => p.prepared)
    .filter((p): p is PreparedPhoto => p !== undefined)
  const entry = {
    ...args.owner,
    kind: 'goods' as const,
    clientId,
    savedAt: dates.savedAt,
    payload,
    label: {
      projectName: args.po.project.name,
      poId: args.po.id,
      poReference: args.po.reference,
      vendorName: args.po.vendorName,
      summary: deliverySummary(payload, args.po),
      organizationName: args.organizationName,
    },
    waited: dates.waited,
  }
  // Throws EntryMovedError when the refused one is on its way again: nothing is saved.
  if (args.editing) await replaceEntry(args.editing.clientId, entry, ready)
  else await saveEntry(entry, ready)
  const outcome =
    online && args.sendNow ? await args.sendNow(clientId, ACCEPTED_WITHIN_MS) : 'pending'
  return { clientId, outcome }
}

/** Undo, before sending starts: false when it's already on its way. */
export const undoDelivery = (clientId: string) => removeEntry(clientId, { unlessSending: true })

export function announceFailure(error: unknown) {
  notify((toast) =>
    toast.error(
      error instanceof EntryMovedError
        ? "This delivery is already being sent again, so your changes weren't saved. Check Waiting to sync."
        : "The delivery couldn't be saved on this phone. Everything you entered is still here; try again.",
      DIARY_TOAST,
    ),
  )
}
