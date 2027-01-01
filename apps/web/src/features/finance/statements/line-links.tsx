import { useQueryClient } from '@tanstack/react-query'
import { dueDateText, type StatementLineRow } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Button } from '@vento/ui/ui/button'
import { LinkIcon, LoaderCircleIcon } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { client } from '@/lib/orpc'
import { refreshStatements } from './statement-queries'

type Target = { receiptId: string } | { settlementId: string }
type Candidate = { key: string; target: Target; label: string; detail: string }

/** The receipts and settlements a line could be (rule 1, rule 2), in the words the sheet shows. */
export function linkCandidates(line: StatementLineRow): Candidate[] {
  return line.candidates.flatMap((c): Candidate[] => {
    if (c.kind === 'receipt') {
      return [
        {
          key: c.id,
          target: { receiptId: c.id },
          label: `Link to ${c.number}`,
          detail: `${c.buyerName} · received ${dueDateText(c.receivedOn)}`,
        },
      ]
    }
    // A settlement Paystack posted to another account is never linked (rule 2b).
    if (c.kind === 'settlement' && !c.otherAccount) {
      return [
        {
          key: c.id,
          target: { settlementId: c.id },
          label: `Link to the ${dueDateText(c.settledOn)} settlement`,
          detail: 'Paystack settlement · nothing posts again',
        },
      ]
    }
    return []
  })
}

/**
 * **Link** (plan §2 rule 7): the line is money already in the books, a receipt recorded by hand
 * or a Paystack settlement. Linking posts nothing. The first candidate is the primary when the
 * rules found exactly one.
 */
export function LineLinks({
  line,
  extra = [],
  onDone,
}: {
  line: StatementLineRow
  /** A possible duplicate the server named on Match: linking it is the way through. */
  extra?: Candidate[]
  onDone: () => void
}) {
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const all = [...extra, ...linkCandidates(line).filter((c) => !extra.some((e) => e.key === c.key))]
  if (all.length === 0) return null
  const single = all.length === 1

  async function link(c: Candidate) {
    if (busy) return
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setBusy(c.key)
    setError(null)
    try {
      await client.statements.link({ lineId: line.id, ...c.target })
      await refreshStatements(queryClient)
      toast.success(`${c.label.replace(/^Link to /, 'Linked to ')}`)
      onDone()
    } catch (caught) {
      setError(caught)
      void refreshStatements(queryClient)
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-label="Link to money already recorded" className="flex flex-col gap-2">
      {all.map((c) => (
        <div key={c.key} className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 text-[13px] text-muted-foreground">{c.detail}</span>
          <Button
            type="button"
            variant={single ? 'default' : 'outline'}
            onClick={() => void link(c)}
            disabled={busy !== null}
            aria-busy={busy === c.key || undefined}
            className="max-md:h-11 max-md:w-full"
          >
            {busy === c.key ? (
              <LoaderCircleIcon aria-hidden className="animate-spin" />
            ) : (
              <LinkIcon aria-hidden />
            )}
            {c.label}
          </Button>
        </div>
      ))}
      <SaveErrorAlert error={error} />
    </section>
  )
}

export type LinkCandidate = Candidate
