import { ORPCError } from '@orpc/client'
import { focusManager } from '@tanstack/react-query'
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { RemitStartInput } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RemitSheet } from './remit-sheet'
import { NRS_KEY, REQUEST, remitStartFixture, WEMA, ZENITH } from './taxes.fixture'

const api = vi.hoisted(() => ({ remit: vi.fn(), start: vi.fn(), email: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return {
    ...real,
    client: {
      ...real.client,
      finance: { taxes: { remit: api.remit, emailCreditNotes: api.email } },
    },
  }
})
// The real read's options (no refetch on focus, the figure kept while a day is read), with
// the call answered here.
vi.mock('./taxes-queries', async (importOriginal) => {
  const real = await importOriginal<typeof import('./taxes-queries')>()
  return {
    ...real,
    remitStartQuery: (input: RemitStartInput) => ({
      ...real.remitStartQuery(input),
      queryKey: ['t-start', input.paidOn ?? 'today'],
      queryFn: () => api.start(input),
      retry: false,
    }),
  }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
}))
vi.mock('@/lib/use-sheet-guard', () => ({
  useSheetGuard: () => ({
    asking: false,
    ask: vi.fn(),
    keepEditing: vi.fn(),
    discard: vi.fn(),
    release: vi.fn(),
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
})

const FINANCE = testMe('finance')

function open(start = remitStartFixture()) {
  api.start.mockResolvedValue(start)
  const onClose = vi.fn()
  renderWithMe(
    <RemitSheet
      open
      periodKey={{ ...NRS_KEY }}
      companyName="Victoria Gardens Dev. Ltd"
      onClose={onClose}
    />,
    FINANCE,
  )
  return onClose
}

const record = () => screen.getByRole('button', { name: /^Record .*remittance$/ })
const reference = () => screen.getByRole('textbox', { name: 'NRS receipt reference' })

describe('Record remittance', () => {
  it('leads with the figure for today, the tax office and company in the title', async () => {
    open()
    expect(await screen.findByText('₦892,000.00 from 2 payments to 2 vendors')).toBeVisible()
    expect(screen.getByRole('dialog', { name: 'Remit WHT to the NRS' })).toBeVisible()
    expect(screen.getByText('December 2026 · Victoria Gardens Dev. Ltd')).toBeVisible()
    expect(screen.getByText('Payments up to 29 Dec 2026 · due 21 Jan 2027')).toBeVisible()
    expect(record()).toHaveTextContent('Record ₦892,000.00 remittance')
    // The only account is chosen for you.
    expect(screen.getByRole('combobox', { name: 'From account' })).toHaveValue(WEMA)
  })

  it('reads the figure again for another day, and sends what it shows', async () => {
    open()
    await screen.findByText('₦892,000.00 from 2 payments to 2 vendors')
    api.start.mockResolvedValueOnce(
      remitStartFixture({ paidOn: '2026-12-20', amount: '392000.00', count: 1, vendors: 1 }),
    )
    fireEvent.change(screen.getByLabelText('Paid on'), { target: { value: '2026-12-20' } })
    expect(await screen.findByText('₦392,000.00 from 1 payment to 1 vendor')).toBeVisible()
    expect(api.start).toHaveBeenLastCalledWith(expect.objectContaining({ paidOn: '2026-12-20' }))
    api.remit.mockResolvedValue({ remittanceId: 'r', notice: 'Recorded', creditNotes: 1 })
    await userEvent.type(reference(), 'NRS-1')
    await userEvent.click(record())
    await waitFor(() =>
      expect(api.remit).toHaveBeenCalledWith(
        expect.objectContaining({
          paidOn: '2026-12-20',
          expectedAmount: '392000.00',
          expectedCount: 1,
          reference: 'NRS-1',
          collectionAccountId: WEMA,
          requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
        }),
      ),
    )
  })

  it('asks for the reference before anything goes', async () => {
    open()
    await screen.findByText('₦892,000.00 from 2 payments to 2 vendors')
    await userEvent.click(record())
    expect(await screen.findByText('Add the NRS receipt reference.')).toBeVisible()
    await waitFor(() => expect(reference()).toHaveFocus())
    expect(api.remit).not.toHaveBeenCalled()
  })

  it('records once, toasts the server’s notice with Email credit notes, and closes', async () => {
    api.remit.mockResolvedValue({
      remittanceId: 'r1',
      notice: 'December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready',
      creditNotes: 2,
    })
    const onClose = open()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'NRS receipt reference' }),
      'NRS-WHT-1',
    )
    await userEvent.click(record())
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.remit).toHaveBeenCalledTimes(1)
    expect(toast.success).toHaveBeenCalledWith(
      'December WHT to the NRS recorded · ₦892,000.00 · 2 credit notes ready',
      { action: expect.objectContaining({ label: 'Email credit notes' }) },
    )
  })

  it('with two accounts and none used before, asks which one', async () => {
    open(
      remitStartFixture({
        accounts: [
          { id: WEMA, label: 'Wema ··6789', balance: '612500000.00' },
          { id: ZENITH, label: 'Zenith ··1120', balance: '500000.00' },
        ],
      }),
    )
    const from = await screen.findByRole('combobox', { name: 'From account' })
    expect(from).toHaveValue('')
    await userEvent.selectOptions(from, ZENITH)
    // ₦892,000 is more than the books show in Zenith: said, not refused.
    expect(screen.getByText(/the books show in Zenith/)).toBeVisible()
  })

  it('when the figure changed, keeps what was typed and reads it again', async () => {
    api.remit.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message:
          'The WHT to remit changed while you were looking. Check the new figure and try again.',
        data: { reason: 'stale' },
      }),
    )
    open()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'NRS receipt reference' }),
      'NRS-WHT-1',
    )
    api.start.mockResolvedValue(remitStartFixture({ amount: '932000.00', count: 3, vendors: 3 }))
    await userEvent.click(record())
    expect(await screen.findByText('₦932,000.00 from 3 payments to 3 vendors')).toBeVisible()
    expect(screen.getByText(/changed while you were looking/)).toBeVisible()
    expect(reference()).toHaveValue('NRS-WHT-1')
  })

  it('a reversal waiting says so with a link to the request, nothing lost', async () => {
    api.remit.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'A reversal of this month’s remittance is waiting for approval.',
        data: { reason: 'reversal_waiting', requestId: REQUEST },
      }),
    )
    open()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'NRS receipt reference' }),
      'NRS-WHT-1',
    )
    await userEvent.click(record())
    expect(await screen.findByText(/is waiting for approval/)).toBeVisible()
    expect(reference()).toHaveValue('NRS-WHT-1')
  })

  it('puts a refusal for the day at Paid on', async () => {
    api.remit.mockRejectedValue(
      new ORPCError('BAD_REQUEST', {
        message: 'Books are locked through 31 Dec 2026. Pick a later day.',
        data: { reason: 'books_locked' },
      }),
    )
    open()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'NRS receipt reference' }),
      'NRS-WHT-1',
    )
    await userEvent.click(record())
    expect(
      await screen.findByText('Books are locked through 31 Dec 2026. Pick a later day.'),
    ).toBeVisible()
    await waitFor(() => expect(screen.getByLabelText('Paid on')).toHaveFocus())
  })

  it('refused on opening: the words, not the form', async () => {
    open(
      remitStartFixture({
        amount: '0.00',
        count: 0,
        blocked: {
          reason: 'nothing_to_remit',
          message: 'Nothing is left to remit for December.',
          requestId: null,
        },
      }),
    )
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Nothing is left to remit for December.',
    )
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('with no account to remit from, says where to add one', async () => {
    open(remitStartFixture({ accounts: [] }))
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Victoria Gardens Dev. Ltd has no NGN bank account to remit from.',
    )
  })

  it('a failed read offers Try again', async () => {
    api.start.mockRejectedValue(new Error('offline'))
    renderWithMe(
      <RemitSheet open periodKey={{ ...NRS_KEY }} companyName={null} onClose={vi.fn()} />,
      FINANCE,
    )
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeVisible()
  })

  it('a refusal at Record keeps the form and what was typed, saying why at Paid on', async () => {
    api.remit.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Nothing is left to remit for December.',
        data: { reason: 'nothing_to_remit' },
      }),
    )
    open()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'NRS receipt reference' }),
      'NRS-KEEP',
    )
    // The read again says the same: refused. The form stays, the words at Paid on.
    api.start.mockResolvedValue(
      remitStartFixture({
        amount: '0.00',
        count: 0,
        blocked: {
          reason: 'nothing_to_remit',
          message: 'Nothing is left to remit for December.',
          requestId: null,
        },
      }),
    )
    await userEvent.click(record())
    await waitFor(() => expect(api.start).toHaveBeenCalledTimes(2))
    expect(await screen.findAllByText('Nothing is left to remit for December.')).not.toHaveLength(0)
    expect(reference()).toHaveValue('NRS-KEEP')
    expect(screen.getByLabelText('Paid on')).toHaveAccessibleDescription(
      /Nothing is left to remit for December/,
    )
  })

  it('sends the same request key on a retry, and a new one when the sheet opens again', async () => {
    api.remit.mockRejectedValueOnce(new Error('Failed to fetch'))
    api.remit.mockResolvedValue({ remittanceId: 'r', notice: 'Recorded', creditNotes: 0 })
    open()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'NRS receipt reference' }),
      'NRS-KEY',
    )
    await userEvent.click(record())
    await waitFor(() => expect(api.remit).toHaveBeenCalledTimes(1))
    await userEvent.click(record())
    await waitFor(() => expect(api.remit).toHaveBeenCalledTimes(2))
    const [first, second] = api.remit.mock.calls.map(([input]) => input.requestKey)
    expect(second).toBe(first)
    cleanup()
    open()
    await userEvent.type(
      await screen.findByRole('textbox', { name: 'NRS receipt reference' }),
      'NRS-KEY',
    )
    await userEvent.click(record())
    await waitFor(() => expect(api.remit).toHaveBeenCalledTimes(3))
    expect(api.remit.mock.calls[2]?.[0].requestKey).not.toBe(first)
  })

  it('doesn’t read the figure again by itself when the window comes back', async () => {
    open()
    await screen.findByText('₦892,000.00 from 2 payments to 2 vendors')
    act(() => focusManager.setFocused(false))
    act(() => focusManager.setFocused(true))
    await new Promise((r) => setTimeout(r, 20))
    expect(api.start).toHaveBeenCalledTimes(1)
    focusManager.setFocused(undefined)
  })
})
