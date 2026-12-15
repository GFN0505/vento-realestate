import { act, render, renderHook, screen } from '@testing-library/react'
import type { OverdueRow } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { SelectionBar } from './selection-bar'
import { useOverdueSelection } from './use-overdue-selection'

const row = (n: number, hasEmail = true) =>
  ({
    subscriptionId: `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`,
    buyer: { name: `Buyer ${n}` },
    hasEmail,
  }) as OverdueRow

describe('picking buyers for Send reminder', () => {
  it('counts those picked and those without an email', () => {
    const { result } = renderHook(() => useOverdueSelection())
    act(() => result.current.toggle(row(1)))
    act(() => result.current.toggle(row(2, false)))
    render(<SelectionBar selection={result.current} online onSend={vi.fn()} />)
    expect(screen.getByText('2 selected')).toBeVisible()
    expect(screen.getByText(/No email for 1/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Send reminder' })).toBeEnabled()
  })

  it('stops at 50 and says so', () => {
    const { result } = renderHook(() => useOverdueSelection())
    const rows = Array.from({ length: 60 }, (_, i) => row(i + 1))
    act(() => result.current.togglePage(rows))
    expect(result.current.size).toBe(50)
    act(() => result.current.toggle(rows[59] as OverdueRow))
    expect(result.current.size).toBe(50)
    render(<SelectionBar selection={result.current} online onSend={vi.fn()} />)
    expect(screen.getByText('You can send up to 50 reminders at a time.')).toBeVisible()
  })

  it('lets the whole page go from its box, and is gone once nothing is picked', () => {
    const { result } = renderHook(() => useOverdueSelection())
    const rows = [row(1), row(2)]
    act(() => result.current.togglePage(rows))
    expect(result.current.pageState(rows)).toBe(true)
    act(() => result.current.togglePage(rows))
    expect(result.current.pageState(rows)).toBe(false)
    const { container } = render(
      <SelectionBar selection={result.current} online onSend={vi.fn()} />,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
