import { useOnline } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LoaderCircleIcon, SendIcon } from 'lucide-react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { PROCUREMENT_COPY } from './procurement-words'
import type { SaveIntent } from './use-po-save'

type Props = {
  pending: SaveIntent | null
  error: unknown
  /** "Send for approval" when a rule applies at this total, else "Issue PO". */
  primary: string
  /** Nobody else can approve it: sending would be refused. */
  blocked: boolean
  /** Rates or who approves are still being worked out: the primary waits. */
  checking?: boolean
  onDraft: () => void
}

/**
 * **Save draft** and the primary (the form's submit), with the last refusal above them. Phones:
 * a sticky bar above the tabs. Offline both are off and say why; what was typed stays.
 */
export function PoFormFooter({ pending, error, primary, blocked, checking, onDraft }: Props) {
  const online = useOnline()
  const busy = pending !== null
  return (
    <div className="flex flex-col gap-3 max-md:fixed max-md:inset-x-0 max-md:bottom-(--tabbar-height) max-md:z-30 max-md:border-t max-md:bg-background/95 max-md:px-4 max-md:py-2">
      <SaveErrorAlert error={error} />
      {!online && <p className="text-muted-foreground text-xs">{PROCUREMENT_COPY.offlinePo}</p>}
      <div className="flex gap-2 md:justify-end">
        <Button
          type="button"
          variant="outline"
          onClick={onDraft}
          disabled={busy || !online || checking}
          aria-busy={pending === 'draft' || undefined}
          className="max-md:h-11 max-md:flex-1"
        >
          {pending === 'draft' && <LoaderCircleIcon aria-hidden className="animate-spin" />}
          {PROCUREMENT_COPY.saveDraft}
        </Button>
        <Button
          type="submit"
          disabled={busy || !online || blocked || checking}
          aria-busy={pending === 'send' || checking || undefined}
          className="max-md:h-11 max-md:flex-[2]"
        >
          {pending === 'send' ? (
            <LoaderCircleIcon aria-hidden className="animate-spin" />
          ) : (
            <SendIcon aria-hidden />
          )}
          {primary}
        </Button>
      </div>
    </div>
  )
}
