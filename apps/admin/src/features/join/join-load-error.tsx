import { type ErrorComponentProps, useRouter } from '@tanstack/react-router'
import { AuthHeader } from '@vento/ui/components/auth/auth-layout'
import { Button } from '@vento/ui/ui/button'
import { StaffAuthLayout } from '@/features/auth/staff-auth-layout'
import { useConsoleTitle } from '@/features/shell/use-console-title'

/** The link couldn't be checked (no connection, or the server failed): say so and offer a retry. */
export function JoinLoadError({ reset }: ErrorComponentProps) {
  const router = useRouter()
  useConsoleTitle("Couldn't open this invitation")
  return (
    <StaffAuthLayout>
      <AuthHeader title="Couldn't open this invitation">
        Couldn't reach Vento Real Estate. Check your connection and try again.
      </AuthHeader>
      <Button
        size="lg"
        variant="outline"
        className="w-full"
        onClick={() => {
          reset()
          void router.invalidate()
        }}
      >
        Try again
      </Button>
    </StaffAuthLayout>
  )
}
