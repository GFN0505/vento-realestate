import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BoqPendingChange } from '@vento/shared'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { boqItem, boqSummary, costId } from './boq.fixture'
import { BoqTable } from './boq-table'
import { groupPending, NO_PENDING } from './pending-groups'
import { PendingStrip } from './pending-strip'

const api = vi.hoisted(() => ({ cancel: vi.fn() }))

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({ children }: { children: ReactNode }) => <a href="/approvals">{children}</a>,
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { approvals: api },
}))

const PROJECT = costId(1)

function withQueries(ui: ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

function change(overrides: Partial<BoqPendingChange> = {}): BoqPendingChange {
  return {
    requestId: costId(900),
    kind: 'edit',
    description: 'Cement 42.5R for columns and beams',
    phaseId: costId(103),
    itemId: costId(500),
    jobId: null,
    amount: '22080000.00',
    delta: '22080000.00',
    line: null,
    waitingOn: 'Olumide Bankole',
    mine: true,
    ...overrides,
  }
}

describe('BoQ table', () => {
  it("heads each phase with its total, and shows the material's latest price in words", () => {
    const items = [
      boqItem(),
      boqItem({ id: costId(501), description: 'Formwork to slabs', material: null }),
      boqItem({
        id: costId(502),
        phaseId: costId(101),
        description: 'Site clearance',
        material: null,
      }),
    ]
    render(
      <BoqTable
        items={items}
        summary={boqSummary()}
        pending={NO_PENDING}
        projectId={PROJECT}
        onOpen={null}
        onIntent={() => {}}
      />,
    )

    const heads = screen.getAllByRole('rowheader')
    expect(heads).toHaveLength(2)
    expect(heads[0]?.closest('tr')).toHaveTextContent('Superstructure · 84 items₦930,000,000')
    expect(heads[1]?.closest('tr')).toHaveTextContent('Site preparation · 40 items₦155,000,000')
    const cement = screen
      .getByText('Cement 42.5R for columns and beams')
      .closest('tr') as HTMLElement
    expect(within(cement).getByText('₦9,800 · ↑ 14.0% since BoQ')).toHaveClass(
      'text-status-rose-fg',
    )
    expect(cement).toHaveTextContent('₦158,240,000')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('opens an item from its description for those who may change it', async () => {
    const onOpen = vi.fn()
    render(
      <BoqTable
        items={[boqItem()]}
        summary={boqSummary()}
        pending={NO_PENDING}
        projectId={PROJECT}
        onOpen={onOpen}
        onIntent={() => {}}
      />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'Cement 42.5R for columns and beams' }),
    )
    expect(onOpen).toHaveBeenCalledWith(costId(500))
  })

  it('marks a waiting item and lists a waiting add under its phase, each with Cancel request', async () => {
    api.cancel.mockResolvedValue({ notice: 'Request cancelled' })
    const onOpen = vi.fn()
    const items = [boqItem()]
    const add = change({
      requestId: costId(901),
      kind: 'add',
      description: 'Additional columns, Block C',
      itemId: null,
      amount: '50000000.00',
      delta: '50000000.00',
    })
    withQueries(
      <BoqTable
        items={items}
        summary={boqSummary()}
        pending={groupPending([change({ line: 'Rate ₦8,600 → ₦9,800' }), add], items, undefined)}
        projectId={PROJECT}
        onOpen={onOpen}
        onIntent={() => {}}
      />,
    )

    const strip = screen.getByRole('region', { name: '1 change waiting for approval' })
    expect(strip).toHaveTextContent('Add Additional columns, Block C · +₦50,000,000')
    expect(strip).toHaveTextContent('With Olumide Bankole')
    const cement = screen.getByText(/^Change waiting for approval by Olumide Bankole/)
    // What was asked, in one line, beside who decides it.
    expect(cement.closest('td')).toHaveTextContent('Rate ₦8,600 → ₦9,800 · +₦22,080,000')
    // The note sits in a full-width row under its item's row.
    expect(cement.closest('td')).toHaveAttribute('colspan', '5')
    expect(cement.closest('tr')?.previousElementSibling).toHaveTextContent('₦158,240,000')

    await userEvent.click(
      screen.getByRole('button', {
        name: 'Cancel request for Cement 42.5R for columns and beams',
      }),
    )
    expect(api.cancel).toHaveBeenCalledWith({ id: costId(900) })
    // The row's own button only cancels: the sheet doesn't open.
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('counts the waiting changes past the 50 listed, with a way to Approvals', () => {
    const add = change({ kind: 'add', itemId: null, phaseId: null, mine: false })
    withQueries(<PendingStrip changes={[add]} projectId={PROJECT} more={12} />)

    const strip = screen.getByRole('region', { name: '13 changes waiting for approval' })
    expect(within(strip).getAllByRole('listitem').at(-1)).toHaveTextContent(
      'and 12 more·Open Approvals',
    )
    expect(within(strip).queryByRole('button', { name: /Cancel request/ })).toBeNull()
  })

  it('stays short with many waiting: three, Show all for ten, then Open Approvals', async () => {
    const many = Array.from({ length: 12 }, (_, n) =>
      change({ requestId: costId(910 + n), kind: 'add', itemId: null, description: `Panel L${n}` }),
    )
    withQueries(<PendingStrip changes={many} projectId={PROJECT} />)

    const strip = screen.getByRole('region', { name: '12 changes waiting for approval' })
    const toggle = within(strip).getByRole('button', { name: '12 changes waiting for approval' })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(within(strip).getAllByRole('link', { name: 'See the request' })).toHaveLength(3)

    await userEvent.click(within(strip).getByRole('button', { name: 'Show all 12' }))
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    expect(within(strip).getAllByRole('link', { name: 'See the request' })).toHaveLength(10)
    expect(within(strip).getAllByRole('listitem').at(-1)).toHaveTextContent(
      'and 2 more·Open Approvals',
    )
  })

  it('adds Used only when purchasing sends it: "1,200 of 18,400 bags · 7%"', () => {
    const items = [boqItem({ used: { quantity: '1200.000', percent: '6.5' } })]
    const { rerender } = render(
      <BoqTable
        items={items}
        summary={boqSummary()}
        pending={NO_PENDING}
        projectId={PROJECT}
        onOpen={null}
        onIntent={vi.fn()}
      />,
    )
    expect(screen.getByRole('columnheader', { name: 'Used' })).toBeInTheDocument()
    expect(screen.getAllByText(/1,200 of 18,400 bags · 7%/)).not.toHaveLength(0)

    rerender(
      <BoqTable
        items={[boqItem()]}
        summary={boqSummary()}
        pending={NO_PENDING}
        projectId={PROJECT}
        onOpen={null}
        onIntent={vi.fn()}
      />,
    )
    expect(screen.queryByRole('columnheader', { name: 'Used' })).not.toBeInTheDocument()
  })
})
