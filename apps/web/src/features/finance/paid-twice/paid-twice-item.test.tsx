import { ORPCError } from '@orpc/client'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { PaidTwiceRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { PaidTwiceItem } from './paid-twice-item'

type Search = Record<string, string | undefined>
vi.mock('@tanstack/react-router', () => ({
  // The top bar's company is in the address: a link built from it keeps it.
  Link: ({
    children,
    search,
  }: {
    children: ReactNode
    search?: Search | ((p: Search) => Search)
  }) => {
    const s = typeof search === 'function' ? search({ entity: 'e1' }) : search
    return <a href={s?.sheet ? `/?entity=${s.entity}&sheet=${s.sheet}` : '/'}>{children}</a>
  },
}))
const api = vi.hoisted(() => ({ checkPaidTwice: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { payments: api } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  api.checkPaidTwice.mockReset()
  toast.success.mockReset()
})

const id = (n: number) => `0190c0de-0000-7000-8000-${String(n).padStart(12, '0')}`

const check: PaidTwiceRow = {
  id: id(1),
  company: { id: id(2), name: 'Victoria Gardens Dev. Ltd' },
  subscription: {
    id: id(3),
    number: 'SUB-0142',
    unitNumber: 'A-14',
    projectName: 'Victoria Gardens Phase 2',
    buyerName: 'Adaeze Okonkwo',
  },
  amount: '2479167.00',
  currency: 'NGN',
  first: { id: id(4), number: 'RCT-0207', receivedOn: '2026-12-30', throughPaystack: false },
  second: { id: id(5), number: 'RCT-0210', receivedOn: '2027-01-01', throughPaystack: true },
  notice: null,
  status: 'open',
  outcome: null,
  note: null,
  checkedBy: null,
  checkedAt: null,
  createdAt: '2027-01-01T10:00:00.000Z',
}

const show = (c = check) =>
  renderWithMe(
    <PaidTwiceItem c={c} canCheck onChecked={() => {}} onAnswered={() => {}} />,
    testMe('finance'),
  )

describe('Paid twice?', () => {
  it('shows the two payments side by side: day, method and receipt', () => {
    show()
    expect(screen.getByText('Paid twice?')).toBeVisible()
    expect(screen.getAllByText('₦2,479,167.00')).toHaveLength(2)
    expect(screen.getByText('30 Dec 2026')).toBeVisible()
    expect(screen.getByText('1 Jan 2027')).toBeVisible()
    expect(screen.getByText('Bank transfer')).toBeVisible()
    expect(screen.getByText('Through Paystack')).toBeVisible()
    expect(screen.getByRole('link', { name: 'RCT-0210' })).toBeVisible()
  })

  it("names the buyer's waiting notice when there's no second receipt", () => {
    show({ ...check, second: null, notice: { id: id(6), sentOn: '2026-12-31' } })
    expect(screen.getByText('Buyer says (not confirmed)')).toBeVisible()
    expect(screen.getByText('31 Dec 2026')).toBeVisible()
  })

  it('offers Reverse on each receipt for "recorded twice", and asks a note for something else', async () => {
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Mark checked' }))
    await userEvent.click(
      screen.getByRole('radio', {
        name: 'One payment was recorded twice. Reverse the wrong receipt.',
      }),
    )
    expect(screen.getByRole('link', { name: 'Reverse RCT-0207' })).toHaveAttribute(
      'href',
      '/?entity=e1&sheet=reverse',
    )
    await userEvent.click(screen.getByRole('radio', { name: 'Something else (say what)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark checked' }))
    expect(screen.getByText('Say what you found')).toBeVisible()
    expect(api.checkPaidTwice).not.toHaveBeenCalled()
  })

  it('sends what Finance found', async () => {
    api.checkPaidTwice.mockResolvedValue({ ...check, status: 'checked' })
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Mark checked' }))
    await userEvent.click(
      screen.getByRole('radio', {
        name: 'The buyer paid twice. The second payment stays as credit on the sale.',
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Mark checked' }))
    expect(api.checkPaidTwice).toHaveBeenCalledWith({
      id: check.id,
      outcome: 'two_payments',
      note: null,
    })
    expect(toast.success).toHaveBeenCalledWith('Marked checked')
  })

  it('says so when someone checked it first', async () => {
    api.checkPaidTwice.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Someone has already checked this. Refresh to see what they found.',
        data: { reason: 'already_checked' },
      }),
    )
    show()
    await userEvent.click(screen.getByRole('button', { name: 'Mark checked' }))
    await userEvent.click(
      screen.getByRole('radio', {
        name: 'The buyer paid twice. The second payment stays as credit on the sale.',
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Mark checked' }))
    expect(
      await screen.findByText('Someone has already checked this. Refresh to see what they found.'),
    ).toBeVisible()
  })
})
