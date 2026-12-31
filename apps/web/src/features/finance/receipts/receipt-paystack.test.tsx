import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReceiptDetail } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { ReceiptFacts } from './receipt-cards'
import { receivedLine } from './receipt-words'

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))

const REF = 'T7c1kq9vX2mpL0aa'

/** Only what the facts and the header line read. */
const receipt = (patch: Partial<ReceiptDetail> = {}) =>
  ({
    id: '0190a0c0-0000-7000-8000-000000008001',
    number: 'RCT-0207',
    receivedOn: '2026-12-30',
    subscriptionId: '0190a0c0-0000-7000-8000-000000008002',
    subscriptionNumber: 'SUB-0142',
    buyerName: 'Adaeze Okonkwo',
    unitNumber: 'C-09',
    projectName: 'Victoria Gardens',
    entityName: 'Victoria Gardens Dev. Ltd',
    currency: 'NGN',
    method: 'bank_transfer',
    account: { bankName: 'Paystack', accountTail: '' },
    bankReference: REF,
    fx: null,
    note: null,
    duplicateOf: null,
    recordedByName: 'Paystack',
    recordedBy: 'paystack',
    recordedAt: '2026-12-30T10:02:00.000+00:00',
    paystack: { reference: REF, channel: 'dedicated_nuban', paidOn: '2026-12-01', matchedBy: null },
    ...patch,
  }) as ReceiptDetail

describe("A Paystack receipt's page", () => {
  it('says Paystack recorded it, with the whole reference to copy and how it was paid', async () => {
    const user = userEvent.setup()
    render(<ReceiptFacts r={receipt()} />)
    expect(screen.getByText('Recorded by').nextSibling).toHaveTextContent(/^Paystack · /)
    expect(screen.getByText('Transfer to a dedicated account')).toBeVisible()
    expect(screen.getByText(REF)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Copy Paystack reference' }))
    expect(await navigator.clipboard.readText()).toBe(REF)
  })

  it('reads "From Paystack" in the header line, the reference left to the facts', () => {
    expect(
      receivedLine(
        receipt({
          paystack: { reference: REF, channel: 'card', paidOn: '2026-12-01', matchedBy: null },
        }),
      ),
    ).toBe('Received 30 Dec 2026 · From Paystack · Card')
  })

  it('keeps a person’s receipt as it was', () => {
    const r = receipt({
      paystack: null,
      recordedBy: { name: 'Aisha Bello' },
      recordedByName: 'Aisha Bello',
      account: { bankName: 'Wema Bank', accountTail: '··6789' },
      bankReference: 'FT26346XY',
    })
    render(<ReceiptFacts r={r} />)
    expect(screen.getByText('Aisha Bello')).toBeVisible()
    expect(screen.queryByText('Paystack ref')).toBeNull()
    expect(receivedLine(r)).toBe(
      'Received 30 Dec 2026 · Bank transfer · Wema Bank ··6789 · ref FT26346XY',
    )
  })
})
