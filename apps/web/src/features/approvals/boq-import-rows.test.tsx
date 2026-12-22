import { QueryClient } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import type { ApprovalChange } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { testRequest } from '@/test/approvals'
import { waitingImport } from './boq-import-rows'
import { ChangesTable } from './changes-table'
import { refreshRecords } from './use-decide'

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({ navigate: vi.fn() }) }))

const PROJECT = '0193a000-0000-7000-8000-000000000001'
const JOB = '0193a000-0000-7000-8000-000000000800'

const importChanges: ApprovalChange[] = [
  { field: 'Items', before: null, after: '14 from qs-rev4.csv' },
  { field: 'Superstructure', before: null, after: '12 items · ₦4,000,000' },
  { field: 'Largest line', before: null, after: 'Extra columns · ₦10,000' },
  { field: 'Amount', before: null, after: '₦4,120,000' },
  { field: 'Budget (original ₦3,050,000,000)', before: '₦3,100,000,000', after: '₦3,104,120,000' },
]

function boqImport(overrides: Parameters<typeof testRequest>[0] = {}) {
  return testRequest({
    actionKey: 'projects.boq.change',
    summary: {
      title: 'Victoria Gardens Phase 2 · Import qs-rev4.csv',
      recordLabel: 'qs-rev4.csv',
      recordLink: `/projects/${PROJECT}?tab=boq`,
      amount: null,
      changes: importChanges,
      subjectRef: { kind: 'import_job', change: 'import', jobId: JOB, projectId: PROJECT },
    },
    ...overrides,
  })
}

describe('a BoQ import waiting for approval', () => {
  it('lets its approvers and its maker see the rows, and no one else', () => {
    const rows = { jobId: JOB, projectId: PROJECT }
    expect(waitingImport(boqImport())).toEqual(rows)
    expect(waitingImport(boqImport({ canDecide: false, isOwn: true }))).toEqual(rows)
    expect(waitingImport(boqImport({ canDecide: false }))).toBeNull()
    expect(waitingImport(boqImport({ status: 'approved' }))).toBeNull()
  })

  it('goes by the server’s marker, not the words: never for an Undo or another request', () => {
    const summary = boqImport().summary
    const undo = {
      kind: 'import_job' as const,
      change: 'undo' as const,
      jobId: JOB,
      projectId: PROJECT,
    }
    expect(waitingImport(boqImport({ summary: { ...summary, subjectRef: undo } }))).toBeNull()
    expect(waitingImport(boqImport({ summary: { ...summary, subjectRef: undefined } }))).toBeNull()
    expect(waitingImport(testRequest())).toBeNull()
  })

  it('reads Field · After for an import, the budget as before → after', () => {
    render(<ChangesTable changes={importChanges} adds />)
    const table = screen.getByRole('table', { name: 'What changes' })
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent),
    ).toEqual(['Field', 'After'])
    expect(within(table).getAllByRole('rowheader', { name: 'Largest line' })).toHaveLength(1)
    expect(within(table).getByRole('row', { name: /^Budget/ })).toHaveTextContent(
      '₦3,100,000,000 → ₦3,104,120,000',
    )
  })

  it('reads an Undo as what it removes and the budget, before and after', () => {
    render(
      <ChangesTable
        changes={[
          { field: 'Removes', before: '3 items · ₦10,900,000', after: null },
          {
            field: 'Budget (original ₦3,050,000,000)',
            before: '₦3,100,000,000',
            after: '₦3,089,100,000',
          },
        ]}
      />,
    )
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Field',
      'Before',
      'After',
    ])
    expect(screen.getByRole('row', { name: /^Removes/ })).toHaveTextContent(
      '3 items · ₦10,900,000—',
    )
  })
})

describe('after a decision', () => {
  it('refreshes the BoQ, budget and imports only for a BoQ change', () => {
    const queryClient = new QueryClient()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const boq = { queryKey: orpc.projects.boq.key() }

    refreshRecords(queryClient, 'access.role.update')
    expect(invalidate).not.toHaveBeenCalledWith(boq)
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: orpc.projects.key() })

    refreshRecords(queryClient, 'projects.boq.change')
    expect(invalidate).toHaveBeenCalledWith(boq)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.projects.budget.key() })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: orpc.projects.boqImport.key() })
  })
})
