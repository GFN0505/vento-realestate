import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { dueDateText } from '@vento/shared'
import { todayInLagos } from '@vento/ui/lib/format'
import { describe, expect, it } from 'vitest'
import { GroupBanners } from './group-fixes'
import { fixesFixture } from './register.fixture'
import { lastMonthEnd } from './register-words'

const AREAS = [{ id: '0193b3a4-6c1e-7d2f-9a8b-000000000001', name: 'Block A' }]

function renderBanners(groups: Parameters<typeof GroupBanners>[0]['groups'], collapsible = false) {
  const fixes = fixesFixture()
  render(
    <GroupBanners
      groups={groups}
      projectName="Parkview Residences"
      areas={AREAS}
      types={[]}
      fixes={fixes}
      collapsible={collapsible}
    />,
  )
  return fixes
}

describe('group banners', () => {
  it('creates an unknown type for every row, with the kind chosen', async () => {
    const fixes = renderBanners([
      { kind: 'type', key: 'terrace 4-bed', label: 'Terrace 4-bed', rows: 40 },
    ])
    expect(screen.getByText(/isn’t a type in Parkview Residences/)).toHaveTextContent(
      'Terrace 4-bed isn’t a type in Parkview Residences · 40 rows',
    )
    await userEvent.selectOptions(screen.getByLabelText('Kind for Terrace 4-bed'), 'Flat')
    await userEvent.click(screen.getByRole('button', { name: 'Create type Terrace 4-bed' }))
    expect(fixes.fixGroup).toHaveBeenCalledWith({
      kind: 'type',
      key: 'terrace 4-bed',
      fix: { createKind: 'flat' },
    })
  })

  it('sets one paid-as-at date for every row without one, the end of last month first', async () => {
    const fixes = renderBanners([
      { kind: 'asAt', key: 'missing', label: 'No paid-as-at date', rows: 7 },
    ])
    const date = lastMonthEnd(todayInLagos())
    await userEvent.click(screen.getByRole('button', { name: `Use ${dueDateText(date)}` }))
    expect(fixes.fixGroup).toHaveBeenCalledWith({ kind: 'asAt', key: 'missing', fix: { date } })
  })

  it('puts an unknown block’s rows in one of the project’s blocks, or leaves it blank', async () => {
    const fixes = renderBanners([{ kind: 'block', key: 'block z', label: 'Block Z', rows: 3 }])
    await userEvent.click(screen.getByRole('button', { name: 'Use for these rows: Block Z' }))
    expect(fixes.fixGroup).toHaveBeenLastCalledWith({
      kind: 'block',
      key: 'block z',
      fix: { areaId: null },
    })
    await userEvent.selectOptions(screen.getByLabelText('Block for Block Z'), 'Block A')
    await userEvent.click(screen.getByRole('button', { name: 'Use for these rows: Block Z' }))
    expect(fixes.fixGroup).toHaveBeenLastCalledWith({
      kind: 'block',
      key: 'block z',
      fix: { areaId: AREAS[0]?.id },
    })
  })

  it('puts types first, then blocks, then the paid-as-at date', () => {
    renderBanners([
      { kind: 'asAt', key: 'missing', label: 'No paid-as-at date', rows: 7 },
      { kind: 'block', key: 'block z', label: 'Block Z', rows: 3 },
      { kind: 'type', key: 't', label: 'Terrace 4-bed', rows: 40 },
    ])
    const items = screen.getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(items[0]).toMatch(/Terrace 4-bed/)
    expect(items[1]).toMatch(/Block Z/)
    expect(items[2]).toMatch(/paid-as-at/)
  })

  it('folds into one card on phones that opens to the banners', async () => {
    renderBanners(
      [
        { kind: 'type', key: 't', label: 'Terrace 4-bed', rows: 40 },
        { kind: 'block', key: 'block z', label: 'Block Z', rows: 3 },
      ],
      true,
    )
    expect(screen.queryByRole('list', { name: 'Fix many rows at once' })).toBeNull()
    const card = screen.getByRole('button', { name: '2 things to fix for many rows at once' })
    expect(card).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(card)
    expect(card).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('list', { name: 'Fix many rows at once' })).toBeVisible()
  })
})
