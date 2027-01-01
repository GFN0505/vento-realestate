import type { PaidTwiceRow } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { Button } from '@vento/ui/ui/button'
import { useState } from 'react'
import { useOpener } from '@/features/finance/unmatched/note-form'
import { MarkChecked } from './mark-checked'
import { PaidTwicePair } from './paid-twice-pair'
import { checkTitle, PAID_TWICE_COPY } from './paid-twice-words'

/**
 * One open check: the flag, the two payments side by side, and **Mark checked** for Finance
 * create, opening its form in place. `title` names the sale where the page doesn't.
 */
export function PaidTwiceItem({
  c,
  canCheck,
  title = false,
  onChecked,
  onAnswered,
}: {
  c: PaidTwiceRow
  canCheck: boolean
  title?: boolean
  /** Saved: where focus goes as the check leaves. */
  onChecked: () => void
  /** Checked by someone else first: the words to keep. */
  onAnswered: (words: string) => void
}) {
  const [open, setOpen] = useState(false)
  const opener = useOpener()
  return (
    <article
      aria-label={checkTitle(c)}
      className="flex flex-col gap-3 rounded-[10px] border border-status-amber-border bg-status-amber-bg/40 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StatusBadge tone="amber">{PAID_TWICE_COPY.title}</StatusBadge>
        {title && (
          <span className="min-w-0 truncate font-medium text-[13px] tabular-nums">
            {checkTitle(c)}
          </span>
        )}
      </div>
      <PaidTwicePair c={c} />
      {canCheck &&
        (open ? (
          <MarkChecked
            c={c}
            onChecked={onChecked}
            onAnswered={onAnswered}
            onCancel={() => {
              setOpen(false)
              opener.back()
            }}
          />
        ) : (
          <Button
            ref={opener.ref}
            variant="outline"
            size="sm"
            onClick={() => setOpen(true)}
            className="self-end max-md:h-11"
          >
            {PAID_TWICE_COPY.markChecked}
          </Button>
        ))}
    </article>
  )
}
