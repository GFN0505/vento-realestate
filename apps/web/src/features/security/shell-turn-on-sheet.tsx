import { TurnOnSheet } from '@vento/ui/account/security/dialogs/turn-on-sheet'
import { useShellActions } from '@/features/shell/use-shell-actions'

type Props = { open: boolean; required: boolean; onClose: () => void; onDone?: () => void }

/** Turn on two-step from the shell; when it's required, this app's sign-out is the way out. */
export function ShellTurnOnSheet({ required, ...props }: Props) {
  const actions = useShellActions()
  return required ? (
    <TurnOnSheet {...props} required onSignOut={() => void actions.signOut()} />
  ) : (
    <TurnOnSheet {...props} />
  )
}
