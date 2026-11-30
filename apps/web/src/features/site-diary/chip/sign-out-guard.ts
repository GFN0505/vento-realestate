import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { countForUser, removeForUser } from '../outbox/outbox'
import { type SignOutChoice, SignOutWarning } from './sign-out-warning'

// "2 entries haven't synced" before sign-out (spec, Offline). The question is asked whenever the
// person has entries on this phone, whichever page is open and whether or not the outbox chip
// is shown (a removed permission hides the chip, not the entries): the dialog mounts itself.

export type Ask = (count: number) => Promise<SignOutChoice>

// Leaves time for the dialog's closing animation before it's unmounted.
const CLOSE_MS = 250

/** Shows the warning in its own root and resolves with the person's choice. */
export const askInDialog: Ask = (count) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  return new Promise((resolve) => {
    const answer = (choice: SignOutChoice) => {
      resolve(choice)
      setTimeout(() => {
        root.unmount()
        host.remove()
      }, CLOSE_MS)
    }
    root.render(createElement(SignOutWarning, { count, answer }))
  })
}

/**
 * True to go ahead with sign-out. "Sign out anyway" keeps the entries for the next sign-in;
 * "Remove from this phone" deletes them (text and photos) first.
 */
export async function confirmSignOut(userId: string, ask: Ask = askInDialog): Promise<boolean> {
  const count = await countForUser(userId).catch(() => 0)
  if (count === 0) return true
  const choice = await ask(count)
  if (choice === 'stay') return false
  if (choice === 'remove') await removeForUser(userId).catch(() => 0)
  return true
}
