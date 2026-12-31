import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { account, COMPANIES, HELD, MARKETING } from '../../chart/chart.fixture'
import { lineAccount, lineAccountsQuery } from '../../lines/line-accounts'
import { openingsQuery } from '../books-queries'
import { prepayment, round, VICTORIA } from './opening.fixture'
import { OpeningEditor } from './opening-editor'
import type { OpeningSearch } from './opening-search'

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    search: _,
    preload: __,
    ...rest
  }: {
    to: string
    params?: { entryId?: string }
    search?: unknown
    preload?: string
    children: ReactNode
  }) => <a href={params?.entryId ? to.replace('{-$entryId}', params.entryId) : to} {...rest} />,
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('./use-opening-address', () => ({
  useOpeningAddress: () => ({
    addLine: vi.fn(),
    editLine: vi.fn(),
    importTb: vi.fn(),
    worked: vi.fn(),
    close: vi.fn(),
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

holdNetwork()
beforeEach(() => {
  toast.success.mockReset()
})

const PREPAYMENTS = account(10, { code: '1240', name: 'Prepayments', class: 'asset' })
const CONSTRUCTION = account(11, {
  code: '1420',
  name: 'Property under development: construction',
  class: 'asset',
  requiredDimensions: ['project'],
})
const STERLING = account(12, {
  code: '1150-01',
  name: 'Zenith Bank ··4410',
  class: 'asset',
  currency: 'GBP',
})
const ACCOUNTS = [PREPAYMENTS, CONSTRUCTION, STERLING, MARKETING].map(lineAccount)

const ledger = (role: 'finance' | 'viewer'): Me =>
  testMe(role, { features: [{ key: 'finance.ledger', earlyAccess: true }] })

function open(r = round(), search: OpeningSearch = { entity: VICTORIA }, me = ledger('finance')) {
  return renderWithMe(
    <OpeningEditor r={r} companyName="Victoria Gardens Dev. Ltd" search={search} />,
    me,
    undefined,
    (queryClient) => {
      queryClient.setQueryData(openingsQuery(VICTORIA).queryKey, r)
      queryClient.setQueryData(lineAccountsQuery(VICTORIA, false, true).queryKey, ACCOUNTS)
      queryClient.setQueryData(entitiesQuery().queryKey, {
        items: COMPANIES,
        page: 1,
        pageSize: 100,
        total: 2,
      } as never)
    },
  )
}

describe('Opening balances', () => {
  it('shows the difference and keeps Send for approval off with its reason', () => {
    open()
    expect(screen.getByRole('heading', { name: 'Opening balances at 30 Nov 2026' })).toBeVisible()
    expect(screen.getByText('Differs by ₦3,500,000.00')).toBeVisible()
    const send = screen.getByRole('button', { name: 'Send for approval' })
    expect(send).toBeDisabled()
    expect(send).toHaveAccessibleDescription('Debits and credits differ by ₦3,500,000.00.')
    expect(
      screen.getByRole('button', { name: 'Put the difference on opening balance equity' }),
    ).toBeEnabled()
  })

  it('lists the worked-out lines locked and the typed lines with their actions', async () => {
    open()
    const worked = screen.getByRole('region', { name: /Worked out by Vento Real Estate/ })
    expect(within(worked).getByText(/Buyer money held · worked out from 214 sales/)).toBeVisible()
    expect(within(worked).getByText(/incl\. £12,600\.00/)).toBeVisible()
    await userEvent.click(
      screen.getByRole('button', { name: `Actions for 1240 ${prepayment.accountName}` }),
    )
    const menu = screen.getByRole('menu')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual(['Edit', 'Remove'])
  })

  it('opens Send for approval once balanced', () => {
    open(
      round({
        balanced: true,
        totals: { debits: '5500000.00', credits: '5500000.00', difference: '0.00' },
      }),
    )
    expect(screen.getByRole('button', { name: 'Send for approval' })).toBeEnabled()
    expect(
      screen.queryByRole('button', { name: 'Put the difference on opening balance equity' }),
    ).toBeNull()
    expect(screen.getAllByText('Balanced').length).toBeGreaterThan(0)
  })

  it('is read-only while it waits for approval', () => {
    open(
      round({
        status: 'sent',
        balanced: true,
        sent: { at: '2026-12-24T09:00:00.000Z', by: 'Aisha Bello', requestId: null },
      }),
    )
    expect(screen.getByText('Waiting for approval')).toBeVisible()
    expect(screen.getByText(/Sent by Aisha Bello on 24 Dec 2026/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add line' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Actions for/ })).toBeNull()
  })

  it('says posted with the entry, and offers Adjust when it can', () => {
    open(
      round({
        status: 'posted',
        balanced: true,
        posted: {
          entryId: prepayment.id,
          number: 'JE-0001',
          at: '2026-12-24T10:00:00.000Z',
          approvedBy: 'Tunde Bakare',
        },
        canAdjust: true,
      }),
    )
    expect(
      screen.getByText('Posted as JE-0001 on 24 Dec 2026, approved by Tunde Bakare'),
    ).toBeVisible()
    // The entry, one click away.
    expect(screen.getByRole('link', { name: 'View entry JE-0001' })).toHaveAttribute(
      'href',
      `/finance/accounting/journals/${prepayment.id}`,
    )
    expect(screen.getByRole('button', { name: 'Adjust opening balances' })).toBeEnabled()
  })

  it('is read-only for someone without edit', () => {
    open(round(), { entity: VICTORIA }, ledger('viewer'))
    expect(screen.getByText(/You can see the opening balances/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Send for approval' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Import trial balance' })).toBeNull()
  })

  it("offers only accounts a typed line can use, and the project where it's needed", async () => {
    open(round(), { entity: VICTORIA, sheet: 'line' })
    const picker = await screen.findByRole('combobox', { name: 'Account' })
    await userEvent.click(picker)
    const options = screen.getAllByRole('option').map((o) => o.textContent)
    expect(options).toContain('1240 Prepayments')
    expect(options.some((o) => o?.startsWith(HELD.code))).toBe(false)
    // Construction needs its project; a pound account asks for the rate, its source and date.
    expect(screen.queryByLabelText('Project')).toBeNull()
    await userEvent.click(screen.getByRole('option', { name: /^1420 / }))
    expect(picker).toHaveTextContent(/^1420 Property under development/)
    expect(await screen.findByLabelText('Project')).toBeVisible()
    // Searched by code, picked with the keyboard.
    await userEvent.click(picker)
    await userEvent.type(screen.getByRole('combobox', { name: 'Search accounts' }), '1150{Enter}')
    expect(picker).toHaveTextContent('1150-01 Zenith Bank ··4410 · GBP')
    expect(screen.getByLabelText('Amount in GBP')).toBeVisible()
    expect(screen.getByLabelText('1 GBP =')).toBeVisible()
    expect(screen.getByLabelText('Rate date')).toBeVisible()
  })
})
