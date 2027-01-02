import { render, screen, within } from '@testing-library/react'
import type { CollectionAccountRow } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { Balances } from './account-balances'
import { AccountGroups } from './account-groups'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, className }: { to: string; children: ReactNode; className?: string }) => (
    <a href={to} className={className}>
      {children}
    </a>
  ),
}))

const VICTORIA = '0190a000-0000-7000-8000-000000000001'
const PARKVIEW = '0190a000-0000-7000-8000-000000000002'

const account = (patch: Partial<CollectionAccountRow>): CollectionAccountRow => ({
  id: '0190a000-0000-7000-8000-000000000101',
  entityId: VICTORIA,
  entityName: 'Victoria Gardens Dev. Ltd',
  kind: 'bank',
  bankCode: '035',
  bankName: 'Wema Bank',
  accountName: 'Victoria Gardens Dev. Ltd',
  accountNumber: '0123456789',
  currency: 'NGN',
  showOnLetters: true,
  archived: false,
  inUse: true,
  version: 1,
  statementMapping: null,
  waiting: null,
  ...patch,
})

const WEMA = account({})
const GBP = account({
  id: '0190a000-0000-7000-8000-000000000102',
  bankName: 'Zenith Bank',
  accountNumber: '5012345678',
  currency: 'GBP',
})
const PARK = account({
  id: '0190a000-0000-7000-8000-000000000103',
  entityId: PARKVIEW,
  entityName: 'Parkview Residences SPV Ltd',
})

const balances = (patch: Partial<Balances> = {}): Balances => {
  const items = new Map([
    [
      WEMA.id,
      {
        collectionAccountId: WEMA.id,
        balance: { ngn: '612480150.00', currency: null },
        lastEntryOn: '2026-12-24',
        revaluedOn: null,
        laterBooked: false,
      },
    ],
    [
      GBP.id,
      {
        collectionAccountId: GBP.id,
        balance: { ngn: '330162000.00', currency: { code: 'GBP' as const, amount: '168450.00' } },
        lastEntryOn: '2026-12-20',
        revaluedOn: null,
        laterBooked: false,
      },
    ],
  ])
  const companies = new Map([
    [
      VICTORIA,
      {
        entityId: VICTORIA,
        amountNgn: '942642150.00',
        accounts: 2,
        byCurrency: [
          { currency: 'GBP' as const, amount: '168450.00', revaluedOn: null, laterBooked: false },
          {
            currency: 'NGN' as const,
            amount: '612480150.00',
            revaluedOn: null,
            laterBooked: false,
          },
        ],
      },
    ],
  ])
  return {
    of: (id) => items.get(id),
    company: (id) => companies.get(id),
    unfinished: () => undefined,
    loading: false,
    notStarted: new Set([PARKVIEW]),
    on: true,
    ...patch,
  }
}

function open(b: Balances, canStartBooks = false) {
  render(
    <AccountGroups
      rows={[WEMA, GBP, PARK]}
      balances={b}
      canStartBooks={canStartBooks}
      onOpen={null}
      menu={() => null}
    />,
  )
}

describe('Bank accounts with balances', () => {
  it('shows each balance, foreign at booked rates, and the company total', () => {
    open(balances())
    const victoria = screen.getByRole('region', { name: /Victoria Gardens/ })
    expect(within(victoria).getByText('₦612,480,150.00')).toBeVisible()
    expect(within(victoria).getByText('£168,450.00')).toBeVisible()
    expect(within(victoria).getByText('₦330,162,000.00 at booked rates')).toBeVisible()
    expect(within(victoria).getByText('₦942,642,150.00 in 2 accounts')).toBeVisible()
  })

  it('says balances wait for the books, linking to Books settings for Accounting edit', () => {
    open(balances(), true)
    const parkview = screen.getByRole('region', { name: /Parkview/ })
    expect(
      within(parkview).getByRole('link', { name: 'Balances show once the books start' }),
    ).toHaveAttribute('href', '/finance/accounting/books')
  })

  it('says when a company is still posting, and in amber when posting stopped', () => {
    const u = { entityId: VICTORIA, name: 'Victoria Gardens Dev. Ltd', done: 40, total: 120 }
    open(balances({ unfinished: () => ({ ...u, state: 'posting' }) }))
    const victoria = screen.getByRole('region', { name: /Victoria Gardens/ })
    expect(within(victoria).getByText('Still posting: 40 of 120 records')).toBeVisible()
  })

  it('says a stopped company’s balances are missing records', () => {
    const u = { entityId: VICTORIA, name: 'Victoria Gardens Dev. Ltd', done: 40, total: 120 }
    open(
      balances({ unfinished: (id) => (id === VICTORIA ? { ...u, state: 'stopped' } : undefined) }),
    )
    const victoria = screen.getByRole('region', { name: /Victoria Gardens/ })
    expect(
      within(victoria).getByText('Posting stopped, so balances are missing records'),
    ).toBeVisible()
  })

  it('shows nothing of balances with the ledger off', () => {
    open(balances({ on: false }))
    expect(screen.queryByText(/in 2 accounts/)).toBeNull()
    expect(screen.queryByText('Balances show once the books start')).toBeNull()
  })
})

