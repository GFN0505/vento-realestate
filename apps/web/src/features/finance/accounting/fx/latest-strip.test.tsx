import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { LatestRates } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { LatestStrip } from './latest-strip'

const latest: LatestRates = {
  today: '2026-12-28',
  currencies: [
    {
      currency: 'GBP',
      offered: {
        id: '01900000-0000-7000-8000-0000000000f1',
        rate: '1975.000000',
        source: 'cbn_official',
        date: '2026-12-24',
        label: 'CBN · Thu 24 Dec 2026',
      },
      weekAgo: '1959.300000',
      changePercent: '0.8',
    },
    { currency: 'USD', offered: null, weekAgo: null, changePercent: null },
    {
      currency: 'EUR',
      offered: {
        id: '01900000-0000-7000-8000-0000000000f2',
        rate: '1690.000000',
        source: 'bank',
        date: '2026-12-28',
        label: 'Bank · 28 Dec 2026',
      },
      weekAgo: null,
      changePercent: null,
    },
  ],
}

const query = (over: Partial<Parameters<typeof LatestStrip>[0]['query']> = {}) => ({
  data: latest,
  isError: false,
  isFetching: false,
  refetch: vi.fn(),
  ...over,
})

describe('Latest strip', () => {
  it('shows what is offered today, its source and date, and the week’s change', () => {
    render(<LatestStrip query={query()} onAdd={vi.fn()} />)
    expect(screen.getByRole('heading', { name: 'Today · 28 Dec 2026' })).toBeVisible()
    expect(screen.getByText('₦1,975.00')).toBeVisible()
    expect(screen.getByText('CBN · Thu 24 Dec 2026 · +0.8% on a week ago')).toBeVisible()
    expect(screen.getByText('Bank · 28 Dec 2026')).toBeVisible()
  })

  it('says a currency has no recent rate, with Add USD rate for whoever can add', async () => {
    const onAdd = vi.fn()
    const { rerender } = render(<LatestStrip query={query()} onAdd={onAdd} />)
    expect(screen.getByText('No rate in the last 7 days')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Add USD rate' }))
    expect(onAdd).toHaveBeenCalledWith('USD')
    rerender(<LatestStrip query={query()} onAdd={null} />)
    expect(screen.queryByRole('button', { name: 'Add USD rate' })).toBeNull()
  })

  it('holds its place while loading, and offers Try again when it fails', async () => {
    const { rerender, container } = render(
      <LatestStrip query={query({ data: undefined })} onAdd={null} />,
    )
    expect(
      container.querySelectorAll('[aria-hidden] [data-slot="skeleton"]').length,
    ).toBeGreaterThan(0)
    const refetch = vi.fn()
    rerender(
      <LatestStrip query={query({ data: undefined, isError: true, refetch })} onAdd={null} />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent("Today's rates couldn't load.")
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
  })
})
