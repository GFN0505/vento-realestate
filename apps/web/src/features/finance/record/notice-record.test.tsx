import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { dueDateText, type ReceiptDraft } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { noticeItem } from '../transfers/transfers.fixture'
import { ACCOUNT, poundDraft } from './fx.fixture'
import { noticeLines, noticeStart, seenWords } from './notice-start'
import { RecordForm } from './record-form'
import { startValues, touched } from './record-values'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
  useBlocker: () => ({ status: 'idle' }),
}))
const api = vi.hoisted(() => ({ record: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { finance: { receipts: api } } }
})
vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

holdNetwork()
beforeEach(() => {
  api.record.mockReset()
})

const TODAY = '2027-01-02'
const OTHER = '0190c0de-0000-7000-8000-0000000000b2'

/** Adaeze's naira sale, taking money into Access ··4410 or Wema ··6789. */
const draft: ReceiptDraft = poundDraft({
  currency: 'NGN',
  lastRate: null,
  cbnRate: null,
  subscription: { ...poundDraft().subscription, number: 'SUB-0142', buyerName: 'Adaeze Okonkwo' },
  accounts: [
    {
      id: OTHER,
      bankName: 'Access Bank',
      accountName: 'VG',
      accountNumber: '0000004410',
      currency: 'NGN',
    },
    {
      id: ACCOUNT,
      bankName: 'Wema Bank',
      accountName: 'VG',
      accountNumber: '0123456789',
      currency: 'NGN',
    },
  ],
})

describe('Record receipt from a notice', () => {
  it('starts with the amount, day, reference and the account the buyer was shown', () => {
    const start = noticeStart(draft, noticeItem(), startValues(draft, TODAY, OTHER))
    expect(start).toMatchObject({
      amount: '2479167.00',
      receivedOn: '2026-12-30',
      method: 'bank_transfer',
      collectionAccountId: ACCOUNT,
      bankReference: 'FT26364ABC',
    })
    // Nothing typed yet: closing asks nothing.
    expect(touched(start, start)).toBe(false)
    expect(seenWords(draft, start)).toBe('I’ve seen ₦2,479,167.00 in Wema Bank ··6789')
  })

  it('needs the tick, which names the amount being recorded, and sends the notice with it', async () => {
    api.record.mockReturnValue(new Promise(() => {}))
    const guard = { current: null }
    renderWithMe(
      <RecordForm
        d={draft}
        today={TODAY}
        guard={guard}
        onChange={null}
        onClose={() => {}}
        onHeld={() => {}}
        notice={noticeItem()}
      />,
      testMe('finance'),
    )
    expect(screen.getByText('Adaeze says they sent ₦2,479,167.00 on 30 Dec 2026.')).toBeVisible()
    const amount = screen.getByLabelText('Amount')
    await userEvent.clear(amount)
    await userEvent.type(amount, '2479000')
    expect(
      screen.getByText('Adaeze said ₦2,479,167.00. You’re recording ₦2,479,000.00.'),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /^Record ₦2,479,000\.00 receipt$/ }))
    expect(screen.getByText("Tick that you've seen the money in the bank")).toBeVisible()
    expect(api.record).not.toHaveBeenCalled()
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'I’ve seen ₦2,479,000.00 in Wema Bank ··6789' }),
    )
    await userEvent.click(screen.getByRole('button', { name: /^Record ₦2,479,000\.00 receipt$/ }))
    expect(api.record).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: '2479000.00',
        transferNoticeId: noticeItem().id,
        seenInBank: true,
        collectionAccountId: ACCOUNT,
      }),
    )
  })

  it('renames the tick when the amount or the account changes after ticking', async () => {
    renderWithMe(
      <RecordForm
        d={draft}
        today={TODAY}
        guard={{ current: null }}
        onChange={null}
        onClose={() => {}}
        onHeld={() => {}}
        notice={noticeItem()}
      />,
      testMe('finance'),
    )
    await userEvent.click(screen.getByRole('checkbox', { name: /^I’ve seen ₦2,479,167\.00 in/ }))
    const amount = screen.getByLabelText('Amount')
    await userEvent.clear(amount)
    await userEvent.type(amount, '100')
    expect(
      screen.getByRole('checkbox', { name: 'I’ve seen ₦100.00 in Wema Bank ··6789' }),
    ).toBeVisible()
    expect(screen.queryByRole('checkbox', { name: /₦2,479,167\.00/ })).toBeNull()
  })

  it('takes the tick off when the amount or the account changes, so Record asks again', async () => {
    renderWithMe(
      <RecordForm
        d={draft}
        today={TODAY}
        guard={{ current: null }}
        onChange={null}
        onClose={() => {}}
        onHeld={() => {}}
        notice={noticeItem()}
      />,
      testMe('finance'),
    )
    await userEvent.click(screen.getByRole('checkbox', { name: /^I’ve seen ₦2,479,167\.00 in/ }))
    const amount = screen.getByLabelText('Amount')
    await userEvent.clear(amount)
    await userEvent.type(amount, '2479000')
    expect(screen.getByRole('checkbox', { name: /^I’ve seen ₦2,479,000\.00 in/ })).not.toBeChecked()
    await userEvent.click(screen.getByRole('button', { name: /^Record ₦2,479,000\.00 receipt$/ }))
    expect(screen.getByText("Tick that you've seen the money in the bank")).toBeVisible()
    expect(api.record).not.toHaveBeenCalled()
  })

  it('says when the date moved to the day the sale was made', () => {
    const early = noticeItem({ sentOn: '2026-01-01' })
    const start = noticeStart(draft, early, startValues(draft, TODAY, OTHER))
    expect(start.receivedOn).toBe(draft.subscription.createdOn)
    expect(noticeLines(early, start, draft)).toContain(
      `Dated ${dueDateText(draft.subscription.createdOn)}, the day the sale was made.`,
    )
  })
})
