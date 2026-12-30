import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

// Decision 0054 (Sales slice 8 plan §8, the review checklist's money section): a reschedule that
// splits a part-paid row moves its allocations to the part row with a second, insert-only
// allocation. Anything that sums or lists a receipt's allocations must skip the one moved away,
// or it counts the money twice. Every non-test file under apps/api/src that names the table is
// classified here; a new one fails until someone decides which it is.
//   per-row      reads allocations by schedule row: correct as is (each row counts its own)
//   per-receipt  reads allocations by receipt: must use notMovedSql or allocationNotMoved
//   writer       inserts (or Undo deletes) allocations
//   first-written  reads a receipt's allocations as first written (`moved_from_allocation_id is
//                null`), so a later move never changes what it reads (the ledger's split)
//   names        only names the table (schema, ANALYZE, the helper itself)

type Kind = 'per-row' | 'per-receipt' | 'writer' | 'names' | 'first-written'

const CLASSIFIED: Readonly<Record<string, Kind>> = {
  'db/schema/receipts.ts': 'names',
  'modules/payments/allocations-sql.ts': 'names',
  'modules/sales/register-import/statistics.ts': 'names',
  'modules/finance/home.service.ts': 'per-row',
  'modules/payments/money-read.ts': 'per-row',
  'modules/payments/reschedule/facts.ts': 'per-row',
  'modules/payments/receipts-read.ts': 'per-receipt',
  'modules/payments/receipt-reverse.approvals.ts': 'per-receipt',
  'modules/payments/receipt-repeat.ts': 'per-receipt',
  'modules/payments/opening-positions.ts': 'writer',
  'modules/payments/receipts.service.ts': 'writer',
  // Finance slice 12: Paystack's own receipts insert their allocations as Record receipt does.
  'modules/finance/paystack/money/paystack-receipt.ts': 'writer',
  'modules/payments/reschedule/apply-rows.ts': 'writer',
  'modules/ledger/split.ts': 'first-written',
  'modules/ledger/openings/worked-out.ts': 'first-written',
}

const src = join(import.meta.dirname, '..')
const TABLE = /\breceipt_allocations\b|\breceiptAllocations\b/
const HELPER = /\b(notMovedSql|allocationNotMoved)\(/g
/**
 * Each place a query reads the table: `.from(receiptAllocations)`, a join on it, or raw
 * `from`/`join receipt_allocations` (bare or interpolated). A per-receipt file needs one helper
 * call per read, so a second query added beside a guarded one fails too (review m-4). A text
 * count, not a parse: it can't tell which read a call guards, but it is cheap and catches the
 * usual slip, a new read copied without the filter.
 */
const READ =
  /\.from\(receiptAllocations\)|\.(?:inner|left|right)?[jJ]oin\(receiptAllocations\b|\b(?:from|join)\s+(?:receipt_allocations\b|\$\{receiptAllocations\})/g
const count = (text: string, re: RegExp) => text.match(re)?.length ?? 0

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) && !/\.test(-world)?\.tsx?$/.test(name) ? [path] : []
  })
}

const touching = sources(src)
  .filter((path) => TABLE.test(readFileSync(path, 'utf8')))
  .map((path) => relative(src, path).split('\\').join('/'))
  .sort()

describe('receipt allocation readers (decision 0054)', () => {
  it('has every first-written reader skip the allocations a move added', () => {
    const files = Object.entries(CLASSIFIED).filter(([, kind]) => kind === 'first-written')
    const unguarded = files.filter(([file]) => {
      const text = readFileSync(join(src, file), 'utf8')
      return count(text, READ) > count(text, /moved_from_allocation_id is null/g)
    })
    expect(unguarded).toEqual([])
  })

  it('classifies every file that names receipt_allocations', () => {
    expect(touching.filter((f) => !(f in CLASSIFIED))).toEqual([])
  })

  it('keeps the table current: every classified file still names it', () => {
    expect(Object.keys(CLASSIFIED).filter((f) => !touching.includes(f))).toEqual([])
  })

  it('has every read of a per-receipt reader skip allocations moved away', () => {
    const perReceipt = Object.entries(CLASSIFIED)
      .filter(([, kind]) => kind === 'per-receipt')
      .map(([file]) => {
        const text = readFileSync(join(src, file), 'utf8')
        return { file, reads: count(text, READ), guarded: count(text, HELPER) }
      })
    // Each has a read to guard (else the pattern missed it), and a helper call per read.
    expect(perReceipt.filter((f) => f.reads === 0)).toEqual([])
    expect(perReceipt.filter((f) => f.guarded < f.reads)).toEqual([])
  })
})
