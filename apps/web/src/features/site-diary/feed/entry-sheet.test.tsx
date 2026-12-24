import { ORPCError } from '@orpc/client'
import { act, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { diaryEntryQuery } from './diary-queries'
import { entryFixture } from './entry.fixture'
import { EntrySheet } from './entry-sheet'

const diary = vi.hoisted(() => ({ update: vi.fn() }))
// The unsaved-changes guard's route blocker: no router here.
vi.mock('@tanstack/react-router', () => ({
  useBlocker: () => ({ status: 'idle' }),
  Link: () => null,
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { projects: { diary } },
}))

// Reads other than the seeded ones wait forever: nothing here reaches a network.
beforeEach(() => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise(() => {}))
})
afterEach(() => {
  vi.restoreAllMocks()
})

/** Links good for an hour, so nothing refetches during the test. */
const fresh = (overrides: Parameters<typeof entryFixture>[0] = {}) =>
  entryFixture({ linksExpireAt: new Date(Date.now() + 3_600_000).toISOString(), ...overrides })

function renderSheet(entry = fresh()) {
  return renderWithMe(
    <EntrySheet entryId={entry.id} onClose={vi.fn()} showProject={false} canResolve />,
    testMe('project_manager'),
    undefined,
    (qc) => qc.setQueryData(diaryEntryQuery(entry.id).queryKey, entry),
  )
}

describe('the entry sheet', () => {
  it('says under its heading that a day-old entry is corrected with a new one', () => {
    renderSheet(
      fresh({
        editableUntil: '2026-11-01T00:00:00Z',
        can: { edit: false, archive: false, restore: false, hidePhotos: false },
      }),
    )

    const heading = screen.getByRole('dialog')
    expect(
      within(heading).getByText('This entry is over a day old. Add a new entry to correct it.'),
    ).toBeVisible()
  })

  it('keeps the edit and what was typed when the 24 hours end, and shows the refusal', async () => {
    const entry = fresh({ editableUntil: new Date(Date.now() + 60_000).toISOString() })
    const { queryClient } = renderSheet(entry)
    await userEvent.click(screen.getByRole('button', { name: 'Edit entry' }))
    const work = screen.getByLabelText('Work done')
    await userEvent.clear(work)
    await userEvent.type(work, 'Rebar checked.')

    await act(async () => {
      queryClient.setQueryData(diaryEntryQuery(entry.id).queryKey, {
        ...entry,
        can: { ...entry.can, edit: false },
      })
    })
    diary.update.mockRejectedValue(
      new ORPCError('FORBIDDEN', { message: 'This entry is over a day old.' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(screen.getByLabelText('Work done')).toHaveValue('Rebar checked.')
    expect(await screen.findByRole('alert')).toHaveTextContent('This entry is over a day old.')
  })
})
