import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon, ShieldIcon } from 'lucide-react'
import { useId } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { EndNote } from '../end-blocker'
import { routingLine, SHEET_COPY, W } from './reschedule-words'

type Props = {
  /** Something's in the way (said at the top): only **Keep schedule** stays. */
  blocked: boolean
  /** "Needs approval by Finance." from the rule, or null while it loads. */
  chain: string | null
  /** No rule, or nobody else to approve: the engine's sentence, and the button is off. */
  refusedByRule: string | null
  error: unknown
  pending: boolean
  onKeep: () => void
}

/**
 * The sheet's foot, stuck to the bottom on phones: who approves ("Needs approval by Finance. The
 * current schedule stays until then.") or why it can't go, then **Keep schedule** and **Send for
 * approval** (off offline, while sending and when the rule refuses).
 */
export function RescheduleFooter({ blocked, chain, refusedByRule, error, pending, onKeep }: Props) {
  const online = useOnline()
  const offlineId = useId()
  return (
    <SheetFooter>
      {!blocked &&
        (refusedByRule ? <EndNote message={refusedByRule} /> : <SaveErrorAlert error={error} />)}
      {!blocked && chain && !refusedByRule && (
        <p className="flex items-start gap-2 text-[13px]">
          <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          {/* Phones keep the foot short: who approves; the rest is said from 640 px. */}
          <span className="sm:hidden">{chain}</span>
          <span className="max-sm:hidden">{routingLine(chain)}</span>
        </p>
      )}
      {!blocked && !online && (
        // On phones it's the button's description only, so the foot stays one row of buttons.
        <p
          id={offlineId}
          role="status"
          className="text-[13px] text-muted-foreground max-sm:sr-only"
        >
          {SHEET_COPY.offline}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant={blocked ? 'outline' : 'ghost'}
          onClick={onKeep}
          className="max-md:h-11 max-md:flex-1 sm:max-md:flex-none"
        >
          {W.buttons.keep}
        </Button>
        {!blocked && (
          <Button
            type="submit"
            disabled={pending || !online || Boolean(refusedByRule)}
            aria-busy={pending || undefined}
            aria-describedby={online ? undefined : offlineId}
            title={online ? undefined : SHEET_COPY.offline}
            className="max-md:h-11 max-md:flex-1"
          >
            {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {W.buttons.send}
          </Button>
        )}
      </div>
    </SheetFooter>
  )
}
