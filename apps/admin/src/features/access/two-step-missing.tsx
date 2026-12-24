import { Link } from '@tanstack/react-router'
import { ErrorState, ErrorText } from '@vento/ui/components/errors/error-state'
import { Button } from '@vento/ui/ui/button'
import { SmartphoneIcon } from 'lucide-react'
import { useConsoleTitle } from '../shell/use-console-title'

/**
 * A super-admin whose two-step was reset (spec): the console stays closed until the
 * authenticator app is set up again, on the staff setup page.
 */
export function TwoStepMissing() {
  useConsoleTitle('Set up two-step')
  return (
    <ErrorState
      icon={SmartphoneIcon}
      tone="amber"
      title="Set up two-step to use the Vento Real Estate console"
      actions={
        <Button asChild>
          <Link to="/two-step/setup">Set up two-step</Link>
        </Button>
      }
    >
      <ErrorText>You'll need a code from your authenticator app each time you open it.</ErrorText>
    </ErrorState>
  )
}
