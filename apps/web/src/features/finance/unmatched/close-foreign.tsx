import { useQueryClient } from '@tanstack/react-query'
import type { UnmatchedItem } from '@vento/shared'
import { Button } from '@vento/ui/ui/button'
import { type ReactNode, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { MATCH_COPY } from './match-words'
import { NoteForm, refreshOnConflict, useOpener } from './note-form'
import { invalidateQueue } from './use-match'

/**
 * Foreign money (plan §2 rule 8, §13 Q5): Vento Real Estate takes naira only through Paystack,
 * so it's refunded there and closed here with a note. It posted nothing, so closing posts
 * nothing; it's final.
 */
export function CloseForeign({
  item,
  onClosed,
  barClassName,
  children,
}: {
  item: UnmatchedItem
  onClosed: () => void
  /** The button and the note: the sheet's bottom bar on phones. */
  barClassName?: string
  /** What Paystack said, between the explanation and the button. */
  children: ReactNode
}) {
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const opener = useOpener()
  const titleId = `close-${item.id}`
  return (
    <>
      <section aria-labelledby={titleId} className="flex flex-col gap-1.5">
        <h3 id={titleId} className="font-heading font-semibold text-sm">
          {MATCH_COPY.closeTitle}
        </h3>
        <p className="text-[13px] text-muted-foreground">{MATCH_COPY.closeWhat}</p>
      </section>
      {children}
      <div className={barClassName}>
        {asking ? (
          <NoteForm
            draftKey={`closed:${item.id}`}
            submitLabel={MATCH_COPY.closeButton}
            onCancel={() => {
              setAsking(false)
              opener.back()
            }}
            onSubmit={async (note) => {
              const refresh = () => invalidateQueue(queryClient)
              await refreshOnConflict(
                () => client.paystack.closeUnmatched({ id: item.id, note }),
                refresh,
              )
              await refresh()
              toast.success(MATCH_COPY.closed)
              onClosed()
            }}
          />
        ) : (
          <Button
            ref={opener.ref}
            type="button"
            variant="outline"
            aria-describedby={titleId}
            onClick={() => setAsking(true)}
            className="self-start max-md:h-12 max-md:w-full"
          >
            {MATCH_COPY.closeForeign}
          </Button>
        )}
      </div>
    </>
  )
}
