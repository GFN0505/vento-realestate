import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import { listEntries, saveEntry } from '../outbox/outbox'
import { freshPhone, HALIMA, KUNLE, newEntry } from '../outbox/outbox.test-helpers'
import { QueueSheet } from './queue-sheet'

beforeEach(freshPhone)

describe('QueueSheet', () => {
  it("removes this person's queued entries from the phone after asking", async () => {
    await saveEntry(newEntry(HALIMA), [])
    await saveEntry(newEntry(HALIMA), [])
    await saveEntry(newEntry(KUNLE), [])
    const entries = await listEntries(HALIMA)
    render(<QueueSheet open onOpenChange={() => {}} entries={entries} />)

    await userEvent.click(screen.getByRole('button', { name: 'Remove from this phone' }))
    const confirm = screen.getByRole('alertdialog', { name: 'Remove 2 entries from this phone?' })
    expect(confirm).toHaveTextContent("They haven't reached Vento Real Estate.")
    await userEvent.click(screen.getByRole('button', { name: 'Remove entries' }))

    await waitFor(async () => expect(await listEntries(HALIMA)).toEqual([]))
    expect(await listEntries(KUNLE)).toHaveLength(1)
  })
})
