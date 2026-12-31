import { ORPCError } from '@orpc/client'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { SettlementList } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import {
  cardFixture,
  connectionFixture,
  settlementFixture,
  shortSettlement,
  VG,
} from './paystack.fixture'
import type { SettlementsChip } from './paystack-search'
import { SettlementsPanel } from './settlements-panel'
import type { PaystackActions } from './use-paystack-actions'

const address = vi.hoisted(() => ({ settlementsChip: vi.fn(), page: vi.fn() }))
vi.mock('./use-integrations-address', () => ({ useIntegrationsAddress: () => address }))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, params }: { children: ReactNode; params: { entryId: string } }) => (
    <a href={`/finance/accounting/journals/${params.entryId}`}>{children}</a>
  ),
}))
const api = vi.hoisted(() => ({ explainSettlement: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, paystack: api } }
})
const read = vi.hoisted(() => ({ list: vi.fn() }))
vi.mock('./paystack-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./paystack-queries')>()),
  settlementsQuery: (entityId: string, flagged: boolean, page: number) => ({
    queryKey: ['settlements', entityId, flagged, page],
    queryFn: () => read.list({ entityId, flagged, page }),
    retry: false,
  }),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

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
const list = (items: SettlementList['items']): SettlementList => ({
  items,
  page: 1,
  pageSize: 25,
  total: items.length,
})
const ledger = [
  { key: 'finance' as const, earlyAccess: false },
  { key: 'finance.ledger' as const, earlyAccess: false },
]

function open(chip: SettlementsChip = 'flagged', role: 'finance' | 'viewer' | 'owner' = 'finance') {
  renderWithMe(
    <SettlementsPanel
      open
      card={cardFixture({ connection: connectionFixture() })}
      chip={chip}
      page={1}
      actions={actions}
      onClose={vi.fn()}
    />,
    testMe(role, role === 'owner' ? { features: ledger } : undefined),
  )
}

