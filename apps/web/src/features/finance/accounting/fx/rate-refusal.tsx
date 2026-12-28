import { Alert, AlertDescription } from '@vento/ui/ui/alert'
import { Button } from '@vento/ui/ui/button'
import { CircleAlertIcon, TriangleAlertIcon } from 'lucide-react'
import { FX_COPY } from './fx-words'
import type { RateRefusal } from './use-rate-form'

/** Where the cursor goes when "already a rate" is said. */
export const CORRECT_IT_ID = 'fx-correct-it'

type Props = {
  refusal: RateRefusal | null
  offline: boolean
  onCorrectIt?: () => void
  onWithdraw?: () => void
}

/**
 * Above the sheet's buttons, said as it happened: a jump in amber (the primary button becomes
 * **Add anyway**), a rate already there with **Correct it**, a used one with **Withdraw it**,
 * anything else in red. Announced politely; nothing above the fields moves.
 */
export function RateRefusalNote({ refusal, offline, onCorrectIt, onWithdraw }: Props) {
  const message = refusal?.message ?? (offline ? FX_COPY.offline : null)
  return (
    <div aria-live="polite" className="empty:hidden">
      {message && (
        <Alert variant={refusal?.kind === 'jump' ? 'warning' : 'destructive'}>
          {refusal?.kind === 'jump' ? (
            <TriangleAlertIcon aria-hidden />
          ) : (
            <CircleAlertIcon aria-hidden />
          )}
          <AlertDescription className="flex flex-col items-start gap-2">
            <span>{message}</span>
            {refusal?.kind === 'stale' && refusal.now && <span>{refusal.now}</span>}
            {onCorrectIt && (
              <Button
                id={CORRECT_IT_ID}
                type="button"
                variant="outline"
                size="sm"
                onClick={onCorrectIt}
                className="max-md:h-11"
              >
                Correct it
              </Button>
            )}
            {onWithdraw && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onWithdraw}
                className="max-md:h-11"
              >
                Withdraw it
              </Button>
            )}
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