describe('Paystack’s gateway account', () => {
  const GATEWAY = account({
    id: '0190a000-0000-7000-8000-000000000104',
    kind: 'gateway',
    bankCode: null,
    bankName: 'Paystack',
    accountName: 'Paystack · Victoria Gardens Dev. Ltd',
    accountNumber: null,
    showOnLetters: false,
  })

  it('is named by its own label with its currency, no number, and never opens a sheet', () => {
    const onOpen = vi.fn()
    render(
      <AccountGroups
        rows={[WEMA, GATEWAY]}
        balances={balances({ on: false })}
        canStartBooks={false}
        onOpen={onOpen}
        menu={(a) => (a.kind === 'gateway' ? null : <button type="button">⋯</button>)}
      />,
    )
    const victoria = screen.getByRole('region', { name: /Victoria Gardens/ })
    expect(within(victoria).getByText('Paystack · Victoria Gardens Dev. Ltd')).toBeVisible()
    expect(within(victoria).queryByText('Paystack', { exact: true })).toBeNull()
    expect(
      within(victoria).getByText('Money buyers pay online, until Paystack pays it out'),
    ).toBeVisible()
    expect(within(victoria).queryByText('Not on letters')).toBeNull()
    // The bank row opens its sheet; the gateway row is only text.
    expect(within(victoria).getByRole('button', { name: /Wema Bank/ })).toBeVisible()
    expect(within(victoria).queryByRole('button', { name: /Paystack/ })).toBeNull()
  })
})

describe('a bank account waiting for the Owner (B7)', () => {
  const waiting = (change: 'added' | 'changed' | 'shown') =>
    account({
      waiting: {
        requestId: '0190a000-0000-7000-8000-000000000901',
        waitingFor: 'Owner',
        requestedAt: '2027-01-02T09:00:00.000Z',
        isOwn: true,
        change,
        proposed: {
          bankName: 'Wema Bank',
          accountName: 'Collections',
          accountNumber: '0123456780',
          currency: 'NGN',
        },
      },
    })

  it('keeps the details buyers see, says it waits and what was asked', () => {
    render(
      <AccountGroups
        rows={[waiting('changed')]}
        balances={balances({ on: false })}
        canStartBooks={false}
        onOpen={null}
        menu={() => null}
      />,
    )
    expect(screen.getByText('0123456789')).toBeVisible()
    expect(screen.getByText('Waiting for the Owner')).toBeVisible()
    expect(screen.getByText(/Waiting to change to: Wema Bank/)).toHaveTextContent(
      'Waiting to change to: Wema Bank 0123456780 · Collections',
    )
  })

  it('shows only the waiting badge when asked to show it on letters', () => {
    render(
      <AccountGroups
        rows={[{ ...waiting('added'), showOnLetters: false }]}
        balances={balances({ on: false })}
        canStartBooks={false}
        onOpen={null}
        menu={() => null}
      />,
    )
    expect(screen.getByText('Waiting for the Owner')).toBeVisible()
    expect(screen.getByText(/Not on letters/)).toBeVisible()
    expect(screen.queryByText(/Waiting to change to:/)).toBeNull()
  })
})
