import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FxRateRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RATE_ID, rateRow, usedRow } from './fx.fixture'
import type { FxSearch } from './fx-search'
import { FxSheets } from './fx-sheets'

const api = vi.hoisted(() => ({ add: vi.fn(), correct: vi.fn(), withdraw: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, accounting: { fx: { rates: api } } } }
})
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()
beforeEach(() => {
  localStorage.clear()
  api.add.mockReset()
})

function show(search: FxSearch, rows: FxRateRow[], canChange = true) {
  const address = {
    filter: vi.fn(),
    clear: vi.fn(),
    page: vi.fn(),
    correctPage: vi.fn(),
    open: vi.fn(),
    switchTo: vi.fn(),
    close: vi.fn(),
    dropSheet: vi.fn(),
  }
  renderWithMe(
    <FxSheets search={search} rows={rows} settled canAdd canChange={canChange} address={address} />,
    testMe('finance'),
  )
  return address
}

async function addExisting() {
  api.add.mockRejectedValueOnce(
    new ORPCError('CONFLICT', {
      message: "There's already a CBN GBP rate for 24 Dec 2026: ₦1,975.00. Correct it instead.",
      data: { reason: 'rate_exists', rateId: RATE_ID },
    }),
  )
  await userEvent.type(screen.getByLabelText(/^Rate \(₦ per 1/), '1980')
  await userEvent.click(screen.getByRole('button', { name: 'Add rate' }))
  await screen.findByText(/^There's already a CBN GBP rate/)
}

describe('Sheets that must not open, or not offer what would be refused', () => {
  it.each([
    [{ sheet: 'correct', rate: RATE_ID } satisfies FxSearch],
    [{ sheet: 'withdraw', rate: RATE_ID } satisfies FxSearch],
  ])('drops a deep link to %o without Accounting edit for every company', async (search) => {
    const address = show(search, [rateRow()], false)
    await waitFor(() => expect(address.dropSheet).toHaveBeenCalled())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('drops a rate that isn’t in the list (removed, or another organization’s)', async () => {
    const other = '01900000-0000-7000-8000-00000000ffff'
    const address = show({ sheet: 'correct', rate: other }, [rateRow()])
    await waitFor(() => expect(address.dropSheet).toHaveBeenCalled())
  })

  it('doesn’t offer Correct it to someone who may add but not correct', async () => {
    show({ sheet: 'add' }, [], false)
    await addExisting()
    expect(screen.queryByRole('button', { name: 'Correct it' })).toBeNull()
  })

  it('never says nobody has used a rate that a receipt used', async () => {
    show({ sheet: 'correct', rate: RATE_ID }, [usedRow()])
    expect(screen.queryByText(/Nobody has used it yet/)).toBeNull()
  })
})
