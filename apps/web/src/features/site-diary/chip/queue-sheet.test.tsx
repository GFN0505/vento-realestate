import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listEntries, saveEntry, updateEntry } from '../outbox/outbox'
import { freshPhone, HALIMA, KUNLE, newDelivery, newEntry } from '../outbox/outbox.test-helpers'
import { QueueSheet } from './queue-sheet'

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}))

beforeEach(freshPhone)

describe('QueueSheet', () => {
  it("removes this person's queued entries from the phone after asking", async () => {
    await saveEntry(newEntry(HALIMA), [])
    await saveEntry(newEntry(HALIMA), [])
    await saveEntry(newEntry(KUNLE), [])
    const entries = await listEntries(HALIMA)
    render(<QueueSheet open onOpenChange={() => {}} entries={entries} />)

    await userEvent.click(screen.getByRole('button', { name: 'Remove all 2 from this phone' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Remove 2 entries from this phone?' })
    expect(confirm).toHaveTextContent("They haven't reached Vento Real Estate.")
    await userEvent.click(screen.getByRole('button', { name: 'Remove 2 entries' }))

    await waitFor(async () => expect(await listEntries(HALIMA)).toEqual([]))
    expect(await listEntries(KUNLE)).toHaveLength(1)
  })

  it('closes only the confirm on Escape, and offers no second Remove for one refused delivery', async () => {
    const delivery = newDelivery(HALIMA)
    await saveEntry(delivery, [])
    await updateEntry(delivery.clientId, {
      status: 'refused',
      refusal: { reason: 'over_receipt', message: 'Only 0 bags are left.', at: delivery.savedAt },
    })
    const onOpenChange = vi.fn()
    render(<QueueSheet open onOpenChange={onOpenChange} entries={await listEntries(HALIMA)} />)

    const removes = screen.getAllByRole('button', { name: 'Remove from this phone' })
    expect(removes).toHaveLength(1)
    await userEvent.click(removes[0] as HTMLElement)
    expect(screen.getByRole('alertdialog', { name: 'Remove this delivery?' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
    expect(screen.getByRole('dialog', { name: 'Waiting to sync' })).toBeVisible()
  })
})
