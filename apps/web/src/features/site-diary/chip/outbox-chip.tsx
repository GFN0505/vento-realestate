import { cn } from '@vento/ui/lib/utils'
import { lazy, Suspense, useState } from 'react'
import { useMe } from '@/features/preview/use-effective-permissions'
import { chipWords } from './queue-words'
import { useOutbox } from './use-outbox'

// The top bar's outbox chip (spec, Offline; board SiteDiaryMobile): "2 queued" in amber, "Sign in
// to sync", or nothing once everything has synced. It opens the queue sheet.

const QueueSheet = lazy(() => import('./queue-sheet').then((m) => ({ default: m.QueueSheet })))

/** `compact`: the phone top bar's dot and count ("2"), so the title keeps its room. */
export function OutboxChip({ compact = false }: { compact?: boolean }) {
  const me = useMe()
  const owner = me.organization ? { userId: me.user.id, organizationId: me.organization.id } : null
  const entries = useOutbox(owner)
  const [open, setOpen] = useState(false)
  const [used, setUsed] = useState(false)
  const words = entries ? chipWords(entries) : null

  return (
    <>
      {words && (
        <button
          type="button"
          aria-label={words.label}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => {
            setUsed(true)
            setOpen(true)
          }}
          className="group inline-flex h-11 shrink-0 items-center rounded-full outline-hidden focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring md:h-9"
        >
          <span
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full border font-semibold text-xs tabular-nums transition-opacity group-hover:opacity-85 group-active:opacity-70',
              words.tone === 'rose'
                ? 'border-status-rose-border bg-status-rose-bg text-status-rose-fg'
                : 'border-status-amber-border bg-status-amber-bg text-status-amber-fg',
              compact ? 'px-2' : 'px-2.5',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'size-[7px] shrink-0 rounded-full',
                words.tone === 'rose' ? 'bg-status-rose' : 'bg-status-amber',
              )}
            />
            <span aria-hidden={compact || undefined}>{compact ? words.short : words.text}</span>
          </span>
        </button>
      )}
      {used && entries && (
        <Suspense fallback={null}>
          <QueueSheet open={open} onOpenChange={setOpen} entries={entries} />
        </Suspense>
      )}
    </>
  )
}
