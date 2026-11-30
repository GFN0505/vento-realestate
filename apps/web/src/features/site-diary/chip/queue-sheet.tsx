import { useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHandle,
  SheetTitle,
} from '@/components/ui/sheet'
import { notify } from '@/lib/notify'
import { isApplePlatform } from '@/lib/platform'
import { sessionExpired } from '@/lib/session-expired'
import { PHONE_QUERY, useMediaQuery } from '@/lib/use-media-query'
import { dropPhoto, entryPhotos, removeEntry, removeForUser, updateEntry } from '../outbox/outbox'
import type { OutboxEntry } from '../outbox/types'
import { QueueRow } from './queue-row'
import { entryText } from './queue-words'
import { useSendProgress } from './use-outbox'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  entries: OutboxEntry[]
}

const kick = () => void import('../runtime').then((m) => m.kickCurrent())

/** "Waiting to sync" (board SiteDiaryMobile, queue sheet): every queued entry and its state. */
export function QueueSheet({ open, onOpenChange, entries }: Props) {
  useSendProgress()
  const phone = useMediaQuery(PHONE_QUERY)
  const [removing, setRemoving] = useState<OutboxEntry | null>(null)
  const [removingAll, setRemovingAll] = useState(false)
  const n = entries.length

  async function withoutPhoto(entry: OutboxEntry) {
    const refused = (await entryPhotos(entry.clientId)).filter((p) => p.status === 'rejected')
    for (const p of refused) await dropPhoto(entry.clientId, p.position)
    kick()
  }

  async function copy(entry: OutboxEntry) {
    try {
      await navigator.clipboard.writeText(entryText(entry))
      notify((toast) => toast.success('Text copied'))
    } catch {
      notify((toast) => toast.error("Couldn't copy. Select the text in the diary form instead."))
    }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent
          side={phone ? 'bottom' : 'right'}
          className="gap-0 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:w-[min(100vw,440px)]"
        >
          {phone && <SheetHandle />}
          <div className="flex items-center justify-between gap-3 pt-3 pb-2 pr-10">
            <SheetTitle className="font-heading font-semibold text-base">
              Waiting to sync
            </SheetTitle>
          </div>
          <SheetDescription className="sr-only">
            Diary entries saved on this phone that haven't reached Vento Real Estate yet
          </SheetDescription>
          <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
            {entries.length === 0 ? (
              <p className="py-6 text-center text-muted-foreground text-sm">
                Everything has synced.
              </p>
            ) : (
              <ul>
                {entries.map((entry) => (
                  <QueueRow
                    key={entry.clientId}
                    entry={entry}
                    onTryAgain={() =>
                      void updateEntry(entry.clientId, { nextAttemptAt: null }).then(kick)
                    }
                    onCopy={() => void copy(entry)}
                    onRemove={() => setRemoving(entry)}
                    onWithoutPhoto={() => void withoutPhoto(entry)}
                    onSignIn={() => {
                      onOpenChange(false)
                      sessionExpired.open()
                    }}
                  />
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-col gap-2 border-t pt-3 text-muted-foreground text-xs leading-relaxed">
            <p>
              Vento Real Estate retries every 2 minutes and on reconnect. Nothing is lost if the app
              closes.
            </p>
            {isApplePlatform() && (
              <p>
                On iPhone, add Vento Real Estate to your Home Screen, or open it at least once a
                week, so the phone keeps entries that haven't synced.
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              {n > 0 ? (
                <Button
                  variant="ghost"
                  className="text-muted-foreground hover:text-destructive max-md:h-11"
                  onClick={() => setRemovingAll(true)}
                >
                  Remove from this phone
                </Button>
              ) : (
                <span />
              )}
              <Button className="max-md:h-11" onClick={() => onOpenChange(false)}>
                Done
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(next) => !next && setRemoving(null)}
        title="Remove this entry?"
        confirmLabel="Remove entry"
        destructive
        onConfirm={() => {
          const target = removing
          setRemoving(null)
          if (target) void removeEntry(target.clientId)
        }}
      >
        It hasn't reached Vento Real Estate. Its text and photos will be deleted from this phone.
      </ConfirmDialog>
      <ConfirmDialog
        open={removingAll}
        onOpenChange={setRemovingAll}
        title={`Remove ${n === 1 ? '1 entry' : `${n} entries`} from this phone?`}
        confirmLabel={n === 1 ? 'Remove entry' : 'Remove entries'}
        destructive
        onConfirm={() => {
          setRemovingAll(false)
          const owner = entries[0]
          if (owner) void removeForUser(owner.userId, owner.organizationId)
        }}
      >
        {n === 1 ? "It hasn't" : "They haven't"} reached Vento Real Estate. The text and photos will
        be deleted from this phone. An entry that's sending now will finish.
      </ConfirmDialog>
    </>
  )
}
