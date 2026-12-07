import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { gridFixture, IDS } from '../sales.fixture'
import { UnitGridView } from './unit-grid'

const caveat = {
  encumbranceType: 'caveat' as const,
  parcelId: null,
  parcelName: 'Plot 22',
  reference: null,
}

describe('the unit grid', () => {
  it('groups tiles by block with each one’s number, price and status in words', () => {
    render(
      <UnitGridView
        grid={gridFixture()}
        type={undefined}
        status={undefined}
        selectedId={undefined}
        onOpen={vi.fn()}
      />,
    )
    const blockA = screen.getByRole('region', { name: 'Block A' })
    expect(within(blockA).getAllByRole('button')).toHaveLength(3)
    expect(
      within(blockA).getByRole('button', { name: 'A-01, ₦90m, Available, 3-bed terrace' }),
    ).toBeVisible()
    expect(within(blockA).getByRole('button', { name: /A-02.*Not released/ })).toBeVisible()
    const blockB = screen.getByRole('region', { name: 'Block B' })
    expect(
      within(blockB).getByRole('button', { name: 'B-01, No price, Available, 4-bed terrace' }),
    ).toBeVisible()
  })

  it('reads available tiles as Blocked when the land blocks sales, others keep their status', () => {
    render(
      <UnitGridView
        grid={gridFixture({ block: caveat })}
        type={undefined}
        status={undefined}
        selectedId={undefined}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: /^A-01.*Blocked, 3-bed terrace$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^A-03.*Reserved, 3-bed terrace$/ })).toBeVisible()
  })

  it('dims tiles that don’t match the chips instead of hiding them', () => {
    render(
      <UnitGridView
        grid={gridFixture()}
        type={IDS.fourBed}
        status={undefined}
        selectedId={undefined}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getAllByRole('button')).toHaveLength(4)
    expect(screen.getByRole('button', { name: /^A-01.*not in this filter$/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /^B-01/ })).not.toHaveAccessibleName(
      /not in this filter/,
    )
  })

  it('opens a unit from its tile', async () => {
    const onOpen = vi.fn()
    render(
      <UnitGridView
        grid={gridFixture()}
        type={undefined}
        status={undefined}
        selectedId={undefined}
        onOpen={onOpen}
      />,
    )
    await userEvent.click(screen.getByRole('button', { name: /^A-03/ }))
    expect(onOpen).toHaveBeenCalledWith(gridFixture().items[2]?.id)
  })
})
