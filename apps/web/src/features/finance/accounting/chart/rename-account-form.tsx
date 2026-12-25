import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'
import { type AccountRow, renameAccountInput } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { Input } from '@vento/ui/ui/input'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { toast } from 'sonner'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { client } from '@/lib/orpc'
import { chartKey } from './chart-queries'
import { CHART_COPY, toastRenamed } from './chart-words'
import { SheetActions } from './sheet-actions'
import { guarded, UNDO_MS } from './use-chart-actions'

const nameOnly = renameAccountInput.pick({ name: true })
const FIELD = 'rename-account-name'

type Props = { account: AccountRow; guard: Guard; onClose: () => void }

/**
 * Rename: the name only (codes are permanent once used, decision 0059). A change by someone else
 * meanwhile is the server's `stale`, said above the button with everything typed kept.
 */
export function RenameAccountForm({ account, guard, onClose }: Props) {
  const queryClient = useQueryClient()
  // The version and name it was opened at: a refetch meanwhile mustn't hide someone else's change.
  const [opened] = useState(() => ({ name: account.name, version: account.version }))
  const form = useForm<{ name: string }>({
    resolver: zodResolver(nameOnly),
    defaultValues: { name: account.name },
    mode: 'onTouched',
  })
  const { errors, isSubmitting, isDirty } = form.formState
  const [serverError, setServerError] = useState<unknown>(null)
  const discard = useDiscard(isDirty, guard, onClose, 'sheet')

  const submit = form.handleSubmit(async ({ name }) => {
    setServerError(null)
    if (!connection.isOnline()) return setServerError(new Error(OFFLINE_SAVE_ERROR))
    try {
      const saved = await client.accounting.chart.rename({
        id: account.id,
        name,
        version: opened.version,
      })
      discard.saved()
      const refresh = () => void queryClient.invalidateQueries({ queryKey: chartKey() })
      // Undo renames it back, from the version just saved (so a later change isn't overwritten).
      const undo = () =>
        void guarded(async () => {
          const back = await client.accounting.chart.rename({
            id: account.id,
            name: opened.name,
            version: saved.version,
          })
          toast.success(toastRenamed(back))
          refresh()
        })
      toast.success(toastRenamed(saved), {
        duration: UNDO_MS,
        action: { label: 'Undo', onClick: undo },
      })
      onClose()
      refresh()
    } catch (error) {
      setServerError(error)
    }
  })

  return (
    <form noValidate onSubmit={(e) => void submit(e)} className="flex flex-1 flex-col gap-5">
      <LabeledField id={FIELD} label="Name" error={errors.name?.message}>
        <Input
          id={FIELD}
          {...form.register('name')}
          autoComplete="off"
          autoCapitalize="sentences"
          enterKeyHint="done"
          {...describedBy(FIELD, errors.name?.message)}
        />
      </LabeledField>
      <SheetActions
        pending={isSubmitting}
        error={serverError}
        label={CHART_COPY.saveName}
        disabled={!isDirty}
        onCancel={discard.cancel}
      />
      {discard.dialog}
    </form>
  )
}
