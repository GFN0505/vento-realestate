import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import { gridFixture, IDS, overviewFixture } from '../sales.fixture'
import { gridQuery, priceListQuery, priceOverviewQuery } from '../units/units-queries'
import { PriceListSheet } from './price-list-sheet'

const api = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), send: vi.fn(), remove: vi.fn() }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>,
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { priceLists: api } },
}))

holdNetwork()
beforeEach(() => vi.clearAllMocks())

const base = {
  projectId: IDS.project,
  projectName: 'Victoria Gardens Phase 2',
  onCreated: vi.fn(),
  onNextPhase: vi.fn(),
  onClose: vi.fn(),
}

function renderSheet(
  props: Partial<typeof base> & { listId?: string; kind?: 'new' | 'next' },
  list?: unknown,
) {
  renderWithMe(
    <PriceListSheet {...base} listId={undefined} kind={undefined} {...props} />,
    testMe('sales'),
    undefined,
    (qc) => {
      qc.setQueryData(priceOverviewQuery(IDS.project).queryKey, overviewFixture())
      qc.setQueryData(gridQuery(IDS.project).queryKey, gridFixture())
      if (list && props.listId)
        qc.setQueryData(priceListQuery(props.listId).queryKey, list as never)
    },
  )
}

describe('the price-list sheet', () => {
  it('raises every price for Schedule next phase and shows the change', async () => {
    renderSheet({ kind: 'next' })
    expect(screen.getByLabelText('Name')).toHaveValue('Phase 3 prices')
    await userEvent.type(screen.getByLabelText('Raise by (%)'), '8')
    expect(screen.getByLabelText(/3-bed terrace/)).toHaveValue('92,000,000')
    expect(screen.getByText('Now ₦85,000,000 · +8.2%')).toBeVisible()
  })

  it('warns about a type left without a price, and still saves the draft', async () => {
    api.create.mockResolvedValue({ id: IDS.phase3 })
    renderSheet({ kind: 'new' })
    expect(
      screen.getByText("4-bed terrace has no price. Its units can't be sold under this list."),
    ).toBeVisible()
    await userEvent.type(screen.getByLabelText('Name'), 'Phase 3 prices')
    await userEvent.type(screen.getByLabelText('Effective from'), '2099-02-01')
    await userEvent.type(screen.getByLabelText(/3-bed terrace/), '92000000')
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }))
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: IDS.project,
          prices: [{ typeId: IDS.terrace, price: '92000000' }],
        }),
      ),
    )
    expect(base.onCreated).toHaveBeenCalledWith(IDS.phase3)
  })

  it('opens an approved list read-only, pointing to Schedule next phase', async () => {
    renderSheet(
      { listId: IDS.phase2 },
      {
        id: IDS.phase2,
        projectId: IDS.project,
        name: 'Phase 2 prices',
        status: 'approved',
        phase: 'current',
        effectiveFrom: '2026-11-01',
        note: null,
        version: 2,
        prices: [
          {
            type: { id: IDS.terrace, name: '3-bed terrace', unitCount: 40 },
            price: '85000000.00',
            currentPrice: '85000000.00',
            changePercent: '0.0%',
          },
        ],
        unitPrices: [],
        charges: [],
        missingTypes: [],
        waiting: null,
        lastDecision: null,
        approvedAt: '2026-11-01T09:00:00.000Z',
        approvalBasis: 'rule',
        approvedBy: [{ name: 'Aisha Bello', position: 1 }],
        repricesAvailable: 31,
        can: { edit: false, send: false, delete: false },
      },
    )
    expect(
      screen.getByText("Approved prices don't change. Schedule the next phase instead."),
    ).toBeVisible()
    expect(screen.getByText(/Approved by Aisha Bello/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Save draft' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Schedule next phase' }))
    expect(base.onNextPhase).toHaveBeenCalled()
  })
})
