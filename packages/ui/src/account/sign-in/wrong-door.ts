import { AUTH_ERROR_CODES as C } from '@vento/shared'

/*
 * The wrong front door (decision 0067): a staff account at the customer sign-in, or a customer
 * account at the staff sign-in. The API answers this only after a correct password or passkey,
 * with the right address in `signInAt`; a wrong password never reveals which kind an email is.
 */

export type WrongDoor = {
  /** Whose account it is: `staff` belongs on the admin host, `customer` on the app host. */
  account: 'staff' | 'customer'
  /** The other host's sign-in page, or null when it isn't known (then the copy names no host). */
  signInAt: string | null
}

/** Only an http(s) origin is ever linked to: the value comes over the network. */
export function safeSignInAt(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return `${url.origin}/sign-in`
  } catch {
    return null
  }
}

/** The refusal in an `/api/auth` error body, if that's what it is. */
export function wrongDoorFrom(error: { code?: string | undefined; signInAt?: unknown }) {
  const account =
    error.code === C.STAFF_ACCOUNT_ELSEWHERE
      ? 'staff'
      : error.code === C.CUSTOMER_ACCOUNT_ELSEWHERE
        ? 'customer'
        : null
  return account ? ({ account, signInAt: safeSignInAt(error.signInAt) } as WrongDoor) : null
}

/**
 * The other host, when this app was sent to sign-in without a server answer (its guard found a
 * session of the wrong kind). The hosts are siblings: `admin.` + the customer host (production
 * and staging). Locally the two apps differ only by port, so nothing is guessed there.
 */
export function guessOtherDoor(
  account: WrongDoor['account'],
  location: Pick<Location, 'protocol' | 'host'> = window.location,
): WrongDoor {
  const { protocol, host } = location
  const other =
    account === 'staff'
      ? host.startsWith('localhost') || /^[\d.]+(:\d+)?$/.test(host)
        ? null
        : `admin.${host}`
      : host.startsWith('admin.')
        ? host.slice('admin.'.length)
        : null
  return { account, signInAt: other ? safeSignInAt(`${protocol}//${other}`) : null }
}
