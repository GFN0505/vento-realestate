import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { booksQuery, openingsQuery } from './books-queries'
import { CompanyBooks } from './company-books'
import { books, round, VICTORIA } from './opening/opening.fixture'

const api = vi.hoisted(() => ({ update: vi.fn(), navigate: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return {
    ...real,
    client: { ...real.client, accounting: { books: { update: api.update } } },
  }
})
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
  useNavigate: () => api.navigate,
  useBlocker: () => ({ status: 'idle' }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.update.mockReset()
  api.navigate.mockReset()
  toast.success.mockReset()
})

/** A start not yet saved (the pre-fill) unless the test says it was. */
function open(patch: Parameters<typeof books>[0] = { ledgerStartOn: null }, bills = false) {
  const b = books(patch)
  const features = [
    { key: 'finance.ledger' as const, earlyAccess: true },
    ...(bills ? [{ key: 'finance.vendor_bills' as const, earlyAccess: true }] : []),
  ]
  renderWithMe(
    <CompanyBooks entityId={VICTORIA} />,
    testMe('finance', { features }),
    undefined,
    (queryClient) => {
      queryClient.setQueryData(booksQuery(VICTORIA).queryKey, b)
      queryClient.setQueryData(openingsQuery(VICTORIA).queryKey, round())
    },
  )
  return b
}

describe('Books settings: Start opening balances', () => {
  it('saves a pre-filled start first, then opens the opening balances, with no toast', async () => {
    const b = open()
    api.update.mockResolvedValue({ ...b, ledgerStartOn: b.suggestedStartOn, version: 3 })
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(api.update).toHaveBeenCalledWith({
      entityId: VICTORIA,
      version: 2,
      ledgerStartOn: '2026-11-30',
    })
    expect(api.navigate).toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it('saves a VAT change together with the pre-filled start, in one call', async () => {
    const b = open()
    api.update.mockResolvedValue({ ...b, ledgerStartOn: b.suggestedStartOn, version: 3 })
    await userEvent.click(screen.getByRole('radio', { name: /Claim back/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(api.update).toHaveBeenCalledTimes(1)
    expect(api.update).toHaveBeenCalledWith({
      entityId: VICTORIA,
      version: 2,
      ledgerStartOn: '2026-11-30',
      vatOnCosts: 'claim_back',
    })
  })

  it('stays on the page, with the start kept, when the save is refused', async () => {
    open()
    api.update.mockRejectedValue(new Error('Books started already'))
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(api.navigate).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeVisible()
  })

  // A VAT change alone is saved too before the page moves on.
  it('saves an unsaved VAT change before opening, when the start was already saved', async () => {
    const b = open({ ledgerStartOn: '2026-11-30' })
    api.update.mockResolvedValue({ ...b, vatOnCosts: 'claim_back', version: 3 })
    await userEvent.click(screen.getByRole('radio', { name: /Claim back/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(api.update).toHaveBeenCalledWith({
      entityId: VICTORIA,
      version: 2,
      vatOnCosts: 'claim_back',
    })
  })
})

describe('Books settings: Small company for WHT', () => {
  it('shows the switch only with bills, and saves it alone', async () => {
    const b = open({ ledgerStartOn: '2026-11-30' }, true)
    api.update.mockResolvedValue({ ...b, whtSmallCompany: true, version: 3 })
    const small = screen.getByRole('switch', { name: 'Small company for WHT' })
    expect(screen.getByText(/Your accountant confirms each year/)).toBeVisible()
    await userEvent.click(small)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(api.update).toHaveBeenCalledWith({
      entityId: VICTORIA,
      version: 2,
      whtSmallCompany: true,
    })
  })

  it('leaves the switch out without bills', () => {
    open({ ledgerStartOn: '2026-11-30' })
    expect(screen.queryByRole('switch', { name: 'Small company for WHT' })).toBeNull()
  })
})
