import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { BuyerCell } from './buyer-cell'
import { BUYER, fixesFixture, rowFixture } from './register.fixture'

describe('the preview’s buyer cell', () => {
  it('says who the row matches, and Not the same person makes a new buyer', async () => {
    const fixes = fixesFixture()
    const row = rowFixture()
    render(<BuyerCell row={row} fixes={fixes} />)
    expect(screen.getByText('Matches Chidi Eze · same phone')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Buyer options, row 4' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Not the same person' }))
    expect(fixes.fixRow).toHaveBeenCalledWith(row, { kind: 'newBuyer' })
  })

  it('offers the match back once set aside', async () => {
    const fixes = fixesFixture()
    const row = rowFixture({
      buyer: { ...BUYER, match: null, matchSetAside: true },
    })
    render(<BuyerCell row={row} fixes={fixes} />)
    expect(screen.getByText('New buyer, not the matching contact')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Use the match, row 4' }))
    expect(fixes.fixRow).toHaveBeenCalledWith(row, { kind: 'useMatch' })
  })

  it('reads Unsold for a row with no buyer', () => {
    render(<BuyerCell row={rowFixture({ sold: false, buyer: null })} />)
    expect(screen.getByText('Unsold')).toBeVisible()
  })

  it('shows no match chip on a buyer refused for flagged KYC: the row’s error says it', () => {
    const row = rowFixture({
      status: 'needs_fix',
      problems: [
        { field: 'phone', code: 'buyer_kyc_flagged', message: 'Flagged.', severity: 'error' },
      ],
    })
    render(<BuyerCell row={row} fixes={fixesFixture()} />)
    expect(screen.queryByText(/Matches Chidi Eze/)).toBeNull()
  })
})