describe('Paystack settlements', () => {
  it('lists the flagged ones first: what Paystack paid, how far off, and its journal', async () => {
    read.list.mockResolvedValue(list([shortSettlement()]))
    open('flagged', 'owner')
    const row = await screen.findByRole('listitem', { name: 'Settlement on 14 Jan 2027' })
    expect(read.list).toHaveBeenCalledWith({ entityId: VG, flagged: true, page: 1 })
    expect(within(row).getByText('14 Jan 2027 · ₦2,477,167.00')).toBeVisible()
    expect(within(row).getByText("Doesn't add up")).toBeVisible()
    expect(
      within(row).getByText('3 payments · Wema Bank ··6789 · ₦2,000.00 short of its payments'),
    ).toBeVisible()
    expect(within(row).getByRole('link', { name: 'Open JE-0140' })).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(address.settlementsChip).toHaveBeenCalledWith('all')
  })

  it('marks a flagged one explained with a note, once', async () => {
    read.list.mockResolvedValue(list([shortSettlement()]))
    api.explainSettlement.mockResolvedValue(shortSettlement())
    open()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Mark explained: settlement on 14 Jan 2027' }),
    )
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Refund to Chidi Eze')
    await userEvent.click(screen.getByRole('button', { name: 'Mark explained' }))
    expect(api.explainSettlement).toHaveBeenCalledWith({
      id: shortSettlement().id,
      note: 'Refund to Chidi Eze',
    })
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Settlement marked explained'))
    // The button has gone: focus goes to the settlement itself.
    await waitFor(() =>
      expect(screen.getByRole('listitem', { name: 'Settlement on 14 Jan 2027' })).toHaveFocus(),
    )
  })

  it('takes focus back to Mark explained on Cancel', async () => {
    read.list.mockResolvedValue(list([shortSettlement()]))
    open()
    const name = 'Mark explained: settlement on 14 Jan 2027'
    await userEvent.click(await screen.findByRole('button', { name }))
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.getByRole('button', { name })).toHaveFocus())
  })

  it('says who explained one, and offers nothing more on it or on one that adds up', async () => {
    const explained = shortSettlement()
    explained.explained = {
      note: 'Chargeback on card payment',
      by: 'Aisha Bello',
      at: '2027-01-15T10:00:00Z',
    }
    read.list.mockResolvedValue(list([explained, settlementFixture()]))
    open('all')
    expect(await screen.findByText('Chargeback on card payment')).toBeVisible()
    expect(screen.getByText(/Explained by Aisha Bello/)).toBeVisible()
    const row = screen.getByRole('listitem', { name: 'Settlement on 14 Jan 2027' })
    expect(within(row).getByText('Explained')).toBeVisible()
    expect(within(row).queryByText("Doesn't add up")).toBeNull()
    expect(screen.queryByRole('button', { name: /Mark explained/ })).toBeNull()
  })

  it('leaves Mark explained and Read settlements now out for Finance view', async () => {
    read.list.mockResolvedValue(list([shortSettlement()]))
    open('flagged', 'viewer')
    await screen.findByText("Doesn't add up")
    expect(screen.queryByRole('button', { name: /Mark explained/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Read settlements now' })).toBeNull()
    // No Accounting: the journal stays unnamed.
    expect(screen.queryByRole('link', { name: 'Open JE-0140' })).toBeNull()
  })

  it('reads settlements now from the footer', async () => {
    read.list.mockResolvedValue(list([]))
    open('all')
    expect(
      await screen.findByText(
        'No settlements yet. Paystack usually pays out the next working day.',
      ),
    ).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Read settlements now' }))
    expect(actions.readSettlements).toHaveBeenCalledWith(VG)
  })

  it('says when no settlement needs a look', async () => {
    read.list.mockResolvedValue(list([]))
    open('flagged')
    expect(await screen.findByText('No settlement needs a look.')).toBeVisible()
  })

  it('offers Try again when they couldn’t load', async () => {
    read.list.mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR', { message: 'boom' }))
    open()
    expect(
      await screen.findByText(
        "Paystack settlements couldn't load. Check your connection and try again.",
      ),
    ).toBeVisible()
    read.list.mockResolvedValue(list([shortSettlement()]))
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText("Doesn't add up")).toBeVisible()
  })

  it('pages through the settlements', async () => {
    read.list.mockResolvedValue({ ...list([shortSettlement()]), total: 29 })
    open()
    await screen.findByText("Doesn't add up")
    await userEvent.click(screen.getByRole('button', { name: /Next/ }))
    expect(address.page).toHaveBeenCalledWith(2)
  })

  it('names unknown payments and says when nothing was posted', async () => {
    const unknown = settlementFixture({
      check: 'unknown',
      checkWords: '1 payment Paystack couldn’t confirm',
      unknownReferences: ['T7c1kq9vX2mp1'],
      entry: null,
    })
    read.list.mockResolvedValue(list([unknown]))
    open()
    expect(await screen.findByText('Unknown payments')).toBeVisible()
    expect(screen.getByText(/T7c1/)).toBeVisible()
    expect(screen.getByText('Not posted')).toBeVisible()
  })

  it('asks for at least 5 characters, and keeps the note when the server refuses', async () => {
    read.list.mockResolvedValue(list([shortSettlement()]))
    api.explainSettlement.mockRejectedValue(
      new ORPCError('CONFLICT', { message: 'Aisha Bello explained this on 15 Jan 2027.' }),
    )
    open()
    await userEvent.click(await screen.findByRole('button', { name: /^Mark explained:/ }))
    const note = screen.getByRole('textbox', { name: 'Note' })
    await userEvent.clear(note)
    await userEvent.type(note, 'Fee')
    await userEvent.click(screen.getByRole('button', { name: 'Mark explained' }))
    expect(await screen.findByText('Write at least 5 characters')).toBeVisible()
    expect(api.explainSettlement).not.toHaveBeenCalled()
    await userEvent.type(note, ' refund to Chidi')
    await userEvent.click(screen.getByRole('button', { name: 'Mark explained' }))
    expect(await screen.findByText('Aisha Bello explained this on 15 Jan 2027.')).toBeVisible()
    expect(note).toHaveValue('Fee refund to Chidi')
    expect(toast.success).not.toHaveBeenCalled()
  })
})
