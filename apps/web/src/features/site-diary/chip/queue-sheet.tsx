import { useNavigate } from '@tanstack/react-router'
import { sessionExpired } from '@vento/ui/account/session-expired'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { isApplePlatform } from '@vento/ui/lib/platform'
import { PHONE_QUERY, useMediaQuery } from '@vento/ui/lib/use-media-query'
import { Button } from '@vento/ui/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHandle, SheetTitle } from '@vento/ui/ui/sheet'
import { useState } from 'react'
import { notify } from '@/lib/notify'
import { kindsWords } from '../outbox/kind-words'
import {
  countKinds,
  dropPhoto,
  entryPhotos,
  removeEntry,
  removeForUser,
  updateEntry,
} from '../outbox/outbox'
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

/**
 * "Waiting to sync" (board SiteDiaryMobile, queue sheet): every queued diary entry and delivery
 * and its state. A refused delivery opens in the receive form (Edit and send again).
 */
export function QueueSheet({ open, onOpenChange, entries }: Props) {
  useSendProgress()
  const navigate = useNavigate()
  const phone = useMediaQuery(PHONE_QUERY)
  const [removing, setRemoving] = useState<OutboxEntry | null>(null)
  const [removingAll, setRemovingAll] = useState(false)
  const n = entries.length
  const all = kindsWords(countKinds(entries.map((e) => e.kind)))
  const asking = removing !== null || removingAll

  async function withoutPhoto(entry: OutboxEntry) {
    const refused = (await entryPhotos(entry.clientId)).filter((p) => p.status === 'rejected')
    for (const p of refused) await dropPhoto(entry.clientId, p.position)
    kick()
  }

  async function copy(entry: OutboxEntry) {
    if (entry.kind !== 'diary') return
    try {
      await navigator.clipboard.writeText(entryText(entry))
      notify((toast) => toast.success('Text copied'))
    } catch {
      notify((toast) => toast.error("Couldn't copy. Select the text in the diary form instead."))
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side={phone ? 'bottom' : 'right'}
        onEscapeKeyDown={(event) => {
          // A confirm is open: Escape is its, whichever layer hears it first. The sheet stays.
          if (!asking) return
          event.preventDefault()
          setRemoving(null)
          setRemovingAll(false)
        }}
        onInteractOutside={(event) => {
          if (asking) event.preventDefault()
        }}
        className="gap-0 px-5 pb-[max(1rem,env(safe-area-inset-bottom))] sm:w-[min(100vw,440px)]"
      >
        {phone && <SheetHandle />}
        <div className="flex items-center justify-between gap-3 pt-3 pb-2 pr-10">
          <SheetTitle className="font-heading font-semibold text-base">Waiting to sync</SheetTitle>
        </div>
        <SheetDescription className="sr-only">
          Diary entries and deliveries saved on this phone that haven't reached Vento Real Estate
          yet
        </SheetDescription>
        <div className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
          {entries.length === 0 ? (
            <p className="py-6 text-center text-muted-foreground text-sm">Everything has synced.</p>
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
                  onEdit={() => {
                    if (entry.kind !== 'goods') return
                    onOpenChange(false)
                    void navigate({
                      to: '/goods/new',
                      search: { po: entry.label.poId, from: entry.clientId },
                    })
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
              On iPhone, add Vento Real Estate to your Home Screen, or open it at least once a week,
              so the phone keeps entries that haven't synced.
            </p>
          )}
          <div className="flex items-center justify-between gap-2">
            {/* A refused entry has its own Remove on its row: no second button for it alone. */}
            {n > 1 || (n === 1 && entries[0]?.status !== 'refused') ? (
              <Button
                variant="ghost"
                className="text-muted-foreground hover:text-destructive max-md:h-11"
                onClick={() => setRemovingAll(true)}
              >
                {n > 1 ? `Remove all ${n} from this phone` : 'Remove from this phone'}
              </Button>
            ) : (
              <span />
            )}
            <Button className="max-md:h-11" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        </div>
        {/* Inside the sheet's layer: Escape closes the confirm, never the sheet under it. */}
        <ConfirmDialog
          open={removing !== null}
          onOpenChange={(next) => !next && setRemoving(null)}
          title={removing?.kind === 'goods' ? 'Remove this delivery?' : 'Remove this entry?'}
          confirmLabel={removing?.kind === 'goods' ? 'Remove delivery' : 'Remove entry'}
          destructive
          onConfirm={() => {
            const target = removing
            setRemoving(null)
            if (target) void removeEntry(target.clientId)
          }}
        >
          {removing?.kind === 'goods'
            ? "It hasn't reached Vento Real Estate. What was received and its photos will be deleted from this phone."
            : "It hasn't reached Vento Real Estate. Its text and photos will be deleted from this phone."}
        </ConfirmDialog>
        <ConfirmDialog
          open={removingAll}
          onOpenChange={setRemovingAll}
          title={`Remove ${all} from this phone?`}
          confirmLabel={`Remove ${all}`}
          destructive
          onConfirm={() => {
            setRemovingAll(false)
            const owner = entries[0]
            if (owner) void removeForUser(owner.userId, owner.organizationId)
          }}
        >
          {n === 1 ? "It hasn't" : "They haven't"} reached Vento Real Estate. What was entered and
          the photos will be deleted from this phone. Anything sending now will finish.
        </ConfirmDialog>
      </SheetContent>
    </Sheet>
  )
}
