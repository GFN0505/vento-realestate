import { ORPCError } from '@orpc/client'
import { fireEvent, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SubscriptionDetail } from '@vento/shared'
import { lagosTodayIso } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { type ReactNode, useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { RequerySheet } from './requery-sheet'

const api = vi.hoisted(() => ({ requery: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, paystack: api } }
})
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
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

/** The sheet with a stand-in for closing and opening it (the page's address does it for real). */
function Toggle({ s }: { s: SubscriptionDetail }) {
  const [open, setOpen] = useState(true)
  return (
    <>
      <button type="button" onClick={() => setOpen((o) => !o)}>
        toggle
      </button>
      <RequerySheet open={open} s={s} onClose={vi.fn()} />
    </>
  )
}
const toggle = () => fireEvent.click(screen.getByText('toggle'))

const FOUND = { id: '0190a0c0-0000-7000-8000-000000007002', number: 'RCT-0212' }

let n = 0
/** A new sale each test: the sheet remembers when each sale may be asked again. */
const sale = () =>
  ({
    id: `0190a0c0-0000-7000-8000-00000000600${n++}`,
    number: 'SUB-0142',
    subscribedOn: '2026-06-01',
    currency: 'NGN',
    buyer: { id: 'b', name: 'Adaeze Okonkwo' },
  }) as SubscriptionDetail

const open = (s = sale()) => {
  renderWithMe(<RequerySheet open s={s} onClose={vi.fn()} />, testMe('finance'))
  return s
}
const ask = () => userEvent.click(screen.getByRole('button', { name: 'Ask Paystack' }))

describe('Check for a missed transfer', () => {
  it('asks Paystack about today first, then says it is checking and waits 10 minutes', async () => {
    api.requery.mockResolvedValue({ status: 'asked' })
    const s = open()
    expect(screen.getByLabelText('Paid on')).toHaveValue(lagosTodayIso())
    await ask()
    expect(api.requery).toHaveBeenCalledWith({ subscriptionId: s.id, paidOn: lagosTodayIso() })
    const checking =
      'Paystack is checking. A transfer it finds becomes a receipt within a few minutes.'
    expect(await screen.findByText(checking)).toBeVisible()
    // The sheet says it; no toast on top.
    expect(toast.success).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Ask Paystack' })).toBeDisabled()
    expect(
      screen.getByText(/Paystack can be asked once every 10 minutes\. Try again at/),
    ).toBeVisible()
  })

  it('says it in a toast when the sheet was closed before Paystack answered', async () => {
    let answer: (v: unknown) => void = () => {}
    api.requery.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderWithMe(<Toggle s={sale()} />, testMe('finance'))
    await ask()
    toggle()
    answer({ status: 'asked' })
    await vi.waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        'Paystack is checking. A transfer it finds becomes a receipt within a few minutes.',
      ),
    )
  })

  it('opens clean again: today, and no last answer', async () => {
    api.requery.mockResolvedValue({ status: 'found', receipts: [FOUND] })
    renderWithMe(<Toggle s={sale()} />, testMe('finance'))
    fireEvent.change(screen.getByLabelText('Paid on'), { target: { value: '2026-12-01' } })
    await ask()
    expect(await screen.findByText(/Asked about/)).toBeVisible()
    toggle()
    toggle()
    expect(screen.getByLabelText('Paid on')).toHaveValue(lagosTodayIso())
    expect(screen.queryByText(/Asked about/)).toBeNull()
  })

  it('a found receipt uses up none of the ten minutes', async () => {
    api.requery.mockResolvedValue({ status: 'found', receipts: [FOUND] })
    open()
    await ask()
    await screen.findByText(/Asked about/)
    expect(screen.getByRole('button', { name: 'Ask Paystack' })).toBeEnabled()
  })

  it('names the receipt it found, with a link to it', async () => {
    const receipt = { id: '0190a0c0-0000-7000-8000-000000007001', number: 'RCT-0211' }
    api.requery.mockResolvedValue({ status: 'found', receipts: [receipt] })
    open()
    await ask()
    expect(await screen.findByText('Found it: RCT-0211 recorded.')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Open RCT-0211' })).toHaveAttribute(
      'href',
      `/finance/receipts/${receipt.id}`,
    )
  })

  it('holds the button with the time when Paystack was asked too recently', async () => {
    api.requery.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Paystack can be asked once every 10 minutes. Try again at 14:32.',
        data: {
          reason: 'requery_too_soon',
          retryAt: new Date(Date.now() + 5 * 60_000).toISOString(),
        },
      }),
    )
    open()
    await ask()
    expect(
      await screen.findByText('Paystack can be asked once every 10 minutes. Try again at 14:32.'),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Ask Paystack' })).toBeDisabled()
  })

  it('refuses a day after today under the field, without asking', async () => {
    open()
    const field = screen.getByLabelText('Paid on')
    await userEvent.clear(field)
    await userEvent.type(field, '2099-01-01')
    await ask()
    expect(await screen.findByText('Pick today or an earlier date.')).toBeVisible()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(api.requery).not.toHaveBeenCalled()
  })

  it('refuses a day before the sale', async () => {
    open()
    const field = screen.getByLabelText('Paid on')
    await userEvent.clear(field)
    await userEvent.type(field, '2026-01-05')
    await ask()
    expect(
      await screen.findByText('That date is before SUB-0142 was created (1 Jun 2026).'),
    ).toBeVisible()
  })

  it('keeps the day and says so when Paystack is down', async () => {
    api.requery.mockRejectedValue(
      new ORPCError('SERVICE_UNAVAILABLE', {
        message: "Paystack didn't answer. Try again in a few minutes.",
        status: 503,
        defined: true,
      }),
    )
    open()
    await ask()
    expect(
      await screen.findByText("Paystack didn't answer. Try again in a few minutes."),
    ).toBeVisible()
    expect(screen.getByLabelText('Paid on')).toHaveValue(lagosTodayIso())
    expect(screen.getByRole('button', { name: 'Ask Paystack' })).toBeEnabled()
  })
})
