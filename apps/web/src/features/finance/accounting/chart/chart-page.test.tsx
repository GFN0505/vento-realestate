import { ORPCError } from '@orpc/client'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { holdNetwork } from '@/test/hold-network'
import { renderWithMe } from '@/test/render-with-me'
import {
  BANK_NGN,
  COMPANIES,
  chartList,
  HELD,
  MARKETING,
  PARKVIEW,
  VICTORIA,
  WEMA,
} from './chart.fixture'
import { ChartPage } from './chart-page'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, search: _, ...rest }: { to: string; search?: unknown; children: ReactNode }) => (
    <a href={to} {...rest} />
  ),
}))
const address = vi.hoisted(() => ({ search: {} as Record<string, unknown>, navigate: vi.fn() }))
vi.mock('./chart-route', () => ({
  chartRoute: { useSearch: () => address.search, useNavigate: () => address.navigate },
}))
vi.mock('@/lib/overlay-history', () => ({
  useOverlayHistory: () => ({ opened: () => {}, close: (replace: () => void) => replace() }),
}))
vi.mock('@/features/shell/use-page-title', () => ({ usePageTitle: () => {} }))
vi.mock('@/features/entity/use-current-entity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/entity/use-current-entity')>()),
  useCurrentEntity: () => ({ locked: false, select: vi.fn() }),
}))
const api = vi.hoisted(() => ({ switch: vi.fn(), archive: vi.fn(), restore: vi.fn() }))
vi.mock('@/lib/orpc', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/orpc')>()
  return { ...real, client: { ...real.client, accounting: { chart: api } } }
})
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))
const read = vi.hoisted(() => ({ fn: vi.fn(), ready: false }))
vi.mock('./chart-ready', () => ({
  chartReadyNoted: () => read.ready,
  noteChartReady: (setUpNow: boolean) => {
    if (setUpNow) read.ready = true
  },
  forgetChartReady: () => {
    read.ready = false
  },
}))
vi.mock('./chart-queries', async (importOriginal) => {
  const real = await importOriginal<typeof import('./chart-queries')>()
  return {
    ...real,
    chartListQuery: (input: Parameters<typeof real.chartListQuery>[0]) => ({
      ...real.chartListQuery(input),
      queryFn: read.fn,
      retry: false,
    }),
  }
})

holdNetwork()
beforeEach(() => {
  read.fn.mockReset()
  read.ready = false
  address.navigate.mockReset()
  address.search = {}
  toast.success.mockReset()
  toast.error.mockReset()
  for (const fn of Object.values(api)) fn.mockReset()
})

const ledger = (role: 'finance' | 'viewer', patch: Partial<NonNullable<Me['member']>> = {}) => {
  const me = testMe(role, { features: [{ key: 'finance.ledger', earlyAccess: true }] })
  return { ...me, member: me.member && { ...me.member, ...patch } }
}

function open(me: Me = ledger('finance')) {
  return renderWithMe(<ChartPage />, me, undefined, (queryClient) =>
    queryClient.setQueryData(entitiesQuery().queryKey, {
      items: COMPANIES,
      page: 1,
      pageSize: 100,
      total: 2,
    } as never),
  )
}

