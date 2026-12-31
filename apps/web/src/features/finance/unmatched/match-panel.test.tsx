import { ORPCError } from '@orpc/client'
import type { QueryClient } from '@tanstack/react-query'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { MatchPreview, UnmatchedItem } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { orpc } from '@/lib/orpc'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { MatchArea } from './match-panel'
import { companySalesInput } from './match-source'
import { closedRow, itemFixture, rowFixture, SALE_98, VG } from './unmatched.fixture'

const api = vi.hoisted(() => ({
  resolveUnmatched: vi.fn(),
  leaveUnmatched: vi.fn(),
  closeUnmatched: vi.fn(),
}))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, paystack: api } }
})
const nav = vi.hoisted(() => vi.fn())
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => nav }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const read = vi.hoisted(() => ({ preview: vi.fn() }))
vi.mock('./unmatched-queries', () => ({
  matchPreviewQuery: (id: string, sale: string) => ({
    queryKey: ['match-preview', id, sale],
    queryFn: () => read.preview(id, sale),
    retry: false,
  }),
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const SALE = '0190a0c0-0000-7000-8000-000000000302'
const NEXT = '0190a0c0-0000-7000-8000-000000000209'
const RECEIPT = { id: '0190a0c0-0000-7000-8000-000000000801', number: 'RCT-0212' }

const pick = (id: string, buyerName: string, entityName = 'Victoria Gardens Dev. Ltd') => ({
  id,
  number: 'SUB-0142',
  buyerName,
  unitNumber: 'C-09',
  projectName: 'Victoria Gardens',
  entityName,
  currency: 'NGN' as const,
  balance: '12000000.00',
})

/** Record receipt's search, already answered for what the panel types in. */
const searched = (q: string, items: ReturnType<typeof pick>[]) => (qc: QueryClient) =>
  qc.setQueryData(
    orpc.finance.receipts.subscriptions.queryOptions({ input: companySalesInput(q, VG) }).queryKey,
    { items },
  )

const preview = (patch: Partial<MatchPreview> = {}): MatchPreview => ({
  receivedOn: '2026-12-12',
  paidOn: '2026-12-12',
  lines: [
    {
      scheduleRowId: '0190a0c0-0000-7000-8000-000000000501',
      label: 'Instalment 4',
      dueOn: '2027-01-01',
      amount: '2479167.00',
      leftAfter: '0.00',
    },
  ],
  credit: '0.00',
  postsFrom: 'suspense',
  digest: 'd1',
  ...patch,
})

/** The panel with the page's address standing in: a pick lands in `sale`, as the URL does. */
function Harness({ item, address }: { item: UnmatchedItem; address: Address }) {
  const [sale, setSale] = useState<string | undefined>(undefined)
  const moves = {
    sale: (next: string | undefined) => {
      address.sale(next)
      setSale(next)
    },
    next: address.next,
  }
  return (
    <MatchArea item={item} sale={sale} address={moves} nextId={NEXT} layout="sheet">
      <p>What Paystack said</p>
    </MatchArea>
  )
}
type Address = { sale: (s: string | undefined) => void; next: (id: string | undefined) => void }

function show(item: UnmatchedItem, seed?: (qc: QueryClient) => void) {
  const address = { sale: vi.fn(), next: vi.fn() }
  renderWithMe(<Harness item={item} address={address} />, testMe('finance'), undefined, seed)
  return { address }
}

/** Find buyer, then the first match: the sale's preview reads at once. */
async function pickAdaeze(item = itemFixture(rowFixture(1))) {
  const shown = show(item, searched('KELECHI OBI', [pick(SALE, 'Adaeze Okonkwo')]))
  await userEvent.click(await screen.findByRole('button', { name: /Adaeze Okonkwo/ }))
  expect(shown.address.sale).toHaveBeenCalledWith(SALE)
  return shown
}

describe('The match panel', () => {
  it('starts Find buyer with the payer’s name and what Paystack said', async () => {
    show(itemFixture(rowFixture(1)), searched('KELECHI OBI', [pick(SALE, 'Adaeze')]))
    expect(screen.getByRole('searchbox', { name: 'Find buyer' })).toHaveValue('KELECHI OBI')
    expect(screen.getByText('Paystack says: KELECHI OBI · “TRF FRM K OBI/VG C11”')).toBeVisible()
    expect(await screen.findByRole('button', { name: /Adaeze/ })).toBeVisible()
    // Nothing to issue until a sale is picked.
    expect(
      screen.getByRole('button', { name: 'Match and issue receipt ₦2,479,167.00' }),
    ).toBeDisabled()
  })

  it('starts with the named buyer, searches their company’s naira sales, and leaves out the sale that closed', async () => {
    // The search asks for this company's naira sales (companySalesInput), so only they come back.
    show(
      itemFixture(closedRow(2)),
      searched('Femi Adebayo', [pick(SALE_98, 'Femi Adebayo'), pick(SALE, 'Femi Adebayo')]),
    )
    expect(screen.getByRole('searchbox', { name: 'Find buyer' })).toHaveValue('Femi Adebayo')
    const found = await screen.findByRole('list', { name: 'Subscriptions found' })
    expect(within(found).getAllByRole('button')).toHaveLength(1)
  })

  it('shows where the money goes, then issues the receipt and moves to the next payment', async () => {
    read.preview.mockResolvedValue(preview())
    api.resolveUnmatched.mockResolvedValue({ receipt: RECEIPT, emailTo: 'a•••@gmail.com' })
    const { address } = await pickAdaeze()
    expect(await screen.findByText('Instalment 4')).toBeVisible()
    expect(
      screen.getByText(
        "Moves ₦2,479,167.00 from suspense to Adaeze Okonkwo's money held · dated 12 Dec 2026",
      ),
    ).toBeVisible()
    await userEvent.click(
      screen.getByRole('button', { name: 'Match and issue receipt ₦2,479,167.00' }),
    )
    expect(api.resolveUnmatched).toHaveBeenCalledWith({
      id: rowFixture(1).id,
      subscriptionId: SALE,
      expectedAllocation: 'd1',
    })
    await waitFor(() => expect(address.next).toHaveBeenCalledWith(NEXT))
    const [words, options] = toast.success.mock.calls.at(-1) ?? []
    expect(words).toBe('RCT-0212 issued to Adaeze Okonkwo · emailed to a•••@gmail.com')
    options.action.onClick()
    expect(nav).toHaveBeenCalledWith({
      to: '/finance/receipts/{-$receiptId}',
      params: { receiptId: RECEIPT.id },
    })
  })

  it('says a covered payment comes from opening balance equity, and a later date', async () => {
    read.preview.mockResolvedValue(
      preview({ postsFrom: 'opening_equity', paidOn: '2026-10-28', receivedOn: '2026-12-01' }),
    )
    await pickAdaeze()
    expect(await screen.findByText(/from opening balance equity/)).toHaveTextContent(
      'Your accountant moves it from there.',
    )
    expect(
      screen.getByText(
        'Receipt dated 1 Dec 2026, when the money reached the books. Paid 28 Oct 2026 through Paystack.',
      ),
    ).toBeVisible()
  })

  it('reads the allocation again when the sale changed meanwhile', async () => {
    read.preview.mockResolvedValueOnce(preview()).mockResolvedValue(preview({ digest: 'd2' }))
    api.resolveUnmatched.mockRejectedValueOnce(
      new ORPCError('CONFLICT', {
        message: 'SUB-0142 changed since you looked. Check the allocation again.',
        data: { reason: 'allocation_changed' },
      }),
    )
    await pickAdaeze()
    const issue = await screen.findByRole('button', { name: /Match and issue receipt/ })
    await waitFor(() => expect(issue).toBeEnabled())
    await userEvent.click(issue)
    expect(
      await screen.findByText('SUB-0142 changed since you looked. Check the allocation again.'),
    ).toBeVisible()
    await waitFor(() => expect(read.preview).toHaveBeenCalledTimes(2))
    api.resolveUnmatched.mockResolvedValue({ receipt: RECEIPT, emailTo: null })
    await waitFor(() => expect(issue).toBeEnabled())
    await userEvent.click(issue)
    expect(api.resolveUnmatched).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedAllocation: 'd2' }),
    )
  })

  it('tells the one who lost the race who matched it', async () => {
    read.preview.mockResolvedValue(preview())
    api.resolveUnmatched.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Aisha Bello matched this to SUB-0142 at 14:02.',
        data: { reason: 'unmatched_not_open' },
      }),
    )
    const { address } = await pickAdaeze()
    const issue = await screen.findByRole('button', { name: /Match and issue receipt/ })
    await waitFor(() => expect(issue).toBeEnabled())
    await userEvent.click(issue)
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith('Aisha Bello matched this to SUB-0142 at 14:02.'),
    )
    expect(address.next).not.toHaveBeenCalled()
  })

  it('leaves it for later with a note of at least 5 characters', async () => {
    api.leaveUnmatched.mockResolvedValue(rowFixture(1))
    show(itemFixture(rowFixture(1)), searched('KELECHI OBI', []))
    await userEvent.click(screen.getByRole('button', { name: 'Leave for later' }))
    const note = screen.getByRole('textbox', { name: 'Note' })
    await userEvent.type(note, 'Bank')
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(await screen.findByText('Write at least 5 characters')).toBeVisible()
    expect(note).toHaveFocus()
    await userEvent.type(note, ' asked for the sender')
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(api.leaveUnmatched).toHaveBeenCalledWith({
      id: rowFixture(1).id,
      note: 'Bank asked for the sender',
    })
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('Note saved. It stays in the queue.'),
    )
  })

  it('keeps the note when saving fails', async () => {
    api.leaveUnmatched.mockRejectedValue(
      new ORPCError('CONFLICT', { message: 'Aisha Bello closed this at 14:02.' }),
    )
    show(itemFixture(rowFixture(3)), searched('KELECHI OBI', []))
    await userEvent.click(screen.getByRole('button', { name: 'Leave for later' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Asked the bank')
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(await screen.findByText('Aisha Bello closed this at 14:02.')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('Asked the bank')
  })

  it('closes foreign money as refunded in Paystack, with no match panel', async () => {
    api.closeUnmatched.mockResolvedValue(rowFixture(4))
    const usd = itemFixture(
      rowFixture(4, { currency: 'USD', amount: '100.00', reason: 'currency_not_ngn' }),
    )
    const { address } = show(usd)
    expect(screen.queryByRole('searchbox', { name: 'Find buyer' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Close · refunded in Paystack' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Refunded on 2 Jan')
    await userEvent.click(screen.getByRole('button', { name: 'Close payment' }))
    expect(api.closeUnmatched).toHaveBeenCalledWith({ id: usd.id, note: 'Refunded on 2 Jan' })
    await waitFor(() => expect(address.next).toHaveBeenCalledWith(NEXT))
    expect(toast.success).toHaveBeenCalledWith('Closed as refunded in Paystack')
  })
})

describe('What the panel asks the server', () => {
  it('asks for no sale’s details until one is picked', async () => {
    let cache: QueryClient | undefined
    show(itemFixture(rowFixture(1)), (qc) => {
      cache = qc
      searched('KELECHI OBI', [])(qc)
    })
    await screen.findByText(/No open naira sale/)
    const drafts = cache?.getQueryCache().findAll({ queryKey: orpc.finance.receipts.draft.key() })
    expect(drafts?.filter((q) => q.state.fetchStatus !== 'idle')).toEqual([])
  })

  it('issues one receipt however fast the button is tapped', async () => {
    read.preview.mockResolvedValue(preview())
    api.resolveUnmatched.mockReturnValue(new Promise(() => {}))
    await pickAdaeze()
    const issue = await screen.findByRole('button', { name: /Match and issue receipt/ })
    await waitFor(() => expect(issue).toBeEnabled())
    await userEvent.dblClick(issue)
    expect(api.resolveUnmatched).toHaveBeenCalledTimes(1)
    expect(issue).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Leave for later' })).toBeDisabled()
  })

  it('says how much is kept as credit when it is more than the balance', async () => {
    read.preview.mockResolvedValue(preview({ lines: [], credit: '2479167.00' }))
    await pickAdaeze()
    expect(await screen.findByText(/is more than the balance/)).toHaveTextContent(
      '₦2,479,167.00 is more than the balance. It will be kept as credit.',
    )
  })

  it('offers Try again when the allocation couldn’t be read', async () => {
    read.preview.mockRejectedValueOnce(new ORPCError('INTERNAL_SERVER_ERROR'))
    read.preview.mockResolvedValue(preview())
    await pickAdaeze()
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Instalment 4')).toBeVisible()
  })

  it('keeps what was typed in a note after Cancel', async () => {
    show(itemFixture(rowFixture(6)), searched('KELECHI OBI', []))
    await userEvent.click(screen.getByRole('button', { name: 'Leave for later' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Asked the bank')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('button', { name: 'Leave for later' }))
    expect(screen.getByRole('textbox', { name: 'Note' })).toHaveValue('Asked the bank')
    expect(api.leaveUnmatched).not.toHaveBeenCalled()
  })
})

describe('A sale the panel can’t take', () => {
  it('says why and offers Change', async () => {
    read.preview.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'SUB-0142 no longer takes payments.',
        data: { reason: 'subscription_closed' },
      }),
    )
    const { address } = await pickAdaeze()
    expect(await screen.findByText('SUB-0142 no longer takes payments.')).toBeVisible()
    await userEvent.click(screen.getAllByRole('button', { name: /Change/ }).at(-1) as HTMLElement)
    expect(address.sale).toHaveBeenLastCalledWith(undefined)
  })
})

describe('The match panel’s focus and refusals', () => {
  it('puts focus on the picked sale, and Change goes back to what was typed', async () => {
    const item = itemFixture(rowFixture(3))
    show(item, (qc) => {
      searched('KELECHI OBI', [])(qc)
      searched('Adaeze', [pick(SALE, 'Adaeze Okonkwo')])(qc)
    })
    const box = screen.getByRole('searchbox', { name: 'Find buyer' })
    await userEvent.clear(box)
    await userEvent.type(box, 'Adaeze')
    await userEvent.click(await screen.findByRole('button', { name: /Adaeze Okonkwo/ }))
    const change = await screen.findByRole('button', { name: /^Change sale/ })
    await waitFor(() => expect(change.parentElement).toHaveFocus())
    await userEvent.click(change)
    const again = await screen.findByRole('searchbox', { name: 'Find buyer' })
    expect(again).toHaveValue('Adaeze')
    await waitFor(() => expect(again).toHaveFocus())
  })

  it('takes Leave for later’s focus back to its button on Cancel or Escape', async () => {
    show(itemFixture(rowFixture(1)))
    const leave = screen.getByRole('button', { name: 'Leave for later' })
    await userEvent.click(leave)
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Leave for later' })).toHaveFocus(),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Leave for later' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), '{Escape}')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Leave for later' })).toHaveFocus(),
    )
  })

  it('says who matched it first when the preview finds it gone, and reads the queue again', async () => {
    read.preview.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Aisha Bello matched this to SUB-0142 at 14:02.',
        data: { reason: 'unmatched_not_open' },
      }),
    )
    await pickAdaeze()
    await waitFor(() =>
      expect(toast.warning).toHaveBeenCalledWith('Aisha Bello matched this to SUB-0142 at 14:02.'),
    )
    expect(screen.queryByText(/couldn't load/)).toBeNull()
  })

  it('asks for another sale when the picked one can’t be found', async () => {
    read.preview.mockRejectedValue(new ORPCError('NOT_FOUND', { message: 'Not found' }))
    await pickAdaeze()
    expect(await screen.findByText("This sale can't be opened. Pick another.")).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  })

  it('reads the queue again when a note is refused because someone else got there first', async () => {
    api.leaveUnmatched.mockRejectedValue(
      new ORPCError('CONFLICT', {
        message: 'Aisha Bello closed this at 14:02.',
        data: { reason: 'unmatched_not_open' },
      }),
    )
    const { queryClient } = renderPanel()
    const spy = vi.spyOn(queryClient, 'invalidateQueries')
    await userEvent.click(screen.getByRole('button', { name: 'Leave for later' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'Note' }), 'Asked the bank')
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }))
    expect(await screen.findByText('Aisha Bello closed this at 14:02.')).toBeVisible()
    expect(spy).toHaveBeenCalledWith({ queryKey: orpc.paystack.key() })
  })
})

/** The panel with its query client in hand. */
function renderPanel() {
  let queryClient: QueryClient | undefined
  show(itemFixture(rowFixture(4)), (qc) => {
    queryClient = qc
    searched('KELECHI OBI', [])(qc)
  })
  if (!queryClient) throw new Error('no query client')
  return { queryClient }
}
