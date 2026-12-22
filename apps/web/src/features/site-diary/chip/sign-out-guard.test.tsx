import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listEntries, saveEntry } from '../outbox/outbox'
import { freshPhone, HALIMA, newEntry } from '../outbox/outbox.test-helpers'
import { askInDialog, confirmSignOut } from './sign-out-guard'
import { SignOutWarning } from './sign-out-warning'

beforeEach(freshPhone)

describe('sign-out with entries on the phone', () => {
  it('signs out without asking when nothing waits', async () => {
    const ask = vi.fn()
    expect(await confirmSignOut(HALIMA.userId, ask)).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('stays, keeps them, or removes them from this phone', async () => {
    await saveEntry(newEntry(HALIMA), [])
    expect(await confirmSignOut(HALIMA.userId, async () => 'stay')).toBe(false)
    expect(await confirmSignOut(HALIMA.userId, async () => 'keep')).toBe(true)
    expect(await listEntries(HALIMA)).toHaveLength(1)
    expect(await confirmSignOut(HALIMA.userId, async () => 'remove')).toBe(true)
    expect(await listEntries(HALIMA)).toEqual([])
  })

  it('asks in its own dialog, with no outbox chip on the page', async () => {
    await saveEntry(newEntry(HALIMA), [])
    const hosts = document.body.childElementCount
    const answer = confirmSignOut(HALIMA.userId, askInDialog)
    await screen.findByRole('alertdialog', { name: "1 entry hasn't synced" })
    await userEvent.click(screen.getByRole('button', { name: 'Sign out anyway' }))
    expect(await answer).toBe(true)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    // The dialog's root unmounts on a timer after it closes: wait for it, or it fires after teardown ("window is not defined").
    await waitFor(() => expect(document.body.childElementCount).toBe(hosts))
  })
})

describe('SignOutWarning', () => {
  it('asks again before removing entries that never reached the server', async () => {
    const answer = vi.fn()
    render(<SignOutWarning counts={{ diary: 2, goods: 0 }} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Remove from this phone' }))

    const confirm = screen.getByRole('alertdialog', { name: 'Remove 2 entries from this phone?' })
    expect(confirm).toHaveTextContent("They haven't reached Vento Real Estate.")
    await userEvent.click(screen.getByRole('button', { name: 'Remove and sign out' }))
    expect(answer).toHaveBeenCalledWith('remove')
  })

  it('counts deliveries beside entries', async () => {
    render(<SignOutWarning counts={{ diary: 1, goods: 2 }} answer={vi.fn()} />)
    expect(
      screen.getByRole('alertdialog', { name: "1 entry and 2 deliveries haven't synced" }),
    ).toBeInTheDocument()
  })

  it('stays signed in on Stay signed in', async () => {
    const answer = vi.fn()
    render(<SignOutWarning counts={{ diary: 1, goods: 0 }} answer={answer} />)
    await userEvent.click(screen.getByRole('button', { name: 'Stay signed in' }))
    expect(answer).toHaveBeenCalledWith('stay')
  })
})