const menuOf = async (label: string) => {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for ${label}` }))
  return screen.getByRole('menu')
}
const lastSearch = () => address.navigate.mock.calls.at(-1)?.[0].search({})

describe('Chart of accounts', () => {
  it('groups by class with badges and roles, and says once that the chart is ready', async () => {
    read.fn.mockResolvedValue(chartList([BANK_NGN, WEMA, HELD, MARKETING], { setUpNow: true }))
    read.ready = true
    open()
    expect(await screen.findByRole('region', { name: /^Assets/ })).toBeVisible()
    const held = screen.getByRole('row', { name: /2200/ })
    expect(within(held).getByText('Control')).toBeVisible()
    // The name already says what Vento Real Estate posts there; 1100's doesn't.
    expect(within(held).queryByText(/^Used for/)).toBeNull()
    expect(
      within(screen.getByRole('row', { name: /^1100 Bank/ })).getByText(
        'Used for naira bank accounts',
      ),
    ).toBeVisible()
    expect(
      within(screen.getByRole('row', { name: /1100-01/ })).getByText('Bank account'),
    ).toBeVisible()
    expect(screen.getByRole('row', { name: /6100/ })).toHaveTextContent('On in all 2')
    const ready = screen
      .getAllByRole('status')
      .find((el) => el.textContent?.includes('Your chart is ready'))
    if (!ready) throw new Error('No ready note')
    await userEvent.click(within(ready).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Your chart is ready')).toBeNull()
  })

  it('leaves out what the server would refuse in each ⋯', async () => {
    read.fn.mockResolvedValue(chartList([BANK_NGN, WEMA, HELD, MARKETING]))
    open()
    let menu = await menuOf('2200 Buyer money held')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual(['View ledger', 'Rename'])
    await userEvent.keyboard('{Escape}')
    menu = await menuOf('1100-01 Wema Bank ··6789')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual(['View ledger', 'Managed in Bank accounts'])
    await userEvent.keyboard('{Escape}')
    menu = await menuOf('6100 Marketing')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual(['View ledger', 'Rename', 'Switch on or off', 'Archive'])
  })

  it('reads only, and switches in her company, for Finance limited to one company', async () => {
    address.search = { entity: VICTORIA }
    read.fn.mockResolvedValue(chartList([MARKETING]))
    open(ledger('finance', { entityIds: [VICTORIA] }))
    expect(
      await screen.findByText(
        'Only owners, admins and Finance with every company can add or rename accounts. You can switch accounts on or off in your company.',
      ),
    ).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Add account' })).toBeNull()
    const menu = await menuOf('6100 Marketing')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((i) => i.textContent),
    ).toEqual(['View ledger', 'Switch off for Victoria Gardens Dev. Ltd'])
  })

  it('switches off for the chosen company and says so with Undo', async () => {
    address.search = { entity: PARKVIEW }
    const off = { ...MARKETING, off: [PARKVIEW], version: 2 }
    read.fn.mockResolvedValueOnce(chartList([MARKETING])).mockResolvedValue(chartList([off]))
    api.switch.mockResolvedValueOnce(off)
    open()
    await userEvent.click(
      within(await menuOf('6100 Marketing')).getByRole('menuitem', {
        name: 'Switch off for Parkview Residences SPV Ltd',
      }),
    )
    expect(api.switch).toHaveBeenCalledWith({ id: MARKETING.id, entityId: PARKVIEW, on: false })
    expect(await within(screen.getByRole('row', { name: /6100/ })).findByText('Off')).toBeVisible()
    const [words, options] = toast.success.mock.calls.at(-1) ?? []
    expect(words).toBe('6100 Marketing switched off for Parkview Residences SPV Ltd')
    expect(options.action.label).toBe('Undo')
  })

  it('puts a refused switch back and says why', async () => {
    address.search = { entity: PARKVIEW }
    read.fn.mockResolvedValue(chartList([MARKETING]))
    api.switch.mockRejectedValueOnce(
      new ORPCError('CONFLICT', {
        message: 'Parkview Residences SPV Ltd has ₦1,250,000.00 on this account. Move it first.',
      }),
    )
    open()
    await userEvent.click(
      within(await menuOf('6100 Marketing')).getByRole('menuitem', {
        name: 'Switch off for Parkview Residences SPV Ltd',
      }),
    )
    expect(await within(screen.getByRole('row', { name: /6100/ })).findByText('On')).toBeVisible()
    expect(toast.error).toHaveBeenCalledWith(
      'Parkview Residences SPV Ltd has ₦1,250,000.00 on this account. Move it first.',
    )
  })

  it('says when the filters match nothing, and clears them', async () => {
    address.search = { q: 'zz', class: 'income' }
    read.fn.mockResolvedValue(chartList([]))
    open()
    expect(await screen.findByText('No accounts match these filters')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect(lastSearch()).toEqual({ q: undefined, class: undefined, page: undefined })
  })

  it('writes the chips to the address, and says when nothing is archived', async () => {
    address.search = { show: 'archived' }
    read.fn.mockResolvedValue(chartList([], { counts: { active: 64, archived: 0 } }))
    open()
    expect(await screen.findByText(/^No archived accounts\./)).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Active · 64' }))
    expect(lastSearch()).toEqual({ show: undefined, page: undefined })
  })

  it('says it couldn’t load, and tries again', async () => {
    read.fn
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(chartList([MARKETING]))
    open()
    expect(await screen.findByRole('alert')).toHaveTextContent("The chart couldn't load.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('row', { name: /6100/ })).toBeVisible()
  })
})
