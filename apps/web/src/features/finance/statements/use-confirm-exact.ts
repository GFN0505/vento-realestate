import { useQueryClient } from '@tanstack/react-query'
import { CONFIRM_BATCH, type ConfirmLinesOutput, type StatementLineRow } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { sendRows } from '@/features/import/send-rows'
import { client } from '@/lib/orpc'
import { refreshStatements } from './statement-queries'
import { confirmedText } from './statement-words'

/** Lines read a call while gathering the Exact tab. */
const READ_PAGE = 100

type Progress = { done: number; total: number }
export type Skipped = ConfirmLinesOutput['skipped']

/** Every naira line on the Exact tab, as the page would read it (its digest goes back). */
export async function exactLines(
  statementId: string,
  read = client.statements.lines,
): Promise<StatementLineRow[]> {
  const out: StatementLineRow[] = []
  for (let page = 1; ; page += 1) {
    const got = await read({ statementId, tab: 'exact', page, pageSize: READ_PAGE })
    out.push(...got.items.filter((l) => l.currency === 'NGN'))
    if (page * READ_PAGE >= got.total || got.items.length === 0) return out
  }
}

/**
 * **Confirm all exact matches** (plan §2 rule 6): the Exact tab's naira lines, sent 25 at a time
 * with the digest each was read with. A batch that fails on a weak connection is sent again after
 * a growing pause (a line already confirmed answers as done); one that still fails stops the
 * loop with **Try again**, which reads the tab afresh, so nothing is confirmed twice. Lines that
 * changed meanwhile are skipped and stay on the page with the server's words.
 */
export function useConfirmExact(statementId: string, confirm = client.statements.confirm) {
  const queryClient = useQueryClient()
  const [progress, setProgress] = useState<Progress | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [skipped, setSkipped] = useState<Skipped>([])
  const running = useRef(false)

  async function run() {
    if (running.current) return
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    running.current = true
    setError(null)
    setSkipped([])
    let matched = 0
    let receipts = 0
    const left: Skipped = []
    // Busy from the first click: the tab is read before the first batch goes.
    setProgress({ done: 0, total: 0 })
    try {
      const lines = await exactLines(statementId)
      setProgress({ done: 0, total: lines.length })
      await sendRows({
        rows: lines,
        batchSize: CONFIRM_BATCH,
        send: async (batch) => {
          const out = await confirm({
            lineIds: batch.map((l) => l.id),
            expected: Object.fromEntries(batch.map((l) => [l.id, l.digest])),
          })
          matched += out.done.length
          receipts += out.done.filter((d) => d.match === 'receipt_recorded').length
          left.push(...out.skipped)
        },
        onProgress: (done) => setProgress({ done, total: lines.length }),
      })
      if (matched > 0 || left.length > 0) {
        toast.success(confirmedText(matched, receipts, left.length))
      }
      setSkipped(left)
    } catch (caught) {
      setSkipped(left)
      setError(caught)
    } finally {
      running.current = false
      setProgress(null)
      await refreshStatements(queryClient)
    }
  }

  return { run, progress, error, skipped, running: progress !== null }
}
