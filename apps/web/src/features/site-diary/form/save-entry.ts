import { connection } from '@vento/ui/lib/connection'
import { notify } from '@/lib/notify'
import { DIARY_TOAST } from '../diary-toast'
import { removeEntry, saveEntry } from '../outbox/outbox'
import type { SendNowOutcome } from '../outbox/runner'
import type { Owner } from '../outbox/types'
import type { Fix, PreparedPhoto } from '../photos/prepare'
import { type EntryFormValues, payloadFrom } from './entry-values'
import { rememberChoice } from './remember'
import type { PickedPhoto } from './use-photos'

// Save entry (decision 0031): local first. The entry goes into the outbox, online or not; when
// online the runner sends it at once, and "Entry saved" shows if the server accepts it within
// about 3 seconds. Otherwise it's "Saved on phone · will sync when online", with Undo.

export const ACCEPTED_WITHIN_MS = 3000

export type SaveResult = { clientId: string; accepted: boolean; photosKept: boolean }

type Args = {
  owner: Owner
  values: EntryFormValues
  photos: readonly PickedPhoto[]
  fix: Fix | null
  label: { projectName: string; areaName: string | null }
  /** The runner's sendNow; null when it isn't running (it starts on the next app start). */
  sendNow: ((clientId: string, withinMs: number) => Promise<SendNowOutcome>) | null
  now?: Date
}

export async function saveDiaryEntry(args: Args): Promise<SaveResult> {
  const clientId = crypto.randomUUID()
  const online = connection.isOnline()
  const ready = args.photos.filter((p): p is PickedPhoto & { prepared: PreparedPhoto } =>
    Boolean(p.prepared),
  )
  const { photosKept } = await saveEntry(
    {
      ...args.owner,
      clientId,
      savedAt: (args.now ?? new Date()).toISOString(),
      payload: payloadFrom(
        args.values,
        ready.map((p) => p.key),
        args.fix,
      ),
      label: args.label,
      waited: !online,
    },
    ready.map((p) => p.prepared),
  )
  rememberChoice(args.owner.userId, args.values.projectId, args.values.areaId)
  // A refusal reads as kept on the phone: the queue shows why, with Copy text (decision 0031).
  const accepted =
    online && args.sendNow ? (await args.sendNow(clientId, ACCEPTED_WITHIN_MS)) === 'synced' : false
  return { clientId, accepted, photosKept }
}

/** Undo, before sending starts: false when it's already on its way. */
export function undoSave(clientId: string): Promise<boolean> {
  return removeEntry(clientId, { unlessSending: true })
}

/**
 * The save's toast: "Entry saved" when the server took it, else "Saved on phone · will sync when
 * online" with Undo (which gives the form its text and photos back). Sonner loads on demand.
 */
export function announceSave(result: SaveResult, restore: () => void) {
  notify((toast) => {
    if (!result.photosKept) {
      toast.error(
        "Your phone is full, so the photos weren't kept. The entry was saved without them.",
        DIARY_TOAST,
      )
    }
    if (result.accepted) {
      toast.success('Entry saved', DIARY_TOAST)
      return
    }
    toast('Saved on phone · will sync when online', {
      ...DIARY_TOAST,
      action: {
        label: 'Undo',
        onClick: () =>
          void undoSave(result.clientId).then((undone) => {
            if (undone) restore()
            else toast("It's already sending, so it can't be undone here.", DIARY_TOAST)
          }),
      },
    })
  })
}

export function announceFailure() {
  notify((toast) =>
    toast.error(
      "The entry couldn't be saved on this phone. Your text is still here; try again.",
      DIARY_TOAST,
    ),
  )
}
