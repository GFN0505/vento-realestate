import { useQueryClient } from '@tanstack/react-query'
import { addContractInput, type ContractVersion, type SubscriptionDetail } from '@vento/shared'
import { apiErrorMessage, isHandledElsewhere, OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { todayInLagos } from '@vento/ui/lib/format'
import { useState } from 'react'
import { invalidateSales } from '@/features/sales/units/units-queries'
import { client } from '@/lib/orpc'
import { useFileUpload } from '@/lib/upload/use-file-upload'
import { signedOnProblem } from './contract-words'

export type UploadProblems = { file?: string; signedOn?: string; note?: string; form?: string }

export const NO_FILE = 'Add the signed contract as one PDF.'

const ON_DATE = new Set(['signed_on_future', 'signed_on_before_sale'])
const ON_FILE = new Set(['file_unavailable', 'file_type', 'file_too_large'])

/**
 * Upload signed contract: the PDF goes up as soon as it's picked (`sales_contract`: PDF only, up
 * to 25 MB, checked before a byte is sent), then one call files it as the next version. A
 * refusal keeps the file, the date and the note, and says what to change where it applies.
 */
export function useUploadContract(s: Pick<SubscriptionDetail, 'id' | 'subscribedOn'>) {
  const queryClient = useQueryClient()
  const uploads = useFileUpload({ purpose: 'sales_contract' })
  const [signedOn, setSignedOn] = useState('')
  const [note, setNote] = useState('')
  const [problems, setProblems] = useState<UploadProblems>({})
  const [pending, setPending] = useState(false)
  const today = todayInLagos()
  // Only the newest pick counts: an earlier file that finished never stands in for one that failed.
  const last = uploads.items.at(-1)
  const fileId = last?.status === 'done' ? last.fileId : null
  // A file problem belongs to the file it was about: picking another one clears it.
  const fileKey = uploads.items.at(-1)?.key ?? null
  const [problemFile, setProblemFile] = useState<string | null>(null)
  const shown = problemFile === fileKey ? problems : { ...problems, file: undefined }

  function check(): UploadProblems {
    const found: UploadProblems = {}
    if (!fileId && uploads.pendingCount === 0) found.file = NO_FILE
    const date = signedOnProblem(signedOn, s.subscribedOn, today)
    if (date) found.signedOn = date
    const parsed = addContractInput.shape.note.safeParse(note.trim() || undefined)
    if (!parsed.success) found.note = parsed.error.issues[0]?.message
    return found
  }

  async function submit(): Promise<ContractVersion | null> {
    if (pending) return null
    const found = check()
    setProblems(found)
    setProblemFile(fileKey)
    if (Object.keys(found).length > 0 || !fileId) return null
    if (!connection.isOnline()) {
      setProblems({ form: OFFLINE_SAVE_ERROR })
      return null
    }
    setPending(true)
    try {
      const added = await client.sales.contracts.add({
        subscriptionId: s.id,
        fileId,
        ...(signedOn && { signedOn }),
        ...(note.trim() && { note: note.trim() }),
      })
      invalidateSales(queryClient)
      return added
    } catch (error) {
      const why = errorReason(error) ?? ''
      const message = apiErrorMessage(error)
      if (ON_DATE.has(why)) setProblems({ signedOn: message })
      else if (ON_FILE.has(why)) {
        setProblems({ file: message })
        setProblemFile(fileKey)
      } else if (!isHandledElsewhere(error)) setProblems({ form: message })
      return null
    } finally {
      setPending(false)
    }
  }

  return {
    uploads,
    signedOn,
    note,
    today,
    problems: shown,
    pending,
    /** Something here would be lost by closing. */
    dirty: uploads.items.length > 0 || signedOn !== '' || note.trim() !== '',
    setSignedOn: (v: string) => {
      setSignedOn(v)
      if (problems.signedOn) setProblems(({ signedOn: _, ...rest }) => rest)
    },
    setNote,
    /** A refused pick says why itself, so the field's own file problem steps aside. */
    clearFileProblem: () => setProblems(({ file: _, ...rest }) => rest),
    /** A field's problem found before submit (the date, on blur). */
    flag: (field: keyof UploadProblems, message: string) =>
      setProblems((prev) => ({ ...prev, [field]: message })),
    submit,
  }
}

export type UploadContract = ReturnType<typeof useUploadContract>
