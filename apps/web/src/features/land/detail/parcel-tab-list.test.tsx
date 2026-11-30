import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import type { ParcelTab } from './parcel-search'
import { ParcelTabList } from './parcel-tab-list'

// Below 1024 px all four are tabs (slice 3 adds Boundary after Encumbrances).
const TABS: readonly ParcelTab[] = ['documents', 'encumbrances', 'boundary', 'activity']
const LABELS: Record<string, string> = {
  documents: 'Documents',
  encumbrances: 'Encumbrances',
  boundary: 'Boundary',
  activity: 'Activity',
}

function Tabs() {
  const [current, setCurrent] = useState<ParcelTab>('documents')
  return (
    <ParcelTabList tabs={TABS} current={current} label={(t) => LABELS[t] ?? t} onTab={setCurrent} />
  )
}

const tab = (name: string) => screen.getByRole('tab', { name })

describe('ParcelTabList', () => {
  it('has one tab in the Tab order: the selected one', () => {
    render(<Tabs />)

    expect(tab('Documents')).toHaveAttribute('tabindex', '0')
    expect(tab('Encumbrances')).toHaveAttribute('tabindex', '-1')
    expect(tab('Boundary')).toHaveAttribute('tabindex', '-1')
    expect(tab('Activity')).toHaveAttribute('tabindex', '-1')
  })

  it('moves and selects with the arrows, wrapping at the ends', async () => {
    render(<Tabs />)
    await userEvent.tab()
    await userEvent.keyboard('{ArrowRight}')

    expect(tab('Encumbrances')).toHaveFocus()
    expect(tab('Encumbrances')).toHaveAttribute('aria-selected', 'true')
    expect(tab('Encumbrances')).toHaveAttribute('tabindex', '0')
    expect(tab('Documents')).toHaveAttribute('tabindex', '-1')

    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    expect(tab('Activity')).toHaveFocus()
    expect(tab('Activity')).toHaveAttribute('aria-selected', 'true')

    await userEvent.keyboard('{ArrowLeft}')
    expect(tab('Boundary')).toHaveFocus()
    expect(tab('Boundary')).toHaveAttribute('aria-selected', 'true')
  })

  it('jumps to the first and last with Home and End', async () => {
    render(<Tabs />)
    await userEvent.tab()
    await userEvent.keyboard('{End}')
    expect(tab('Activity')).toHaveFocus()

    await userEvent.keyboard('{Home}')
    expect(tab('Documents')).toHaveFocus()
    expect(tab('Documents')).toHaveAttribute('aria-selected', 'true')
  })
})
