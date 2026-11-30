import { CopyIcon, ImageOffIcon, RotateCwIcon, Trash2Icon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useOnline } from '@/lib/connection'
import { cn } from '@/lib/utils'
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
}

const dot = { muted: 'bg-status-slate', amber: 'bg-status-amber', rose: 'bg-status-rose' }
const line = {
  muted: 'text-muted-foreground',
  amber: 'text-status-amber-fg',
  rose: 'text-status-rose-fg',
}

/** One queued entry: what, when, size, what it's doing, and the actions its state allows. */
export function QueueRow({ entry, onTryAgain, onCopy, onRemove, onWithoutPhoto, onSignIn }: Props) {
  const online = useOnline()
  const state = entryState(entry, progressOf(entry.clientId), online)
  const refused = entry.status === 'refused'
  const photoRefused = refused && entry.refusal?.reason === 'photo'
  return (
    <li className="flex gap-3 border-t py-3 first:border-t-0">
      <span aria-hidden className={cn('mt-1.5 size-2 shrink-0 rounded-full', dot[state.tone])} />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-medium text-sm">{entryTitle(entry)}</p>
        <p className="truncate text-sm" title={entry.payload.workDone}>
          {entryExcerpt(entry)}
        </p>
        <p className="text-muted-foreground text-xs tabular-nums">{entryMeta(entry)}</p>
        <p className={cn('text-pretty text-xs leading-relaxed', line[state.tone])}>{state.text}</p>
        {(refused || state.retry || entry.status === 'paused') && (
          <div className="mt-1 flex flex-wrap gap-2">
            {state.retry && (
              <Button size="sm" variant="outline" className="max-md:h-11" onClick={onTryAgain}>
                <RotateCwIcon aria-hidden />
                Try again
              </Button>
            )}
            {entry.status === 'paused' && (
              <Button size="sm" variant="outline" className="max-md:h-11" onClick={onSignIn}>
                Sign in
              </Button>
            )}
            {photoRefused && (
              <Button size="sm" variant="outline" className="max-md:h-11" onClick={onWithoutPhoto}>
                <ImageOffIcon aria-hidden />
                Send without this photo
              </Button>
            )}
            {refused && !photoRefused && (
              <Button size="sm" variant="outline" className="max-md:h-11" onClick={onCopy}>
                <CopyIcon aria-hidden />
                Copy text
              </Button>
            )}
            {refused && (
              <Button
                size="sm"
                variant="ghost"
                className="text-destructive hover:text-destructive max-md:h-11"
                onClick={onRemove}
              >
                <Trash2Icon aria-hidden />
                Remove
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  )
}
