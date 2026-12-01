import { ORPCError } from '@orpc/client'
import { BOQ_FIELD_SYNONYMS } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { findHeadingRow } from './heading-row'
import { columnLetter, fileColumns, mappedRows, suggestMapping } from './mapping'
import { SendCancelled, sendRows } from './send-rows'

const QS_FILE = [
  ['Victoria Gardens Phase 2', '', '', '', '', ''],
  ['Bill of quantities · rev 3', '', '', '', '', ''],
  ['', '', '', '', '', ''],
  ['Item', 'Description', 'Unit', 'Qty', 'Rate (₦)', 'Amount (₦)'],
  ['', 'Bill No. 2: Substructure', '', '', '', ''],
  ['2.1', 'Cement for foundations', 'bag', '1575', '8600', '13545000'],
  ['', '', '', '', '', ''],
  ['2.2', 'Y12 rebar', 'tonne', '12.5', '1150000', '14375000'],
]

describe('reading a QS file', () => {
  it('finds the heading row under a title block', () => {
    expect(findHeadingRow(QS_FILE, BOQ_FIELD_SYNONYMS)).toBe(4)
    expect(findHeadingRow([['', ''], ['Just text']], BOQ_FIELD_SYNONYMS)).toBe(2)
  })

  it('names columns as a spreadsheet does', () => {
    expect([0, 25, 26, 51, 701, 702].map(columnLetter)).toEqual(['A', 'Z', 'AA', 'AZ', 'ZZ', 'AAA'])
  })

  it('matches columns from their headings, each column once, with a sample', () => {
    const columns = fileColumns(QS_FILE, 4)
    expect(columns[1]).toEqual({
      letter: 'B',
      heading: 'Description',
      sample: 'Bill No. 2: Substructure',
    })
    expect(suggestMapping(columns, BOQ_FIELD_SYNONYMS)).toEqual({
      itemRef: 'A',
      description: 'B',
      unit: 'C',
      quantity: 'D',
      rate: 'E',
      amount: 'F',
    })
  })

  it("sends only the mapped cells with the file's row numbers, blank rows left out", () => {
    const rows = mappedRows(QS_FILE, 4, { description: 'B', quantity: 'D' }, { description: 10 })
    expect(rows).toEqual([
      { rowNumber: 5, cells: { description: 'Bill No. 2' } },
      { rowNumber: 6, cells: { description: 'Cement for', quantity: '1575' } },
      { rowNumber: 8, cells: { description: 'Y12 rebar', quantity: '12.5' } },
    ])
  })
})

describe('sending staged rows', () => {
  it('sends batches in order and reports progress', async () => {
    const send = vi.fn().mockResolvedValue({})
    const progress: number[] = []
    await sendRows({
      rows: [1, 2, 3, 4, 5],
      send,
      batchSize: 2,
      onProgress: (n) => progress.push(n),
    })
    expect(send.mock.calls.map((c) => c[0])).toEqual([[1, 2], [3, 4], [5]])
    expect(progress).toEqual([2, 4, 5])
  })

  it('sends a batch again after a dropped connection or too many requests, backing off', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockRejectedValueOnce(new ORPCError('TOO_MANY_REQUESTS', { status: 429 }))
      .mockResolvedValue({})
    const wait = vi.fn().mockResolvedValue(undefined)
    await sendRows({ rows: [1], send, wait })
    expect(send).toHaveBeenCalledTimes(3)
    expect(wait.mock.calls.map((c) => c[0])).toEqual([1000, 2000])
  })

  it('waits as long as the rate limit says before trying again', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(
        new ORPCError('TOO_MANY_REQUESTS', { status: 429, data: { retryAfterSeconds: 7 } }),
      )
      .mockResolvedValue({})
    const wait = vi.fn().mockResolvedValue(undefined)
    await sendRows({ rows: [1], send, wait })
    expect(wait).toHaveBeenCalledWith(7000)
  })

  it('stops between batches once the person leaves', async () => {
    const controller = new AbortController()
    const send = vi.fn().mockImplementation(async () => controller.abort())
    await expect(
      sendRows({ rows: [1, 2, 3], send, batchSize: 1, signal: controller.signal }),
    ).rejects.toBeInstanceOf(SendCancelled)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('stops at once on a refusal that another try would not change', async () => {
    const send = vi.fn().mockRejectedValue(new ORPCError('CONFLICT', { message: 'job_not_staged' }))
    await expect(sendRows({ rows: [1], send, wait: vi.fn() })).rejects.toMatchObject({
      code: 'CONFLICT',
    })
    expect(send).toHaveBeenCalledTimes(1)
  })
})
