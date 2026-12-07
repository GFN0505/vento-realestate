import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { IDS, overviewFixture } from '../sales.fixture'
import { PriceCards, PriceMatrix } from './price-matrix'

describe('the price matrix', () => {
  it('lays types against lists, with the change on the last column', () => {
    render(<PriceMatrix overview={overviewFixture()} onOpen={vi.fn()} />)
    const terrace = screen.getByRole('row', { name: /3-bed terrace/ })
    expect(within(terrace).getByText('₦85,000,000')).toBeVisible()
    expect(within(terrace).getByText('₦92,000,000')).toBeVisible()
    expect(within(terrace).getByText('+8.2%')).toBeVisible()
    expect(
      within(screen.getByRole('row', { name: /4-bed terrace/ })).getByText('—', {
        selector: 'td.text-right',
      }),
    ).toBeVisible()
    expect(screen.getByRole('row', { name: /Unit A-01/ })).toHaveTextContent('₦97,000,000')
  })

  it('marks the current list and the draft waiting for approval, and opens a list', async () => {
    const onOpen = vi.fn()
    render(<PriceMatrix overview={overviewFixture()} onOpen={onOpen} />)
    expect(screen.getByText('Current')).toBeVisible()
    expect(screen.getByText('Waiting for approval')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: /Phase 3 prices/ }))
    expect(onOpen).toHaveBeenCalledWith(IDS.phase3)
  })

  it('gives each list a card on phones, with its charges', () => {
    render(<PriceCards overview={overviewFixture()} onOpen={vi.fn()} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByText('Legal fee · 5% · with the deposit')).toBeVisible()
  })
})
