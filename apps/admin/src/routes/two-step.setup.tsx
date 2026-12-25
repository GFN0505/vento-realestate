import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { TwoStepSetupSteps } from '@vento/ui/account/two-step/two-step-setup'
import { useTwoStepSetup } from '@vento/ui/account/two-step/use-two-step-setup'
import { AuthHeader } from '@vento/ui/components/auth/auth-layout'
import { BackupCodes } from '@vento/ui/components/auth/backup-codes'
import { Button } from '@vento/ui/ui/button'
import { useState } from 'react'
import { toast } from 'sonner'
import { StaffAuthLayout } from '@/features/auth/staff-auth-layout'
import { useConsoleTitle } from '@/features/shell/use-console-title'
import { requireStaff, staffMeQuery } from '@/lib/staff-session'

/*
 * Staff two-step setup (SCREENS §15, pattern): the customer app's setup page at the staff door.
 * A staff account opens the console only with two-step on (0021); after a reset (`nextStep:
 * 'two_step_setup'`) the console's guard sends them here first.
 */
export const Route = createFileRoute('/two-step/setup')({
  beforeLoad: async ({ context, location }) => ({
    me: await requireStaff(context.queryClient, location, { setup: true }),
  }),
  component: TwoStepSetupPage,
})

function TwoStepSetupPage() {
  const { me: initial } = Route.useRouteContext()
  const { data: me = initial } = useQuery(staffMeQuery())
  const setup = useTwoStepSetup()
  const [saved, setSaved] = useState(false)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  useConsoleTitle('Set up two-step')

  // The setup screen keeps a way out (spec): someone on a shared PC, or not ready, signs out.
  async function leave() {
    const { signOut } = await import('@/lib/sign-out')
    await signOut(queryClient)
    void navigate({ to: '/sign-in', replace: true })
  }

  async function finish() {
    // After a reset the new code doesn't open the console by itself (security review M1): the
    // console asks "Confirm it's you" next, and the code just typed can't be used twice.
    toast.success('Two-step is on', {
      description: 'To open the console, enter the next code your app shows.',
    })
    await queryClient.invalidateQueries({ queryKey: staffMeQuery().queryKey })
    void navigate({ to: '/', replace: true })
  }

  if (setup.stage.name === 'codes') {
    return (
      <StaffAuthLayout>
        <AuthHeader title="Two-step is on" />
        <BackupCodes
          codes={setup.stage.backupCodes}
          email={me.user.email}
          saved={saved}
          onSavedChange={setSaved}
        />
        <Button size="lg" className="w-full" disabled={!saved} onClick={() => void finish()}>
          Continue
        </Button>
      </StaffAuthLayout>
    )
  }

  return (
    <StaffAuthLayout wide>
      <AuthHeader title="Set up two-step sign-in">
        Staff accounts need it every time you sign in. It takes about a minute.
      </AuthHeader>
      <TwoStepSetupSteps setup={setup} />
      <Button variant="ghost" className="mx-auto mt-2 min-h-11" onClick={() => void leave()}>
        Sign out
      </Button>
    </StaffAuthLayout>
  )
}
