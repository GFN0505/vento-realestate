import { FormAlert } from '../../components/auth/form-alert'
import { Button } from '../../ui/button'
import type { WrongDoor } from './wrong-door'

const COPY = {
  staff: {
    text: 'This is a Vento Real Estate staff account. Sign in on the staff sign-in.',
    action: 'Go to staff sign-in',
  },
  customer: {
    text: 'This is a Vento Real Estate customer account. Sign in on the customer sign-in.',
    action: 'Go to customer sign-in',
  },
} as const

/** The sentence alone, where there's no room for the button (the two-step check's hint line). */
export function WrongDoorText({ door }: { door: WrongDoor }) {
  return <>{COPY[door.account].text}</>
}

/** The other door's sign-in, with the email filled in when it's known. */
function doorHref(signInAt: string, email: string | undefined) {
  const url = new URL(signInAt)
  if (email) url.searchParams.set('email', email)
  return url.href
}

/**
 * The right password at the other app's door (decision 0067). Information, not an error: nothing
 * is wrong with what they typed. Still `role="alert"`, so it's announced as the form answers, and
 * one 44 px button to the door that works. No button when the other host isn't known.
 */
export function WrongDoorAlert({ door, email }: { door: WrongDoor; email?: string | undefined }) {
  const copy = COPY[door.account]
  return (
    <FormAlert
      variant="info"
      urgent
      action={
        door.signInAt && (
          <Button asChild variant="outline" size="lg" className="mt-3 w-full sm:w-auto">
            <a href={doorHref(door.signInAt, email?.trim() || undefined)}>{copy.action}</a>
          </Button>
        )
      }
    >
      {copy.text}
    </FormAlert>
  )
}
