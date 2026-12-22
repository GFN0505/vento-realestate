import type { Page } from '@playwright/test'
import { rpc } from './site-diary-feed'

/*
 * Stages and imports a BoQ through the API as the signed-in person, for specs whose subject is
 * what happens after (history, Undo, limits), not the wizard itself.
 */

type Row = { rowNumber: number; cells: Record<string, string> }

export const itemRows = (count: number, from = 2): Row[] =>
  Array.from({ length: count }, (_, i) => ({
    rowNumber: from + i,
    cells: {
      description: `Item ${from + i}`,
      unit: 'nr',
      quantity: String((i % 9) + 1),
      rate: String(100 + (i % 50)),
      phase: 'Substructure',
    },
  }))

const MAPPING = { description: 'A', unit: 'B', quantity: 'C', rate: 'D', phase: 'E' }

/** A distinct 64-hex fingerprint per name. */
const sha = (name: string) => Buffer.from(name).toString('hex').padEnd(64, '0').slice(0, 64)

export async function stageJob(
  page: Page,
  projectId: string,
  fileName: string,
  rows: Row[] = itemRows(3),
): Promise<string> {
  const started = await rpc<{ jobId?: string }>(page, 'projects/boqImport/start', {
    projectId,
    fileName,
    fileBytes: 1000,
    fileSha256: sha(fileName),
    sheetName: null,
    headerRow: 1,
    mapping: MAPPING,
    rowCount: rows.length,
  })
  if (!started.jobId) throw new Error(`start failed: ${JSON.stringify(started)}`)
  for (let at = 0; at < rows.length; at += 500) {
    await rpc(page, 'projects/boqImport/addRows', {
      jobId: started.jobId,
      rows: rows.slice(at, at + 500),
    })
  }
  await rpc(page, 'projects/boqImport/check', { jobId: started.jobId })
  return started.jobId
}

export async function importJob(
  page: Page,
  projectId: string,
  fileName: string,
  rows?: Row[],
): Promise<string> {
  const jobId = await stageJob(page, projectId, fileName, rows)
  const done = await rpc<{ job?: { id: string }; code?: string }>(
    page,
    'projects/boqImport/commit',
    { jobId },
  )
  if (!done.job) throw new Error(`commit failed: ${JSON.stringify(done)}`)
  return jobId
}
