import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { countForUser, type KindCounts, removeForUser } from '../outbox/outbox'
import { type SignOutChoice, SignOutWarning } from './sign-out-warning'

// "2 entries haven't synced" (or "1 entry and 1 delivery") before sign-out (spec, Offline). The question is asked whenever the
// person has entries on this phone, whichever page is open and whether or not the outbox chip
// is shown (a removed permission hides the chip, not the entries): the dialog mounts itself.

export type Ask = (counts: KindCounts) => Promise<SignOutChoice>

// Leaves time for the dialog's closing animation before it's unmounted.
const CLOSE_MS = 250

/** Shows the warning in its own root and resolves with the person's choice. */
export const askInDialog: Ask = (counts) => {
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
    root.render(createElement(SignOutWarning, { counts, answer }))
  })
}

/**
 * True to go ahead with sign-out. "Sign out anyway" keeps the entries for the next sign-in;
 * "Remove from this phone" deletes them (text and photos) first.
 */
export async function confirmSignOut(userId: string, ask: Ask = askInDialog): Promise<boolean> {
  const counts = await countForUser(userId).catch(() => ({ diary: 0, goods: 0 }))
  if (counts.diary + counts.goods === 0) return true
  const choice = await ask(counts)
  if (choice === 'stay') return false
  if (choice === 'remove') await removeForUser(userId).catch(() => 0)
  return true
}
