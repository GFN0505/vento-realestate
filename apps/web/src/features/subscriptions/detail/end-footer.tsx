import type { EndKind } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon, ShieldIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { CANT_END, EndNote } from './end-blocker'
import { END_COPY, endTitle } from './ending-words'

type Props = {
  kind: EndKind
  /** Something's in the way (shown at the top): only **Keep sale** stays. */
  blocked: boolean
  canAct: boolean
  atOnce: boolean
  /** "Needs approval by Finance, then Owner." */
  chain: string | null
  /** The approval rule leaves nobody to approve: "Nobody else can approve this in …". */
  refusedByRule: string | null
  error: unknown
  pending: boolean
  /** The confirm is open, so the spinner sits on its button instead. */
  confirming: boolean
  onKeep: () => void
}

/** The sheet's foot: why it can't go, who approves or that it ends at once, then the buttons. */
export function EndFooter(p: Props) {
  const online = useOnline()
  const sendable = p.canAct && !p.blocked
  return (
    <SheetFooter>
      {!p.blocked &&
        (p.refusedByRule ? (
          <EndNote message={p.refusedByRule} />
        ) : (
          <SaveErrorAlert error={p.error} />
        ))}
      {sendable && p.chain && !p.refusedByRule && (
        <p className="flex items-start gap-2 text-[13px]">
          <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {p.chain} Nothing changes until then.
        </p>
      )}
      {!p.canAct && !p.blocked && <p className="text-[13px] text-muted-foreground">{CANT_END}</p>}
      {sendable && p.atOnce && (
        <p className="text-[13px]">Nothing has been received, so this takes effect at once.</p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant={sendable ? 'ghost' : 'outline'}
          onClick={p.onKeep}
          className="max-md:h-11 max-md:flex-1 sm:max-md:flex-none"
        >
          {END_COPY.keep}
        </Button>
        {sendable && (
          <Button
            type="submit"
            variant={p.atOnce ? 'destructive' : 'default'}
            disabled={p.pending || !online || Boolean(p.refusedByRule)}
            aria-busy={p.pending || undefined}
            title={online ? undefined : "You're offline. Try again when you're back online."}
            className="max-md:h-11 max-md:flex-1"
          >
            {p.pending && !p.confirming && (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            )}
            {p.atOnce ? endTitle(p.kind) : 'Send for approval'}
          </Button>
        )}
      </div>
    </SheetFooter>
  )
}
