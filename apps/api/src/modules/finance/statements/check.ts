import { createHash } from 'node:crypto'
import {
  balanceBreakMessage,
  balanceBreaks,
  balancesOf,
  lineKeyText,
  occurrences,
  type ReadRow,
  readStatementRow,
  type StatementCells,
  type StatementProblem,
} from '@vento/shared'
import { and, asc, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { importJobRows } from '@/db/schema'
import type { ImportJob } from '@/modules/imports/import-jobs'
import type { JobMapping } from './access'

// Reading a staged statement (Finance slice 14 plan §2 rules 2–4): every row again with the
// shared reader, in file order. Rows with no amount are left out and counted; rows that can't be
// read are problems until skipped; with a balance column, a line whose balance doesn't follow from
// the one before is a problem too (a swapped Credit and Debit). Kept lines get their dedupe key
// and their occurrence among identical lines in the file.

export type ReadLine = Extract<ReadRow, { kind: 'line' }> & {
  rowNumber: number
  lineKey: string
  occurrence: number
}

export type ReadJob = {
  lines: ReadLine[]
  leftOut: number
  problems: StatementProblem[]
  /** Problems not skipped: Import waits for them. */
  blocking: number
  order: 'oldest_first' | 'newest_first'
  balances: { opening: string; closing: string } | null
}

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')

export async function readJob(
  tx: DbOrTx,
  job: Pick<ImportJob, 'id' | 'organizationId' | 'mapping'> & { collectionAccountId: string },
  today: string,
): Promise<ReadJob> {
  const style = (job.mapping as JobMapping).style
  const rows = await tx
    .select({
      rowNumber: importJobRows.rowNumber,
      cells: importJobRows.cells,
      status: importJobRows.status,
    })
    .from(importJobRows)
    .where(
      and(eq(importJobRows.organizationId, job.organizationId), eq(importJobRows.jobId, job.id)),
    )
    .orderBy(asc(importJobRows.rowNumber))
  const problems: StatementProblem[] = []
  const kept: (Extract<ReadRow, { kind: 'line' }> & { rowNumber: number })[] = []
  let leftOut = 0
  // Kept lines that come after a row out of the chain: the balance check starts again there.
  const restarts = new Set<number>()
  let gap = false
  for (const r of rows) {
    const skipped = r.status === 'skipped'
    const read = readStatementRow(r.cells as StatementCells, style, today)
    if (read.kind === 'no_amount') {
      leftOut += 1
    } else if (read.kind === 'problem') {
      problems.push({ rowNumber: r.rowNumber, code: read.code, message: read.message, skipped })
      gap = true
    } else if (skipped) {
      gap = true
      // A line skipped after a balance break: still shown, never kept.
      problems.push({
        rowNumber: r.rowNumber,
        code: 'balance_break',
        message: 'Skipped.',
        skipped: true,
      })
    } else {
      if (gap && kept.length > 0) restarts.add(kept.length)
      gap = false
      kept.push({ ...read, rowNumber: r.rowNumber })
    }
  }
  const { order, breaks } = balanceBreaks(kept, restarts)
  const broken = new Set(breaks)
  for (const i of breaks) {
    const line = kept[i]
    const previous = kept[i - 1]
    if (line && previous) {
      problems.push({
        rowNumber: line.rowNumber,
        code: 'balance_break',
        message: balanceBreakMessage(line.rowNumber, previous.rowNumber),
        skipped: false,
      })
    }
  }
  const good = kept.filter((_, i) => !broken.has(i))
  const keys = good.map((l) => sha256(lineKeyText(job.collectionAccountId, l)))
  const counts = occurrences(keys)
  const lines = good.map((l, i) => ({ ...l, lineKey: keys[i] ?? '', occurrence: counts[i] ?? 1 }))
  problems.sort((a, b) => a.rowNumber - b.rowNumber)
  return {
    lines,
    leftOut,
    problems,
    blocking: problems.filter((p) => !p.skipped).length,
    order,
    balances: broken.size === 0 ? balancesOf(good, order) : null,
  }
}
