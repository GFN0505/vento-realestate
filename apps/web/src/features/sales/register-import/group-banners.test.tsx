import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { dueDateText } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { todayInLagos } from '@/lib/format'
import { GroupBanners } from './group-banners'
import { fixesFixture } from './register.fixture'
import { lastMonthEnd } from './register-words'

const AREAS = [{ id: '0193b3a4-6c1e-7d2f-9a8b-000000000001', name: 'Block A' }]

function renderBanners(groups: Parameters<typeof GroupBanners>[0]['groups']) {
  const fixes = fixesFixture()
  render(
    <GroupBanners
      groups={groups}
      projectName="Parkview Residences"
      areas={AREAS}
      types={[]}
      fixes={fixes}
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
})
