import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Beacon } from '@vento/shared'
import { describe, expect, it, vi } from 'vitest'
import { usePasteBeacons } from './paste-beacons-dialog'

const TABLE = [
  'Beacon\tEasting\tNorthing',
  'SC/LA 4410\t587,580.67\t714,953.05',
  'SC/LA 4411\t587,791.58\t714,967.57',
  'SC/LA 4412\t587,844.82\t714,829.27',
].join('\n')

function Harness({
  existingCount,
  onApply,
}: {
  existingCount: number
  onApply: (beacons: Beacon[]) => void
}) {
  const paste = usePasteBeacons({ existingCount, onApply })
  return (
    <>
      <button type="button" onClick={paste.open}>
        Paste from Excel
      </button>
      <button type="button" onClick={() => paste.pasteText(TABLE)}>
        Paste in a cell
      </button>
      {paste.dialog}
    </>
  )
}

async function pasteIntoDialog(text: string) {
  await userEvent.click(screen.getByRole('button', { name: 'Paste from Excel' }))
  await userEvent.click(screen.getByLabelText('Beacon table'))
  await userEvent.paste(text)
}

describe('Paste from Excel', () => {
  it('fills an empty grid at once with what it read, separators and header handled', async () => {
    const onApply = vi.fn()
    render(<Harness existingCount={0} onApply={onApply} />)
    await pasteIntoDialog(TABLE)

    expect(screen.getByText('3 beacons found')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Use these beacons' }))

    expect(onApply).toHaveBeenCalledWith([
      { label: 'SC/LA 4410', easting: '587580.67', northing: '714953.05' },
      { label: 'SC/LA 4411', easting: '587791.58', northing: '714967.57' },
      { label: 'SC/LA 4412', easting: '587844.82', northing: '714829.27' },
    ])
  })

  it('asks before replacing the beacons already in the grid', async () => {
    const onApply = vi.fn()
    render(<Harness existingCount={5} onApply={onApply} />)
    await pasteIntoDialog(TABLE)
    await userEvent.click(screen.getByRole('button', { name: 'Use these beacons' }))

    const confirm = screen.getByRole('alertdialog', { name: 'Replace the 5 beacons you have?' })
    expect(confirm).toHaveTextContent('The 3 pasted beacons take their place.')
    expect(onApply).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Replace beacons' }))
    expect(onApply).toHaveBeenCalledOnce()
  })

  it('lists each row’s problem and waits for it to be fixed', async () => {
    const onApply = vi.fn()
    render(<Harness existingCount={0} onApply={onApply} />)
    await pasteIntoDialog('SC/LA 4410\t587580.67\t714953.05\nSC/LA 4411\t587791.58\tnorth')

    expect(screen.getByText('Row 2: add an easting and a northing.')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Use these beacons' })).toBeDisabled()
  })

  it('takes a table pasted into a grid cell the same way, asking first over beacons', async () => {
    const onApply = vi.fn()
    render(<Harness existingCount={2} onApply={onApply} />)
    await userEvent.click(screen.getByRole('button', { name: 'Paste in a cell' }))

    await userEvent.click(screen.getByRole('button', { name: 'Replace beacons' }))
    expect(onApply).toHaveBeenCalledWith(expect.arrayContaining([expect.any(Object)]))
  })
})
