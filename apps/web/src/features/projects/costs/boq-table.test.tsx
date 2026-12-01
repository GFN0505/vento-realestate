import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { boqItem, boqSummary, costId } from './boq.fixture'
import { BoqTable } from './boq-table'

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
    render(<BoqTable items={items} summary={boqSummary()} onOpen={null} onIntent={() => {}} />)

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
      <BoqTable items={[boqItem()]} summary={boqSummary()} onOpen={onOpen} onIntent={() => {}} />,
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'Cement 42.5R for columns and beams' }),
    )
    expect(onOpen).toHaveBeenCalledWith(costId(500))
  })
})
