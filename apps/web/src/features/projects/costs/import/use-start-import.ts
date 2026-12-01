import { useQueryClient } from '@tanstack/react-query'
import { hasHiddenCharacters } from '@vento/shared'
import { useRef, useState } from 'react'
import { SendCancelled, sendRows } from '@/features/import/send-rows'
import { client } from '@/lib/orpc'
import { type Draft, sheetName, stagedRows } from './import-draft'
import { importCountsQuery } from './import-queries'
import { IMPORT_COPY } from './import-words'

export type Sending = { sent: number; total: number; checking: boolean } | null

/** A refusal the page says in its own words before anything is sent. */
export class StartProblem extends Error {}

/**
 * Map → Preview: start the job, send the mapped rows in batches (retrying a dropped connection
 * or the rate limit), then check them all. Returns the job id, or null when it failed (the error
 * kept) or the person left (C1). The started job's id is kept in `started`, so leaving mid-way
 * can discard it even before the rows are all sent.
 */
export function useStartImport(projectId: string) {
  const queryClient = useQueryClient()
  const [sending, setSending] = useState<Sending>(null)
  const [error, setError] = useState<unknown>(null)
  const started = useRef<string | null>(null)

  async function start(draft: Draft, signal: AbortSignal): Promise<string | null> {
    setError(null)
    // The server refuses it too (a schema message); this says what to do about it (T5).
    if (hasHiddenCharacters(draft.file.fileName)) {
      setError(new StartProblem(IMPORT_COPY.hiddenName))
      return null
    }
    const rows = stagedRows(draft)
    setSending({ sent: 0, total: rows.length, checking: false })
    try {
      const { jobId } = await client.projects.boqImport.start({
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
        send: (batch) => client.projects.boqImport.addRows({ jobId, rows: batch }),
        onProgress: (sent) => setSending({ sent, total: rows.length, checking: false }),
      })
      setSending({ sent: rows.length, total: rows.length, checking: true })
      const counts = await client.projects.boqImport.check({ jobId })
      if (signal.aborted) return null
      queryClient.setQueryData(importCountsQuery(jobId).queryKey, counts)
      return jobId
    } catch (caught) {
      if (!(caught instanceof SendCancelled) && !signal.aborted) setError(caught)
      return null
    } finally {
      setSending(null)
    }
  }

  return { start, sending, error, started }
}
