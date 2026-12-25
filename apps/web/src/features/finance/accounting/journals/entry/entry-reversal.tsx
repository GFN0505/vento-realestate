import { Link } from '@tanstack/react-router'
import type { EntryDetail } from '@vento/shared'
import { cn } from '@vento/ui/lib/utils'
import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Undo2Icon } from 'lucide-react'
import { ENTRY, keepEntity } from '../journals-table'
import { SOURCE_LINK, TAP } from '../source-link'
import { reversalSentences, splitRefs } from './entry-words'

/** The reversal sentences (plan §2) as one info alert, each JE a link to that entry. */
export function EntryReversal({ e }: { e: EntryDetail }) {
  const sentences = reversalSentences(e)
  if (sentences.length === 0) return null
  return (
    <Alert variant="info" role="none">
      <Undo2Icon aria-hidden />
      <AlertDescription className="flex flex-col gap-1">
        {sentences.map((s) => (
          <p key={s.text} className="tabular-nums">
            {splitRefs(s).map((part, i) =>
              typeof part === 'string' ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed sentence
                <span key={i}>{part}</span>
              ) : (
                <Link
                  key={part.id}
                  to={ENTRY}
                  params={{ entryId: part.id }}
                  search={keepEntity}
                  preload="intent"
                  className={cn(SOURCE_LINK, TAP)}
                >
                  {part.number}
                </Link>
              ),
            )}
          </p>
        ))}
        {e.reason && <p className="text-muted-foreground">Reason: {e.reason}</p>}
      </AlertDescription>
    </Alert>
  )
}
