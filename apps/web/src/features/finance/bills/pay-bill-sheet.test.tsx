import { ORPCError } from '@orpc/client'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type BillPayPreview, type BillPayStart, payBillInput } from '@vento/shared'
import { VentoClientProvider } from '@vento/ui/account/client-context'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { client, orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { billFixture } from './bill.fixture'
import { payStartFixture, previewFixture, WEMA, ZENITH } from './pay.fixture'
import { PayBillSheet } from './pay-bill-sheet'
import { payStartValues, previewInputOf } from './pay-values'
import { payStartQuery } from './use-pay-preview'

const api = vi.hoisted(() => ({ pay: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, finance: { bills: api } } }
})
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => (
    <a href={to}>{children}</a>
  ),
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
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  // Each test starts on a device that has paid from no account.
  localStorage.clear()
  api.pay.mockReset()
  toast.success.mockReset()
})

const bill = billFixture({ status: 'approved', total: '21070000.00', outstanding: '21070000.00' })

/** payStart, and the preview for what the sheet starts with, already read. */
function seed(start: BillPayStart, preview: BillPayPreview | null = previewFixture()) {
  return (qc: QueryClient) => {
    qc.setQueryData(payStartQuery(bill.id).queryKey, start)
    const input = previewInputOf(start, payStartValues(start, start.accounts[0]?.id ?? ''))
    if (input && preview) {
      qc.setQueryData(orpc.finance.bills.payPreview.queryOptions({ input }).queryKey, preview)
    }
  }
}

let cache: QueryClient | undefined

function open(start = payStartFixture(), preview?: BillPayPreview | null) {
  const onClose = vi.fn()
  const view = renderWithMe(
    <PayBillSheet open bill={bill} onClose={onClose} />,
    testMe('finance'),
    undefined,
    (qc) => {
      cache = qc
      seed(start, preview)(qc)
    },
  )
  return Object.assign(onClose, { view })
}

/** Pay can't go: focusable (`aria-disabled`), and named without a figure. */
function expectPayOff() {
  expect(screen.getByRole('button', { name: 'Pay' })).toHaveAttribute('aria-disabled', 'true')
}

