import { Link } from '@tanstack/react-router'
import type { AuthFailure } from '../../lib/auth-errors'
import { formatCountdown } from './use-countdown'
import { WrongDoorText } from './wrong-door-text'

const resetLink = (
  <Link to="/forgot-password" className="font-semibold underline underline-offset-2">
    reset your password
  </Link>
)

/** The words for a sign-in failure, with the reset link and the live wait where they apply. */
export function AuthFailureText({
  failure,
  secondsLeft,
}: {
  failure: AuthFailure
  secondsLeft: number
}) {
  if (failure.kind === 'wrong-password') {
    return <>Invalid email or password</>
  }
  // The right password at the other app's door: name the address that works (decision 0067).
  if (failure.kind === 'wrong-door' && failure.door) return <WrongDoorText door={failure.door} />
  if (failure.kind === 'locked') {
    const wait = secondsLeft > 0 ? formatCountdown(secondsLeft) : '15 minutes'
    return (
      <>
        Too many wrong {failure.lockedBy}. Try again in <span className="tabular-nums">{wait}</span>
        , or {resetLink}.
      </>
    )
  }
  return <>{failure.message}</>
}
