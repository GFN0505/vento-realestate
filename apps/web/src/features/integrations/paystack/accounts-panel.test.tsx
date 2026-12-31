import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { VirtualAccountRow } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { AccountsPanel } from './accounts-panel'
import {
  ADAEZE,
  accountRowFixture,
  CHIDI,
  cardFixture,
  connectionFixture,
  VG,
} from './paystack.fixture'
import { virtualAccountsQuery } from './paystack-queries'
import type { AccountsChip } from './paystack-search'
import type { PaystackActions } from './use-paystack-actions'

const address = vi.hoisted(() => ({ chip: vi.fn(), page: vi.fn() }))
vi.mock('./use-integrations-address', () => ({ useIntegrationsAddress: () => address }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    params,
    search,
    'aria-label': label,
  }: {
    'aria-label'?: string
    children: ReactNode
    params: { contactId: string }
    search?: { sheet?: string }
  }) => (
    <a
      aria-label={label}
      href={`/contacts/${params.contactId}${search?.sheet ? `?sheet=${search.sheet}` : ''}`}
    >
      {children}
    </a>
  ),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const actions = {
  pending: null,
  cancelRequest: vi.fn(),
  retry: vi.fn(),
  retryEvents: vi.fn(),
  readSettlements: vi.fn(),
  disconnect: vi.fn(),
} satisfies PaystackActions
const page = (items: VirtualAccountRow[]) => ({ items, page: 1, pageSize: 25, total: items.length })

function open(
  status: AccountsChip,
  items: VirtualAccountRow[],
  canConnect = true,
  role: 'finance' | 'owner' = 'finance',
) {
  renderWithMe(
    <AccountsPanel
      open
      card={cardFixture({ canConnect, connection: connectionFixture() })}
      status={status}
      page={1}
      actions={actions}
      onClose={vi.fn()}
    />,
    testMe(role),
    undefined,
    (qc) => qc.setQueryData(virtualAccountsQuery(VG, status, 1).queryKey, page(items)),
  )
}

describe("Buyers' accounts", () => {
  it('lists who needs attention, why, and the fix on the contact for Sales editors', () => {
    open(
      'failed',
      [
        accountRowFixture(),
        accountRowFixture({
          id: '0190a0c0-0000-7000-8000-00000000f002',
          contact: { id: ADAEZE, name: 'Ngozi Eze' },
          reason: {
            code: 'shared_customer',
            words: "Shares an email with another buyer, so Paystack can't tell them apart",
          },
        }),
      ],
      true,
      'owner',
    )
    expect(screen.getByRole('button', { name: 'Need attention', pressed: true })).toBeVisible()
    expect(screen.getByText('No phone number')).toBeVisible()
    expect(screen.getByRole('listitem', { name: 'Chidi Eze' })).toBeVisible()
    expect(screen.getByRole('link', { name: 'Add phone for Chidi Eze' })).toHaveAttribute(
      'href',
      `/contacts/${CHIDI}?sheet=edit`,
    )
    expect(screen.getByRole('link', { name: 'Edit contact for Ngozi Eze' })).toHaveAttribute(
      'href',
      `/contacts/${ADAEZE}?sheet=edit`,
    )
  })

  it('tries one again, or all of them', async () => {
    open('failed', [
      accountRowFixture({
        reason: { code: 'provider_error', words: "Paystack didn't answer after several tries" },
      }),
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Try again for Chidi Eze' }))
    expect(actions.retry).toHaveBeenCalledWith(VG, ['0190a0c0-0000-7000-8000-00000000f001'])
    await userEvent.click(screen.getByRole('button', { name: 'Try all again' }))
    expect(actions.retry).toHaveBeenCalledWith(VG)
  })

  it('shows the account a buyer has, with Copy, and switches chips in the address', async () => {
    open('active', [
      accountRowFixture({
        status: 'active',
        reason: null,
        contact: { id: ADAEZE, name: 'Adaeze Okonkwo' },
        account: {
          bankName: 'Wema Bank',
          accountName: 'VICTORIA GARDENS/ADAEZE OKONKWO',
          accountNumber: '9930000737',
        },
      }),
    ])
    expect(
      screen.getByText('Wema Bank · 9930000737 · VICTORIA GARDENS/ADAEZE OKONKWO'),
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: "Copy Adaeze Okonkwo's account number" }),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try all again' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Being set up' }))
    expect(address.chip).toHaveBeenCalledWith('pending')
  })

  it('says so when nobody needs attention, and hides Try again from viewers', () => {
    open('failed', [], false)
    expect(screen.getByText('No buyer needs attention.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try all again' })).toBeNull()
  })

  it('tells Finance who can add a missing detail, and still offers Try again', async () => {
    open('failed', [accountRowFixture()])
    expect(screen.getByText('Ask Sales to add a phone number.')).toBeVisible()
    expect(screen.queryByRole('link', { name: /Add phone/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Try again for Chidi Eze' }))
    expect(actions.retry).toHaveBeenCalledWith(VG, ['0190a0c0-0000-7000-8000-00000000f001'])
  })
})
