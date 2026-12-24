import { useQueryClient } from '@tanstack/react-query'
import { LoaderCircleIcon } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { BackupCodes } from '../../../components/auth/backup-codes'
import { FormAlert } from '../../../components/auth/form-alert'
import { Button } from '../../../ui/button'
import { DialogBody, DialogFooter } from '../../../ui/dialog'
import { useVentoClient } from '../../client-context'
import { securityQuery } from '../../security-queries'
import { TwoStepSetupSteps } from '../../two-step/two-step-setup'
import { twoStepSetupUi } from '../../two-step/two-step-setup-ui'
import { useTwoStepSetup } from '../../two-step/use-two-step-setup'
import { useMe } from '../../use-me'
import { CLEARED_NOTE, useClearedOnExpiry } from '../use-cleared-on-expiry'
import { DialogFrame, dialogBodyClass, dialogFooterClass, dialogFormClass } from './dialog-frame'

type Props = {
  open: boolean
  onClose: () => void
  /** After the codes are saved, e.g. reload what was refused while two-step was missing. */
  onDone?: () => void
} & (
  | {
      /** Two-step is required now (the 7 days ran out): no closing, but Sign out stays. */
      required: true
      /** The app's sign-out, offered as "Not now?": a required sheet always has a way out. */
      onSignOut: () => void
    }
  | { required?: false; onSignOut?: never }
)

/**
 * Turn on two-step (spec, 4 clicks): 2a's steps in a sheet over the page, then the backup codes.
 * Also opened by the "requires two-step" banner and when the 7 days run out mid-work, so the
 * page and whatever was typed on it stay underneath.
 */
export function TurnOnSheet({ open, onClose, onDone, ...exit }: Props) {
  const me = useMe()
  const signOut = exit.required ? exit.onSignOut : undefined
  const required = signOut !== undefined
  const [stage, setStage] = useState<'setup' | 'codes'>('setup')
  if (!open && stage !== 'setup') setStage('setup')
  const org = me.twoStepRequiredBy?.reason === 'organization' ? me.twoStepRequiredBy : null
  return (
    <DialogFrame
      open={open}
      // The codes must be saved before it closes (spec): two-step is already on by then.
      busy={required || stage === 'codes'}
      onClose={onClose}
      title={stage === 'codes' ? 'Two-step is on' : 'Set up two-step sign-in'}
      description={
        stage === 'codes'
          ? undefined
          : org
            ? `${org.organizationName} requires a code from an authenticator app when you sign in. It takes about a minute.`
            : 'Add a code from an authenticator app when you sign in. It takes about a minute.'
      }
      className="md:max-w-[560px]"
    >
      {open && (
        <TurnOnFlow
          onStage={setStage}
          onClose={() => {
            onClose()
            onDone?.()
          }}
          email={me.user.email}
          onSignOut={signOut}
        />
      )}
    </DialogFrame>
  )
}

type FlowProps = {
  onStage: (stage: 'setup' | 'codes') => void
  onClose: () => void
  email: string
  /** Set only while two-step is required. */
  onSignOut?: () => void
}

function TurnOnFlow(props: FlowProps) {
  const [attempt, setAttempt] = useState(0)
  // A session that ends mid-setup starts again from the password, which is never kept.
  const cleared = useClearedOnExpiry(() => setAttempt((n) => n + 1))
  return <Flow key={attempt} cleared={cleared} {...props} />
}

function Flow({ cleared, onStage, onClose, email, onSignOut }: FlowProps & { cleared: boolean }) {
  const queryClient = useQueryClient()
  const { orpc } = useVentoClient()
  const setup = useTwoStepSetup()
  const [saved, setSaved] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const codes = setup.stage.name === 'codes'
  useEffect(() => onStage(codes ? 'codes' : 'setup'), [codes, onStage])

  if (setup.stage.name === 'codes') {
    return (
      <div className={dialogFormClass}>
        <DialogBody className={dialogBodyClass}>
          <BackupCodes
            codes={setup.stage.backupCodes}
            email={email}
            saved={saved}
            onSavedChange={setSaved}
          />
        </DialogBody>
        <DialogFooter className={dialogFooterClass}>
          <Button
            disabled={!saved || finishing}
            aria-busy={finishing || undefined}
            onClick={async () => {
              setFinishing(true)
              // The banner, Team and the Sign-in card all read these.
              await Promise.all([
                queryClient.invalidateQueries({ queryKey: orpc.account.me.key() }),
                queryClient.invalidateQueries({ queryKey: securityQuery(orpc).queryKey }),
              ])
              toast.success('Two-step is on')
              onClose()
            }}
          >
            {finishing && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            Done
          </Button>
        </DialogFooter>
      </div>
    )
  }

  return (
    <DialogBody className={`${dialogBodyClass} pb-5`}>
      {cleared && <FormAlert variant="info">{CLEARED_NOTE}</FormAlert>}
      <TwoStepSetupSteps setup={setup} />
      {onSignOut && (
        <p className="border-t pt-3 text-muted-foreground text-xs">
          Not now?{' '}
          <button
            type="button"
            onClick={() => {
              twoStepSetupUi.close()
              onSignOut()
            }}
            className="rounded-sm font-semibold text-link outline-hidden hover:underline focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-ring max-md:inline-flex max-md:min-h-11 max-md:items-center"
          >
            Sign out
          </button>
        </p>
      )}
    </DialogBody>
  )
}
