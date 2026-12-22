import type { BoqImportJob } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { costId } from '../boq.fixture'
import { historyMeta, historyStatus } from './history-meta'

function job(overrides: Partial<BoqImportJob> = {}): BoqImportJob {
  return {
    id: costId(800),
    fileName: 'qs-rev5.csv',
    status: 'waiting',
    createdBy: { name: 'Kunle Ojo' },
    createdAt: '2026-12-02T03:26:00.000Z',
    importedAt: null,
    importedBy: null,
    undoneAt: null,
    undoneBy: null,
    itemCount: 0,
    total: null,
    undoTotal: null,
    undoUntil: null,
    canUndo: false,
    editedSince: 0,
    approvalRequestId: costId(900),
    lastRequest: null,
    requestedItems: null,
    requestedTotal: null,
    ...overrides,
  }
}

describe('an import in Import history', () => {
  it('shows what a waiting import asks to add, never its 0 items, with the year', () => {
    expect(historyMeta(job({ requestedItems: 3, requestedTotal: '10900000.00' }))).toBe(
      'Kunle Ojo · 2 Dec 2026, 04:26 · 3 items · ₦10,900,000',
    )
  })

  it('reads a rejected import as that outcome', () => {
    const rejected = job({
      status: 'staged',
      requestedItems: 3,
      requestedTotal: '10900000.00',
      approvalRequestId: null,
      lastRequest: {
        requestId: costId(900),
        status: 'rejected',
        by: { name: 'Olumide Bankole' },
        comment: 'Bill 5 double-counts the kerbs',
        at: '2026-12-02T09:00:00.000Z',
      },
    })
    expect(historyStatus(rejected)).toEqual({ tone: 'rose', label: 'Rejected' })
    expect(historyMeta(rejected)).toBe('Kunle Ojo · 2 Dec 2026, 04:26 · 3 items · ₦10,900,000')
    expect(historyStatus(job({ status: 'staged' }))).toEqual({
      tone: 'slate',
      label: 'Not finished',
    })
  })
})
