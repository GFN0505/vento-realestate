import { useQueryClient } from '@tanstack/react-query'
import type { RegisterImportJob } from '@vento/shared'
import { ConfirmDialog } from '@vento/ui/components/confirm-dialog'
import { apiErrorMessage } from '@vento/ui/lib/api-errors'
import { type RefObject, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { refreshAfterRegister } from './register-queries'
import { REGISTER_COPY, undoBody } from './register-words'

/**
 * **Undo import**, from the summary or the history (plan §6). It asks first: it removes units,
 * sales, buyers and paid to date for good. A refusal ("SUB-0214 has receipt RCT-0040 since the
 * import…") stays on the page, not in a toast, so the record it names can be looked up.
 */
export function useRegisterUndo({
  returnFocus,
}: {
  returnFocus?: RefObject<HTMLElement | null>
} = {}) {
  const queryClient = useQueryClient()
  // Kept while the dialog closes, so its words don't flicker.
  const [asked, setAsked] = useState<RegisterImportJob | null>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  function start(job: RegisterImportJob) {
    setRefusal(null)
    setAsked(job)
    setOpen(true)
  }

  async function run() {
    if (!asked) return
    setPending(true)
    try {
      await client.sales.registerImport.undo({ jobId: asked.id })
      toast.success(REGISTER_COPY.undone)
    } catch (error) {
      setRefusal(apiErrorMessage(error))
    } finally {
      setPending(false)
      setOpen(false)
      refreshAfterRegister(queryClient)
    }
  }

  const dialogs = (
    <ConfirmDialog
      open={open}
      onOpenChange={(o) => !o && !pending && setOpen(false)}
      title={REGISTER_COPY.undoTitle}
      cancelLabel={REGISTER_COPY.keepImport}
      confirmLabel={REGISTER_COPY.undoImport}
      returnFocus={returnFocus}
      destructive
      pending={pending}
      onConfirm={() => void run()}
    >
      {asked?.summary ? undoBody(asked.summary) : ''}
    </ConfirmDialog>
  )

  return { start, refusal, clearRefusal: () => setRefusal(null), dialogs }
}
