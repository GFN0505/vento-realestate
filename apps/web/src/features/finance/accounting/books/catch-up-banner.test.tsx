import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BooksRow, CatchUp } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { booksQuery, CATCH_UP_POLL_MS, catchingUp } from './books-queries'
import { CatchUpBanner } from './catch-up-banner'
import { books } from './opening/opening.fixture'

const api = vi.hoisted(() => ({ resumeCatchUp: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, accounting: { books: api } } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.resumeCatchUp.mockReset()
  toast.success.mockReset()
})

const catchUp = (patch: Partial<CatchUp> = {}): CatchUp => ({
  total: 214,
  done: 120,
  through: '2026-12-10',
  finished: false,
  stopped: null,
  ...patch,
})
const started = (c: CatchUp): BooksRow =>
  books({ state: 'started', startedAt: '2026-12-24T10:00:00.000Z', catchUp: c })

const me = testMe('finance', { features: [{ key: 'finance.ledger', earlyAccess: true }] })

describe('Catch-up banner', () => {
  it('shows the progress while it runs, and reads it again only then', () => {
    const b = started(catchUp())
    renderWithMe(<CatchUpBanner b={b} canEdit />, me)
    expect(screen.getByText('Posting records since 1 Dec 2026 · 120 of 214')).toBeVisible()
    expect(screen.getByRole('progressbar', { name: 'Records posted' })).toHaveAttribute(
      'aria-valuenow',
      '120',
    )
    const interval = booksQuery(b.entityId).refetchInterval as (q: {
      state: { data: BooksRow | undefined }
    }) => number | false
    expect(interval({ state: { data: b } })).toBe(CATCH_UP_POLL_MS)
    expect(interval({ state: { data: started(catchUp({ finished: true, done: 214 })) } })).toBe(
      false,
    )
    expect(catchingUp(started(catchUp({ stopped: stop })))).toBe(false)
  })

  it('says where it stopped, and Try again resumes it', async () => {
    const b = started(catchUp({ stopped: stop }))
    api.resumeCatchUp.mockResolvedValue(started(catchUp()))
    const view = renderWithMe(<CatchUpBanner b={b} canEdit />, me)
    expect(screen.getByText(/Posting stopped at receipt RCT-0057/)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(api.resumeCatchUp).toHaveBeenCalledWith({ entityId: b.entityId })
    view.unmount()
    renderWithMe(<CatchUpBanner b={b} canEdit={false} />, me)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('goes away when finished, with one toast if this page watched it', async () => {
    renderWithMe(<Finishing />, me)
    expect(screen.getByRole('progressbar')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Finish' }))
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(toast.success).toHaveBeenCalledTimes(1)
  })
})

/** The page's read of the books turning from running to finished. */
function Finishing() {
  const [done, setDone] = useState(false)
  return (
    <>
      <CatchUpBanner
        b={started(done ? catchUp({ finished: true, done: 214 }) : catchUp())}
        canEdit
      />
      <button type="button" onClick={() => setDone(true)}>
        Finish
      </button>
    </>
  )
}

const stop = {
  at: '2026-12-24T10:05:00.000Z',
  label: 'receipt RCT-0057',
  message: '1100-01 Wema Bank ··6789 is switched off for Victoria Gardens Dev. Ltd.',
}
