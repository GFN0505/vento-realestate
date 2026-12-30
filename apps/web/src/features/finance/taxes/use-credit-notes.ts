import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import type { EmailCreditNotesInput, EmailCreditNotesOutput, TaxesMonth } from '@vento/shared'
import { OFFLINE_SAVE_ERROR, toastApiError } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { client } from '@/lib/orpc'
import { followLink } from '@/lib/pdf-share'
import { invalidateTaxes, restartPolling } from './taxes-queries'

/*
 * A remittance's credit notes (Finance slice 10 plan §5, decision 0064): Email credit notes queues
 * them and the server sends one email per vendor after the answer; the page reads again every 3
 * seconds while any is queued, and says when they've gone. Download is a 5-minute link.
 */

/**
 * Remittances this tab queued notes for, with how many it queued and how many were emailed when
 * the page first saw them sending: only those say "2 credit notes emailed" when done.
 */
const watching = new Map<string, { queued: number; base: number | null; at: number }>()
/** A watch nobody finished (the tab slept, the queue stuck) is dropped after 10 minutes. */
const WATCH_FOR_MS = 10 * 60_000

function sendEmails(input: EmailCreditNotesInput) {
  if (!connection.isOnline()) return Promise.reject(new Error(OFFLINE_SAVE_ERROR))
  return client.finance.taxes.emailCreditNotes(input)
}

function emailed(queryClient: QueryClient, out: EmailCreditNotesOutput, remittanceId: string) {
  if (out.queued > 0) {
    watching.set(remittanceId, { queued: out.queued, base: null, at: Date.now() })
    restartPolling()
  }
  // "Emailing 2 credit notes · 1 vendor has no email address". Nothing queued
  // (every vendor without an address, or all sent already) is a warning, not a success.
  if (out.queued > 0) toast.success(out.notice)
  else toast.warning(out.notice)
  invalidateTaxes(queryClient)
}

/** Emails a remittance's notes, or with `ids` just those (Email on one note, sent ones too). */
export function useEmailCreditNotes() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: sendEmails,
    onSuccess: (out, input) => emailed(queryClient, out, input.remittanceId),
    // A note sent 3 times today, a reversed remittance: the server's words.
    onError: (error) => toastApiError(error),
  })
}

/** The remittance toast's **Email credit notes**: the sheet has closed, so no hook holds it. */
export function emailCreditNotesNow(queryClient: QueryClient, remittanceId: string) {
  sendEmails({ remittanceId }).then(
    (out) => emailed(queryClient, out, remittanceId),
    (error: unknown) => toastApiError(error),
  )
}

const notes = (n: number) => `${n} ${n === 1 ? 'credit note' : 'credit notes'}`

/**
 * When a remittance this tab emailed has nothing queued any more: "2 credit notes emailed", or
 * what failed. Reads the month as the page polls it; a read from before the email doesn't count.
 */
export function useEmailDone(month: TaxesMonth | undefined, readAt: number) {
  useEffect(() => {
    if (!month || watching.size === 0) return
    for (const [id, w] of watching) {
      if (Date.now() - w.at > WATCH_FOR_MS) watching.delete(id)
    }
    for (const r of month.companies.flatMap((c) => c.periods.flatMap((p) => p.remittances))) {
      const w = watching.get(r.id)
      if (!w || readAt < w.at) continue
      const c = r.creditNotes
      if (c.queued > 0) {
        w.base ??= c.emailed
        continue
      }
      watching.delete(r.id)
      // Sent before the page saw it sending: what was queued less what didn't go.
      const sent = w.base === null ? w.queued - c.failed : c.emailed - w.base
      if (sent > 0) toast.success(`${notes(sent)} emailed`)
      if (c.failed > 0) toast.error(`${notes(c.failed)} couldn’t be emailed. Try Email again.`)
    }
  }, [month, readAt])
}

/** Download a note's PDF: one at a time, each with its own pending state. */
export function useDownloadNote() {
  const [busy, setBusy] = useState<string | null>(null)
  async function download(id: string) {
    if (busy) return
    if (!connection.isOnline()) {
      toast.error(OFFLINE_SAVE_ERROR)
      return
    }
    setBusy(id)
    try {
      const link = await client.finance.taxes.creditNoteDownload({ id })
      followLink(link.url)
    } catch (error) {
      toastApiError(error)
    } finally {
      setBusy(null)
    }
  }
  return { busy, download }
}

/** For tests: forget what this tab is watching. */
export const resetEmailWatch = () => watching.clear()
