import { useMutation } from '@tanstack/react-query'
import {
  apiErrorMessage,
  errorReason,
  OFFLINE_SAVE_ERROR,
  toastApiError,
} from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { toast } from 'sonner'

/*
 * **Export CSV** on the account ledger and the trial balance (plan §7, Q2): Accounting export,
 * with two-step on. The server refuses a member without two-step, and the error toast says so in
 * its words; nothing here prompts for a code. Over 50,000 lines the server refuses with the count,
 * and the toast adds how to get under it.
 */

/** Hands a file to the browser's downloads. */
function download(file: Blob, name: string) {
  const url = URL.createObjectURL(file)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  // Some browsers start the download after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

type Options<T> = {
  read: (input: T) => Promise<Blob>
  /** The file name when the server gives none. */
  name: (input: T) => string
  /** "Account ledger exported". */
  done: string
  /** Under the refusal over 50,000 lines. */
  limit?: string
}

export function useBooksExport<T>({ read, name, done, limit }: Options<T>) {
  return useMutation({
    mutationFn: (input: T) => {
      if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
      return read(input)
    },
    onSuccess: (file, input) => {
      download(file, file instanceof File && file.name ? file.name : name(input))
      toast.success(done)
    },
    onError: (error) => {
      if (limit && errorReason(error) === 'too_many_lines') {
        toast.error(apiErrorMessage(error), { description: limit })
        return
      }
      toastApiError(error)
    },
  })
}
