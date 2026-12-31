import { ORPCError } from '@orpc/client'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { unmatchedReasonWords, unmatchedWhatToDo } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { closedRow, itemFixture, rowFixture } from './unmatched.fixture'
import { UnmatchedPanel, UnmatchedSheet } from './unmatched-item'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params = {},
    children,
  }: {
    to: string
    params?: Record<string, string>
    children: ReactNode
  }) => <a href={to.replace(/\{-\$(\w+)\}/, (_m, key: string) => params[key] ?? '')}>{children}</a>,
}))
const read = vi.hoisted(() => ({ item: vi.fn() }))
vi.mock('./unmatched-queries', () => ({
  unmatchedItemQuery: (id: string) => ({
    queryKey: ['unmatched-item', id],
    queryFn: () => read.item(id),
    retry: false,
  }),
}))

holdNetwork()
beforeEach(() => {
  read.item.mockReset()
  toast.success.mockReset()
})

const ledger = { features: [{ key: 'finance.ledger' as const, earlyAccess: false }] }
const sales = { features: [{ key: 'sales' as const, earlyAccess: false }] }

describe("A payment's details", () => {
  it('says why it is here, what to do, and what Paystack said', async () => {
    const row = closedRow(2)
    read.item.mockResolvedValue(
      itemFixture(row, {
        whatToDo:
          "SUB-0098 was cancelled on 12 Dec 2026. It's held in suspense until it's matched to another sale.",
      }),
    )
    renderWithMe(<UnmatchedSheet id={row.id} onClose={vi.fn()} />, testMe('finance', sales))
    const sheet = await screen.findByRole('dialog', { name: '₦2,479,167.00 · 12 Dec 2026' })
    // The chip says why; the line under it says what happened and what to do.
    expect(await within(sheet).findByText('Sale closed')).toBeVisible()
    expect(within(sheet).queryByText('SUB-0098 was cancelled')).toBeNull()
    expect(
      within(sheet).getByText(/cancelled on 12 Dec 2026\. It's held in suspense/),
    ).toBeVisible()
    expect(within(sheet).getByText('12 Dec 2026, 14:32')).toBeVisible()
    expect(within(sheet).getByText('Transfer to a dedicated account')).toBeVisible()
    expect(within(sheet).getByRole('link', { name: 'Femi Adebayo' })).toHaveAttribute(
      'href',
      `/contacts/${row.buyer?.id}`,
    )
    expect(within(sheet).getByRole('link', { name: 'SUB-0098' })).toHaveAttribute(
      'href',
      `/sales/subscriptions/${row.sale?.id}`,
    )
    // Opened without the page's match context (or by Finance view): read-only.
    expect(within(sheet).queryByRole('button', { name: /match/i })).toBeNull()
  })

  it('names the buyer and sale without links for someone without Sales', async () => {
    const row = closedRow(2)
    read.item.mockResolvedValue(itemFixture(row))
    renderWithMe(<UnmatchedPanel id={row.id} />, testMe('finance'))
    expect(await screen.findByText('Femi Adebayo')).toBeVisible()
    expect(screen.queryByRole('link', { name: 'Femi Adebayo' })).toBeNull()
  })

  it('copies the whole reference', async () => {
    const user = userEvent.setup()
    const row = rowFixture(1)
    read.item.mockResolvedValue(itemFixture(row))
    renderWithMe(<UnmatchedSheet id={row.id} onClose={vi.fn()} />, testMe('finance'))
    await user.click(await screen.findByRole('button', { name: 'Copy reference' }))
    expect(await navigator.clipboard.readText()).toBe(row.reference)
    expect(toast.success).toHaveBeenCalledWith('Reference copied')
  })

  it('links the suspense entry for Accounting view only', async () => {
    const row = rowFixture(1)
    const entryId = '0190a0c0-0000-7000-8000-000000000901'
    read.item.mockResolvedValue(itemFixture(row, { posted: { entryId } }))
    renderWithMe(<UnmatchedPanel id={row.id} />, testMe('owner', ledger))
    expect(await screen.findByRole('link', { name: 'Open journal' })).toHaveAttribute(
      'href',
      `/finance/accounting/journals/${entryId}`,
    )
  })

  it('says so when the payment has left the queue', async () => {
    read.item.mockRejectedValue(new ORPCError('NOT_FOUND', { message: 'Not found' }))
    renderWithMe(<UnmatchedPanel id={rowFixture(1).id} />, testMe('finance'))
    expect(
      await screen.findByText("This payment isn't in Unmatched money in any more."),
    ).toBeVisible()
  })

  it('asks to pick a payment when none is picked', () => {
    renderWithMe(<UnmatchedPanel id={undefined} />, testMe('finance'))
    expect(screen.getByText('Pick a payment to see what happened and what to do.')).toBeVisible()
  })
})

describe("Each reason's words", () => {
  const base = {
    receivedOn: '2026-10-28',
    amount: '100.00',
    currency: 'USD',
    buyerName: 'Adaeze Okonkwo',
    sale: null,
    postedOn: '2026-11-01',
  }
  it.each([
    [
      'currency_not_ngn',
      'Paid in USD',
      'Paystack took $100.00. Vento Real Estate takes naira only through Paystack. Refund it in Paystack, then close it here.',
    ],
    [
      'books_locked',
      'October 2026 is locked',
      "Paid on 28 Oct 2026, and October 2026 is locked. It's held in suspense from 1 Nov 2026.",
    ],
    [
      'no_open_sale',
      'Adaeze Okonkwo has no open sale',
      /Adaeze Okonkwo has no open sale in this company/,
    ],
  ] as const)('%s', (reason, line, todo) => {
    const facts = { ...base, reason }
    expect(unmatchedReasonWords(facts)).toBe(line)
    expect(unmatchedWhatToDo(facts)).toMatch(todo)
  })
})
