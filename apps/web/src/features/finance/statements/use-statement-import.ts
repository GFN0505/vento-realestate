import { useQueryClient } from '@tanstack/react-query'
import type { StatementField } from '@vento/shared'
import { useRef, useState } from 'react'
import { type ImportDraft, sheetName, stagedRows } from '@/features/import/import-draft'
import { SendCancelled, sendRows } from '@/features/import/send-rows'
import type { Sending } from '@/features/import/step-footer'
import { client } from '@/lib/orpc'
import { headingsOf, rememberHeadings, statementFields } from './statement-fields'
import { statementPreviewQuery } from './statement-queries'

type AddRows = Parameters<typeof client.statements.addRows>[0]['rows']

/**
 * Map → Preview (decision 0033, as the other imports): start the job on the account, send the
 * mapped cells in batches of 500 (retrying a dropped connection or the rate limit), then read the
 * preview. Returns the job id, or null when it failed (the error kept for the page) or the person
 * left. The file itself never leaves the browser.
 */
export function useStatementImport(accountId: string) {
  const queryClient = useQueryClient()
  const [sending, setSending] = useState<Sending>(null)
  const [error, setError] = useState<unknown>(null)
  const started = useRef<string | null>(null)

  async function start(
    draft: ImportDraft<StatementField>,
    signal: AbortSignal,
  ): Promise<string | null> {
    setError(null)
    const rows = stagedRows(statementFields, draft) as AddRows
    setSending({ sent: 0, total: rows.length, checking: false })
    try {
      const { jobId } = await client.statements.start({
        collectionAccountId: accountId,
        fileName: draft.file.fileName.slice(0, 200),
        fileBytes: draft.file.fileBytes,
        fileSha256: draft.file.fileSha256,
        sheetName: sheetName(draft) || null,
        headerRow: draft.headingRow,
        mapping: draft.mapping,
        headings: headingsOf(draft),
        rowCount: rows.length,
      })
      started.current = jobId
      if (signal.aborted) return null
      await sendRows({
        rows,
        signal,
        send: (batch) => client.statements.addRows({ jobId, rows: batch }),
        onProgress: (sent) => setSending({ sent, total: rows.length, checking: false }),
      })
      setSending({ sent: rows.length, total: rows.length, checking: true })
      const preview = await client.statements.preview({ jobId })
      if (signal.aborted) return null
      queryClient.setQueryData(statementPreviewQuery(jobId).queryKey, preview)
      // Next time on this device the steps skip Map columns when these headings are all found.
      rememberHeadings(accountId, draft)
      return jobId
    } catch (caught) {
      if (!(caught instanceof SendCancelled) && !signal.aborted) setError(caught)
      return null
    } finally {
      setSending(null)
    }
  }

  return { start, sending, error, startedJob: () => started.current }
}
