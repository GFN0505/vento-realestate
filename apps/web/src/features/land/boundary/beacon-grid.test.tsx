import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BeaconGrid } from './beacon-grid'
import { closingSide, newDraft, sidesByRow } from './boundary-values'
import { useBoundaryDraft } from './use-boundary-draft'

function Grid({ onPasteTable = vi.fn() }: { onPasteTable?: (text: string) => void }) {
  const api = useBoundaryDraft(() => newDraft('system'))
  return (
    <BeaconGrid
      beacons={api.draft.beacons}
      problems={api.shown}
      sides={sidesByRow(api.draft)}
      closing={closingSide(api.draft)}
      onCell={api.setCell}
      onLeave={api.leaveCell}
      onAdd={api.addBeacon}
      onRemove={api.removeBeacon}
      onPasteTable={onPasteTable}
    />
  )
}

const easting = (n: number) => screen.getByRole('textbox', { name: `Easting, Beacon ${n}` })

describe('the beacon grid', () => {
  it('moves down the column on Enter, like a spreadsheet, and never submits', async () => {
    const submit = vi.fn((e: Event) => e.preventDefault())
    render(
      <form onSubmit={(e) => submit(e.nativeEvent)}>
        <Grid />
      </form>,
    )
    await userEvent.type(easting(1), '587580.67{Enter}')

    await waitFor(() => expect(easting(2)).toHaveFocus())
    expect(submit).not.toHaveBeenCalled()
  })

  it('adds a row when Enter is pressed on the last one', async () => {
    render(<Grid />)
    await userEvent.type(easting(3), '587844.82{Enter}')

    await waitFor(() => expect(easting(4)).toHaveFocus())
    expect(screen.getAllByRole('textbox', { name: /^Easting/ })).toHaveLength(4)
  })

  it('hands a table pasted into any cell to the paste, and keeps a single value as typed', async () => {
    const onPasteTable = vi.fn()
    render(<Grid onPasteTable={onPasteTable} />)

    await userEvent.click(easting(2))
    await userEvent.paste('SC/LA 4410\t587580.67\t714953.05\nSC/LA 4411\t587791.58\t714967.57')
    expect(onPasteTable).toHaveBeenCalledWith(
      'SC/LA 4410\t587580.67\t714953.05\nSC/LA 4411\t587791.58\t714967.57',
    )
    expect(easting(2)).toHaveValue('')

    await userEvent.paste('587791.58')
    expect(easting(2)).toHaveValue('587791.58')
    expect(onPasteTable).toHaveBeenCalledTimes(1)
  })

  it('says what a cell needs once it is left, and drops thousands separators', async () => {
    render(<Grid />)
    await userEvent.type(easting(1), '587,580.67')
    await userEvent.tab()
    expect(easting(1)).toHaveValue('587580.67')

    await userEvent.type(screen.getByRole('textbox', { name: 'Northing, Beacon 1' }), 'north')
    await userEvent.tab()
    expect(screen.getByText('Enter the northing in metres, like 712880.15')).toBeVisible()
    expect(screen.getByRole('textbox', { name: 'Northing, Beacon 1' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
  })

  it('removes a beacon by its name', async () => {
    render(<Grid />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Beacon 2 label' }), 'SC/LA 4411')
    await userEvent.click(screen.getByRole('button', { name: 'Remove SC/LA 4411' }))
    expect(screen.getAllByRole('textbox', { name: /^Easting/ })).toHaveLength(2)
  })
})

describe('the beacons on a phone', () => {
  const real = window.matchMedia
  afterEach(() => {
    window.matchMedia = real
  })

  it('are cards, not a table that scrolls sideways, with a 44 px remove', async () => {
    window.matchMedia = ((query: string) => ({
      matches: query === '(max-width: 639px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
    render(<Grid />)

    expect(screen.queryByRole('table')).toBeNull()
    const cards = screen.getByRole('list', { name: 'Beacons' })
    expect(within(cards).getAllByRole('listitem')).toHaveLength(3)
    await userEvent.type(easting(1), '587580.67{Enter}')
    await waitFor(() => expect(easting(2)).toHaveFocus())
    expect(screen.getAllByRole('button', { name: /^Remove/ })[0]).toHaveClass('size-11')
  })
})