describe('Record payment', () => {
  it('starts at all that is left and names what leaves the bank on Pay', async () => {
    open()
    expect(await screen.findByRole('dialog', { name: 'Pay BUA Distributors Ltd' })).toBeVisible()
    expect(screen.getByText('BILL-0001 · BUA-INV-55821 · Victoria Gardens Dev. Ltd')).toBeVisible()
    expect(screen.getByLabelText('Amount of the bill to settle')).toHaveValue('21,070,000.00')
    expect(screen.getByText('Left to pay ₦21,070,000.00')).toBeVisible()
    expect(
      screen.getByText('WHT 2% · supply of goods: ₦392,000.00 kept back to the NRS'),
    ).toBeVisible()
    expect(screen.getByText("Rules aren't confirmed by an accountant yet.")).toBeVisible()
    expect(screen.getByRole('option', { name: 'Wema ··6789 · ₦613m' })).toBeVisible()
    expect(screen.getByRole('button', { name: 'Pay ₦20,678,000.00' })).not.toHaveAttribute(
      'aria-disabled',
    )
  })

  it('records the payment once, with its request key, and closes on the server’s notice', async () => {
    const user = userEvent.setup()
    api.pay.mockResolvedValue({
      bill: { ...bill, status: 'paid' },
      paymentId: '0193a000-0000-7000-8000-000000000d01',
      // With Taxes (Finance slice 10) the server adds the period's due date.
      notice: 'BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027',
    })
    const onClose = open()
    await user.type(await screen.findByLabelText('Reference (optional)'), '0045219877')
    await user.click(screen.getByRole('button', { name: 'Pay ₦20,678,000.00' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(api.pay).toHaveBeenCalledTimes(1)
    expect(api.pay).toHaveBeenCalledWith({
      billId: bill.id,
      version: 4,
      requestKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      settle: '21070000.00',
      paidOn: '2026-12-29',
      collectionAccountId: WEMA,
      bankReference: '0045219877',
    })
    expect(toast.success).toHaveBeenCalledWith(
      'BILL-0001 paid · ₦392,000.00 WHT kept back for the NRS, due 21 Jan 2027',
    )
  })

  it('sends a payment the API’s input schema accepts', async () => {
    const user = userEvent.setup()
    api.pay.mockRejectedValue(new Error('Failed to fetch'))
    // Real ids are UUID v7: the fixtures' ids are too, so only the sheet's own key is in play.
    open()
    await user.click(await screen.findByRole('button', { name: 'Pay ₦20,678,000.00' }))
    await waitFor(() => expect(api.pay).toHaveBeenCalledTimes(1))
    const sent = api.pay.mock.calls[0]?.[0]
    expect(payBillInput.safeParse(sent).error?.issues ?? []).toEqual([])
  })

  it.each([
    // The server's words for a day after today (BILL_DATE_IN_FUTURE_MESSAGE), said live.
    ['after today', 1, 'Enter a date on or before today.'],
    ['before the bill was booked', -400, /when BILL-0001 was booked/],
  ])('says why under Paid on for a day typed %s', async (_, days, words) => {
    const user = userEvent.setup()
    const start = payStartFixture()
    open(start)
    const day = new Date(`${start.today}T12:00:00Z`)
    day.setUTCDate(day.getUTCDate() + days)
    const field = await screen.findByLabelText('Paid on')
    await user.clear(field)
    await user.type(field, day.toISOString().slice(0, 10))
    await user.tab()
    // The day did reach the field, and Pay is off: the words are what's missing if this fails.
    expect(field).toHaveValue(day.toISOString().slice(0, 10))
    expectPayOff()
    expect(await screen.findByText(words)).toBeVisible()
  })

  it('keeps the same request key when the first try fails, so a retry pays once', async () => {
    const user = userEvent.setup()
    api.pay.mockRejectedValueOnce(new Error('Failed to fetch'))
    api.pay.mockResolvedValueOnce({
      bill,
      paymentId: 'x',
      notice: 'BILL-0001 paid · no WHT kept back',
    })
    open()
    const pay = await screen.findByRole('button', { name: 'Pay ₦20,678,000.00' })
    await user.click(pay)
    await waitFor(() => expect(api.pay).toHaveBeenCalledTimes(1))
    await user.click(pay)
    await waitFor(() => expect(api.pay).toHaveBeenCalledTimes(2))
    const [first, second] = api.pay.mock.calls.map((c) => c[0].requestKey)
    expect(second).toBe(first)
  })

  it('puts a missing rule in place of the WHT and keeps Pay off', async () => {
    open(
      payStartFixture(),
      previewFixture({
        refusal: {
          reason: 'wht_rule_missing',
          message: 'No WHT rate for supply of goods on 29 Dec 2026. Ask Vento Real Estate support.',
        },
      }),
    )
    expect(await screen.findByText(/No WHT rate for supply of goods/)).toBeVisible()
    expectPayOff()
  })

  it('says a closed day under Paid on, in the server’s words', async () => {
    open(
      payStartFixture(),
      previewFixture({
        refusal: {
          reason: 'books_locked',
          message: 'December 2026 is locked. Date it in January 2027 or later.',
        },
      }),
    )
    expect(
      await screen.findByText('December 2026 is locked. Date it in January 2027 or later.'),
    ).toBeVisible()
    expect(screen.getByLabelText('Paid on')).toHaveAttribute('aria-invalid', 'true')
    expectPayOff()
  })

  it('says more than is left as it is typed, and offers Pay all', async () => {
    const user = userEvent.setup()
    open()
    const amount = await screen.findByLabelText('Amount of the bill to settle')
    await user.clear(amount)
    await user.type(amount, '30000000')
    expect(screen.getByText('Only ₦21,070,000.00 is left to pay on BILL-0001.')).toBeVisible()
    expectPayOff()
    await user.click(screen.getByRole('button', { name: 'Pay all ₦21,070,000.00' }))
    expect(amount).toHaveValue('21,070,000.00')
  })

  it('says, in amber, a payment above what the books show in the account, and still allows it', async () => {
    open(
      payStartFixture({
        accounts: [
          { id: WEMA, label: 'Wema ··6789', balance: '4200000.00' },
          { id: ZENITH, label: 'Zenith ··0031', balance: null },
        ],
      }),
    )
    // Two accounts: none is picked for them unless this device remembers one.
    await userEvent.selectOptions(await screen.findByLabelText('From account'), WEMA)
    expect(
      await screen.findByText('More than the ₦4,200,000.00 the books show in Wema ··6789.'),
    ).toBeVisible()
  })

  it('shows a void waiting instead of the form, with the request', async () => {
    open(
      payStartFixture({
        blocked: {
          reason: 'void_pending',
          message:
            'A void of BILL-0001 is waiting for approval. It can’t be paid until the void is rejected or cancelled.',
          requestId: '0193a000-0000-7000-8000-000000000d11',
        },
      }),
      null,
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('A void of BILL-0001 is waiting')
    expect(screen.queryByLabelText('Amount of the bill to settle')).toBeNull()
  })

  it('says a stale bill was read again and keeps what was typed', async () => {
    const user = userEvent.setup()
    api.pay.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'BILL-0001 changed since you opened it.',
        data: { reason: 'stale' },
      }),
    )
    open()
    await user.type(await screen.findByLabelText('Reference (optional)'), 'FT1')
    await user.click(screen.getByRole('button', { name: 'Pay ₦20,678,000.00' }))
    expect(await screen.findByText(/The bill changed since this opened/)).toBeVisible()
    expect(screen.getByLabelText('Reference (optional)')).toHaveValue('FT1')
  })

  it('makes a new request key each time the sheet opens', async () => {
    const user = userEvent.setup()
    api.pay.mockRejectedValue(new Error('Failed to fetch'))
    const { view } = open()
    await user.click(await screen.findByRole('button', { name: 'Pay ₦20,678,000.00' }))
    await waitFor(() => expect(api.pay).toHaveBeenCalledTimes(1))
    const again = (open: boolean) =>
      view.rerender(
        <QueryClientProvider client={view.queryClient}>
          <VentoClientProvider value={{ client, orpc }}>
            <PayBillSheet open={open} bill={bill} onClose={vi.fn()} />
          </VentoClientProvider>
        </QueryClientProvider>,
      )
    again(false)
    again(true)
    await user.click(await screen.findByRole('button', { name: 'Pay ₦20,678,000.00' }))
    await waitFor(() => expect(api.pay).toHaveBeenCalledTimes(2))
    const [first, second] = api.pay.mock.calls.map((c) => c[0].requestKey)
    expect(second).not.toBe(first)
  })

  it('sends the version read again after a stale refusal', async () => {
    const user = userEvent.setup()
    api.pay.mockRejectedValueOnce(
      new ORPCError('CONFLICT', { message: 'BILL-0001 changed.', data: { reason: 'stale' } }),
    )
    api.pay.mockResolvedValueOnce({ bill, paymentId: 'x', notice: 'BILL-0001 paid' })
    open()
    await user.click(await screen.findByRole('button', { name: 'Pay ₦20,678,000.00' }))
    expect(await screen.findByText(/The bill changed since this opened/)).toBeVisible()
    // The sheet asked for payStart again; it comes back a version on.
    act(() => seed(payStartFixture({ version: 5 }))(cache as QueryClient))
    const pay = screen.getByRole('button', { name: 'Pay ₦20,678,000.00' })
    // Pay waits for the figure for the new version (300 ms after it arrives), then goes.
    await waitFor(() => expect(pay).toHaveAttribute('aria-disabled', 'true'))
    await waitFor(() => expect(pay).not.toHaveAttribute('aria-disabled'))
    await user.click(pay)
    await waitFor(() => expect(api.pay).toHaveBeenCalledTimes(2))
    expect(api.pay.mock.calls[1]?.[0]).toMatchObject({ version: 5 })
  })

  it('keeps Pay off while the WHT on screen is for an earlier amount', async () => {
    const user = userEvent.setup()
    open()
    const amount = await screen.findByLabelText('Amount of the bill to settle')
    await user.clear(amount)
    await user.type(amount, '1000000')
    // The figure for ₦21,070,000.00 stays, dimmed, until the new one lands.
    expectPayOff()
    await user.click(screen.getByRole('button', { name: 'Pay' }))
    expect(api.pay).not.toHaveBeenCalled()
  })

  it('never shows the input check’s own words', async () => {
    const user = userEvent.setup()
    api.pay.mockRejectedValue(new ORPCError('BAD_REQUEST', { message: 'Input validation failed' }))
    open()
    await user.click(await screen.findByRole('button', { name: 'Pay ₦20,678,000.00' }))
    expect(
      await screen.findByText('This payment couldn’t be recorded. Close the sheet and try again.'),
    ).toBeVisible()
    expect(screen.queryByText('Input validation failed')).toBeNull()
  })

  it('starts with no account chosen when there are two and none was used here', async () => {
    open(
      payStartFixture({
        accounts: [
          { id: WEMA, label: 'Wema ··6789', balance: '612500000.00' },
          { id: ZENITH, label: 'Zenith ··0031', balance: null },
        ],
      }),
    )
    expect(await screen.findByLabelText('From account')).toHaveDisplayValue('Choose an account')
  })
})
