import { useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { resetForNewSession } from '@vento/ui/account/me-query'
import { offerPasskeyAfterSignIn } from '@vento/ui/account/sign-in/passkey-offer-flag'
import { PasswordStep } from '@vento/ui/account/sign-in/password-step'
import { guessOtherDoor } from '@vento/ui/account/sign-in/wrong-door'
import { readRememberedEmail, rememberEmail } from '@vento/ui/lib/remembered-email'
import { safeRedirect } from '@vento/ui/lib/safe-redirect'
import { lazy, Suspense, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { StaffAuthLayout } from '@/features/auth/staff-auth-layout'
import { useConsoleTitle } from '@/features/shell/use-console-title'

// Every staff sign-in has a two-step check, but only after the password: its code input loads
// once the page is idle, off the first load and ready by the time it's needed.
const loadTwoStepCheck = () => import('@vento/ui/account/sign-in/two-step-check')
const TwoStepCheck = lazy(() => loadTwoStepCheck().then((m) => ({ default: m.TwoStepCheck })))

/** `elsewhere=customer`: the console's guard signed out a customer session (decision 0067). */
type Search = { redirect?: string; email?: string; elsewhere?: 'customer' }

export const Route = createFileRoute('/_auth/sign-in')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    redirect: typeof search.redirect === 'string' ? search.redirect : undefined,
    email: typeof search.email === 'string' ? search.email : undefined,
    elsewhere: search.elsewhere === 'customer' ? 'customer' : undefined,
  }),
  component: StaffSignInPage,
})

/**
 * Staff sign-in (SCREENS §15, pattern): the customer sign-in's steps (password, two-step check,
 * passkey) with the staff panel, no sign-up link and no Terms. A customer account's right
 * password here is refused by the API with the customer address, which the form links.
 */
function StaffSignInPage() {
  const search = Route.useSearch()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [twoStepFor, setTwoStepFor] = useState<string | null>(null)
  const [remembered] = useState(() => (search.email ? undefined : readRememberedEmail()))
  const [lastEmail, setLastEmail] = useState(search.email ?? remembered)
  const [keepSignedIn, setKeepSignedIn] = useState(false)
  const [door] = useState(() => (search.elsewhere ? guessOtherDoor('customer') : null))
  useConsoleTitle('Sign in')
  useEffect(() => {
    const whenIdle =
      window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 500))
    whenIdle(() => void loadTwoStepCheck().catch(() => {}))
  }, [])

  function finish(
    email = lastEmail,
    keep = keepSignedIn,
    method: 'password' | 'passkey' = 'password',
  ) {
    if (email) rememberEmail(email, keep)
    if (method === 'password') offerPasskeyAfterSignIn()
    resetForNewSession(queryClient)
    // The console's guard takes it from here: two-step setup first if it isn't on yet.
    void navigate({ href: safeRedirect(search.redirect), replace: true })
  }

  return (
    <StaffAuthLayout
      back={
        twoStepFor ? { label: 'Back to sign in', onClick: () => setTwoStepFor(null) } : undefined
      }
    >
      {twoStepFor ? (
        <Suspense>
          <TwoStepCheck
            email={twoStepFor}
            onSignedIn={() => finish()}
            onBack={() => setTwoStepFor(null)}
            resetBy="another super-admin"
            onRestart={(message) => {
              setTwoStepFor(null)
              toast.error(message)
            }}
          />
        </Suspense>
      ) : (
        <PasswordStep
          intro="For Vento Real Estate staff."
          footnote={null}
          initialDoor={door}
          defaultEmail={lastEmail}
          remembered={!!remembered && lastEmail === remembered}
          onResult={(result, email, keep) => {
            setLastEmail(email)
            setKeepSignedIn(keep)
            if (result.status === 'two-step') return setTwoStepFor(email)
            // A staff email is proven when the account is made from its invitation, so this
            // can't happen for staff; say what helps rather than send them to a page that isn't here.
            if (result.status === 'unverified') {
              return void toast.error('Open your staff invitation email to finish setting up.')
            }
            finish(email, keep)
          }}
          onPasskeySignedIn={(keep) => finish('', keep, 'passkey')}
        />
      )}
    </StaffAuthLayout>
  )
}
