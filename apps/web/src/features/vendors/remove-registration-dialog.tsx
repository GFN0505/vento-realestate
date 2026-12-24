import { useQueryClient } from '@tanstack/react-query'
import { registrationBodyName, removeRegistrationInput } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Textarea } from '@vento/ui/ui/textarea'
import { useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { client } from '@/lib/orpc'
import type { RemoveRegistrationProps } from './vendor-sheets-lazy'
import { invalidateVendors, vendorQuery } from './vendors-queries'

/**
 * Remove registration (a wrong entry): asks why, then keeps it in the history with the reason.
 * A confirm, not Undo: a removed registration can't come back (add it again instead).
 */
export function RemoveRegistrationDialog({
  vendor,
  registrationId,
  onClose,
}: RemoveRegistrationProps) {
  const id = useId()
  const queryClient = useQueryClient()
  const field = useRef<HTMLTextAreaElement>(null)
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const r = vendor.registrations.find((x) => x.id === registrationId && !x.removed)
  const body = r ? registrationBodyName(r.body, r.bodyOther) : ''

  function close() {
    setReason('')
    setProblem(null)
    setError(null)
    onClose()
  }

  async function confirm() {
    if (!r) return
    const parsed = removeRegistrationInput.safeParse({ id: r.id, reason })
    if (!parsed.success) {
      setProblem(parsed.error.issues[0]?.message ?? 'Say why')
      field.current?.focus()
      return
    }
    setProblem(null)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const saved = await client.projects.vendors.removeRegistration({ id: r.id, reason })
      queryClient.setQueryData(vendorQuery(vendor.id).queryKey, saved)
      invalidateVendors(queryClient)
      toast.success(`${body} registration removed`)
      close()
    } catch (caught) {
      // Removed meanwhile (another tab or person): nothing left to do here, so say so and close.
      if (errorReason(caught) === 'already_removed') {
        invalidateVendors(queryClient)
        toast.success('This registration was removed already')
        close()
      } else setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <ConfirmDialog
      open={r !== undefined}
      onOpenChange={(open) => !open && close()}
      title={`Remove ${body} ${r?.number ?? ''}?`}
      confirmLabel="Remove registration"
      destructive
      pending={pending}
      initialFocus={field}
      onConfirm={() => void confirm()}
      extra={
        <div className="flex flex-col gap-3">
          <Field data-invalid={!!problem}>
            <FieldLabel htmlFor={`${id}-reason`}>Reason</FieldLabel>
            <Textarea
              ref={field}
              id={`${id}-reason`}
              rows={2}
              value={reason}
              placeholder="Wrong certificate uploaded"
              aria-invalid={!!problem}
              aria-describedby={problem ? `${id}-problem` : undefined}
              onChange={(e) => setReason(e.target.value)}
            />
            <FieldError id={`${id}-problem`}>{problem}</FieldError>
          </Field>
          <SaveErrorAlert error={error} />
        </div>
      }
    >
      Use this for a wrong entry. It leaves the current registrations and stays in the history with
      your reason. To renew, add the new certificate instead.
    </ConfirmDialog>
  )
}
