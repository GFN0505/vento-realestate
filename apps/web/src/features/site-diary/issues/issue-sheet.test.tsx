import { act, screen, waitFor } from '@testing-library/react'
import type { IssueRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { diaryEntryQuery, issueQuery } from '../feed/diary-queries'
import { entryFixture } from '../feed/entry.fixture'
import { IssueSheet } from './issue-sheet'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

// Reads other than the seeded ones wait forever: nothing here reaches a network.
beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}))
})
afterEach(() => {
  vi.restoreAllMocks()
})

const later = () => new Date(Date.now() + 3_600_000).toISOString()
const entry = () => entryFixture({ linksExpireAt: later() })

function issueRow(): IssueRow {
  const e = entry()
  if (!e.issue) throw new Error('The fixture has an issue')
  return {
    ...e.issue,
    project: e.project,
    area: e.area,
    openDays: 1,
    entryId: e.id,
    thumb: null,
    linksExpireAt: null,
  }
}

function renderSheet() {
  const row = issueRow()
  const rendered = renderWithMe(
    <IssueSheet issueId={row.id} onClose={vi.fn()} onOpenEntry={vi.fn()} canResolve />,
    testMe('project_manager'),
    undefined,
    // A shared link: the one issue, as issues.get answers it.
    (qc) => qc.setQueryData(issueQuery(row.id).queryKey, row),
  )
  return { ...rendered, row }
}

describe('the issue sheet', () => {
  it('opens a shared link from the one issue, with Open entry', () => {
    renderSheet()

    expect(screen.getByText('Scaffold on Block B missing toe boards')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Open entry' })).toBeEnabled()
  })

  it('holds Resolve until the entry has loaded', async () => {
    const { queryClient, row } = renderSheet()
    expect(screen.getByRole('button', { name: 'Resolve' })).toBeDisabled()

    act(() => {
      queryClient.setQueryData(diaryEntryQuery(row.entryId).queryKey, entry())
    })

    await waitFor(() => expect(screen.getByRole('button', { name: 'Resolve' })).toBeEnabled())
  })

  it('offers no Resolve once the entry turns out to be archived', async () => {
    const { queryClient, row } = renderSheet()

    act(() => {
      queryClient.setQueryData(diaryEntryQuery(row.entryId).queryKey, {
        ...entry(),
        archivedAt: '2026-11-30T18:10:00Z',
      })
    })

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Resolve' })).toBeNull())
  })
})
