import { useOnline } from '@vento/ui/lib/connection'
import { cn } from '@vento/ui/lib/utils'
import { Button } from '@vento/ui/ui/button'
import { CopyIcon, ImageOffIcon, PencilIcon, RotateCwIcon, Trash2Icon } from 'lucide-react'
import { progressOf } from '../outbox/progress'
import type { OutboxEntry } from '../outbox/types'
import { entryExcerpt, entryMeta, entryState, entryTitle } from './queue-words'

type Props = {
  entry: OutboxEntry
  onTryAgain: () => void
  onCopy: () => void
  onRemove: () => void
  onWithoutPhoto: () => void
  onSignIn: () => void
  /** A refused delivery: the receive form with its values and photos. */
  onEdit: () => void
}

const dot = { muted: 'bg-status-slate', amber: 'bg-status-amber', rose: 'bg-status-rose' }
const line = {
  muted: 'text-muted-foreground',
  amber: 'text-status-amber-fg',
  rose: 'text-status-rose-fg',
}

const button = 'max-md:h-11'
const remove = 'text-destructive hover:text-destructive max-md:h-11'

/**
 * One queued entry: what, when, size, what it's doing, and the actions its state allows. A
 * refused delivery is put right in the receive form (**Edit and send again**), never copied.
 */
export function QueueRow({
  entry,
  onTryAgain,
  onCopy,
  onRemove,
  onWithoutPhoto,
  onSignIn,
  onEdit,
}: Props) {
  const online = useOnline()
  const state = entryState(entry, progressOf(entry.clientId), online)
  const refused = entry.status === 'refused'
  const goods = entry.kind === 'goods'
  const photoRefused = refused && !goods && entry.refusal?.reason === 'photo'
  const excerpt = entryExcerpt(entry)
  return (
    <li className="flex gap-3 border-t py-3 first:border-t-0">
      <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', dot[state.tone])} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-medium text-sm">{entryTitle(entry)}</p>
        <p className="truncate text-sm" title={goods ? excerpt : entry.payload.workDone}>
          {excerpt}
        </p>
        <p className="text-muted-foreground text-xs tabular-nums">{entryMeta(entry)}</p>
        <p className={cn('text-pretty text-xs leading-relaxed', line[state.tone])}>{state.text}</p>
        {(refused || state.retry || entry.status === 'paused') && (
          <div className="mt-1 flex flex-wrap gap-2">
            {state.retry && (
              <Button size="sm" variant="outline" className={button} onClick={onTryAgain}>
                <RotateCwIcon aria-hidden />
                Try again
              </Button>
            )}
            {entry.status === 'paused' && (
              <Button size="sm" variant="outline" className={button} onClick={onSignIn}>
                Sign in
              </Button>
            )}
            {photoRefused && (
              <Button size="sm" variant="outline" className={button} onClick={onWithoutPhoto}>
                <ImageOffIcon aria-hidden />
                Send without this photo
              </Button>
            )}
            {refused && goods && (
              <Button size="sm" variant="outline" className={button} onClick={onEdit}>
                <PencilIcon aria-hidden />
                Edit and send again
              </Button>
            )}
            {refused && !goods && !photoRefused && (
              <Button size="sm" variant="outline" className={button} onClick={onCopy}>
                <CopyIcon aria-hidden />
                Copy text
              </Button>
            )}
            {refused && (
              <Button size="sm" variant="ghost" className={remove} onClick={onRemove}>
                <Trash2Icon aria-hidden />
                {goods ? 'Remove from this phone' : 'Remove'}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  )
}
