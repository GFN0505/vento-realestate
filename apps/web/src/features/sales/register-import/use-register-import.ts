import { useQueryClient } from '@tanstack/react-query'
import { hasHiddenCharacters, type RegisterField } from '@vento/shared'
import { useRef, useState } from 'react'
import { type ImportDraft, sheetName, stagedRows } from '@/features/import/import-draft'
import type { ImportFields } from '@/features/import/import-fields'
import { SendCancelled, sendRows } from '@/features/import/send-rows'
import type { Sending } from '@/features/import/step-footer'
import { client } from '@/lib/orpc'
import { refreshAfterRegister, registerCountsQuery } from './register-queries'
import { REGISTER_COPY } from './register-words'

/** A refusal the page says in its own words before anything is sent. */
export class StartRefused extends Error {}

type AddRows = Parameters<typeof client.sales.registerImport.addRows>[0]['rows']

/**
 * Map → Preview: start the job, send the mapped cells in batches (retrying a dropped connection
 * or the rate limit), then check every row. Returns the job id, or null when it failed (the error
 * kept for the page) or the person left. The started job is kept, so leaving mid-way can discard
 * it before the rows are all sent.
 */
export function useRegisterImport(projectId: string, fields: ImportFields<RegisterField>) {
  const queryClient = useQueryClient()
  const [sending, setSending] = useState<Sending>(null)
  const [error, setError] = useState<unknown>(null)
  const started = useRef<string | null>(null)

  async function start(
    draft: ImportDraft<RegisterField>,
    signal: AbortSignal,
  ): Promise<string | null> {
    setError(null)
    // The server refuses it too (a schema message); this says what to do about it.
    if (hasHiddenCharacters(draft.file.fileName)) {
      setError(new StartRefused(REGISTER_COPY.hiddenName))
      return null
    }
    // Only the mapped cells, cut to each field's limit: unmapped columns never leave the browser.
    const rows = stagedRows(fields, draft) as AddRows
    setSending({ sent: 0, total: rows.length, checking: false })
    try {
      const { jobId } = await client.sales.registerImport.start({
        projectId,
        fileName: draft.file.fileName.slice(0, 200),
        fileBytes: draft.file.fileBytes,
        fileSha256: draft.file.fileSha256,
        sheetName: sheetName(draft) || null,
        headerRow: draft.headingRow,
        mapping: draft.mapping,
        rowCount: rows.length,
      })
      started.current = jobId
      if (signal.aborted) return null
      await sendRows({
        rows,
        signal,
        send: (batch) => client.sales.registerImport.addRows({ jobId, rows: batch }),
        onProgress: (sent) => setSending({ sent, total: rows.length, checking: false }),
      })
      setSending({ sent: rows.length, total: rows.length, checking: true })
      const counts = await client.sales.registerImport.check({ jobId })
      if (signal.aborted) return null
      queryClient.setQueryData(registerCountsQuery(jobId).queryKey, counts)
      return jobId
    } catch (caught) {
      if (!(caught instanceof SendCancelled) && !signal.aborted) setError(caught)
      return null
    } finally {
      setSending(null)
    }
  }

  /** Leaving mid-way: discards the job (the address's, or the one just started). */
  async function discard(job: string | undefined) {
    const jobId = job ?? started.current
    if (!jobId) return
    try {
      await client.sales.registerImport.discard({ jobId })
    } catch {
      // Unused staged jobs are swept after 24 hours anyway.
    } finally {
      refreshAfterRegister(queryClient)
    }
  }

  return { start, discard, sending, error }
}
