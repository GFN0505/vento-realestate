import { useQueryClient } from '@tanstack/react-query'
import { JOURNAL_ALREADY_SENT_MESSAGE, type JournalDraft } from '@vento/shared'
import { useMe } from '@vento/ui/account/use-me'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { useState } from 'react'
import { toast } from 'sonner'
import { orpc } from '@/lib/orpc'
import type { LineAccount } from '../../lines/line-accounts'
import { draftProblems, focusProblem, serverProblem } from './journal-problems'
import {
  discardDraft,
  readDraft,
  refreshJournals,
  saveDraft,
  sendDraft,
  storeDraft,
} from './journal-queries'
import { type ClearsTarget, fromDraft, holds, parseJournal } from './journal-values'
import { JOURNAL_COPY } from './journal-words'
import type { JournalForm } from './use-journal-form'

type Parsed = Extract<ReturnType<typeof parseJournal>, { ok: true }> & {
  snapshot: JournalForm['values']
}

export type Pending = 'save' | 'send' | 'discard' | 'reload' | null

/**
 * Saving, sending and discarding the journal (plan §4, §7). A new journal's client key is made
 * once per sheet, so a retry after a dropped connection never makes a second draft; a change
 * carries the version the person saw, and someone else's save in between is *stale* with
 * **Reload**. A retry refused as stale (or sent) only because its first answer was lost is
 * recognised and taken as done. Refusals land under their field; what was typed always stays.
 */
export function useJournalSave(
  form: JournalForm,
  initial: JournalDraft | null,
  accountOf: (id: string) => LineAccount | undefined,
  onCreated: (draft: JournalDraft) => void,
  /** A new clearing journal's target (Finance slice 14): sent with the first save only. */
  clears?: ClearsTarget,
) {
  const queryClient = useQueryClient()
  const me = useMe()
  const [clientKey] = useState(() => crypto.randomUUID())
  const [current, setCurrent] = useState(initial)
  const [pending, setPending] = useState<Pending>(null)
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState(false)

  function parse(): Parsed | null {
    const snapshot = form.values
    const parsed = parseJournal(snapshot, accountOf)
    if (parsed.ok) return { ...parsed, snapshot }
    form.showProblems(parsed.problems)
    focusProblem(
      parsed.problems,
      snapshot.lines.map((l) => l.key),
    )
    return null
  }

  function refused(caught: unknown, keys: readonly string[]) {
    if (errorReason(caught) === 'stale') return setStale(true)
    const placed = serverProblem(caught, keys)
    if (!placed) return setError(caught)
    form.showProblems(placed)
    focusProblem(placed, keys)
  }

  async function persist(p: Parsed): Promise<JournalDraft> {
    let retried = false
    const at = current
      ? { id: current.id, version: current.version }
      : clears
        ? { clears: clears.input }
        : {}
    try {
      const d = await saveDraft({ ...p.input, clientKey, ...at }, () => {
        retried = true
      })
      // A create answered with an earlier save of this sheet: bring it up to what's typed.
      if (current || holds(d, p.input)) return d
      return await saveDraft({ ...p.input, clientKey, id: d.id, version: d.version })
    } catch (caught) {
      if (retried && current && errorReason(caught) === 'stale') {
        const fresh = await readDraft(current.id).catch(() => null)
        if (fresh && holds(fresh, p.input)) return fresh
      }
      throw caught
    }
  }

  function landed(d: JournalDraft, p: Parsed) {
    const created = !current
    setCurrent(d)
    storeDraft(queryClient, d)
    form.markSaved(p.snapshot)
    form.dismissRemoved()
    // The fixed line now names its account ("2290 Suspense") and, for a foreign line, its naira.
    const fixed = d.lines.find((l) => l.fixed)
    const shown = p.snapshot.lines.find((l) => l.fixed)
    if (fixed && shown) {
      form.setLine(shown.key, {
        fixed: {
          account: `${fixed.code} ${fixed.accountName}`,
          ngn: fixed.ngn,
          currency: fixed.currency,
        },
      })
    }
    // What would stop it posting, on its lines; the reason is Send's to ask for.
    form.showProblems({ ...draftProblems(d.problems, p.keys), form: {} })
    if (created) onCreated(d)
  }

  const offline = () => {
    if (connection.isOnline()) return false
    setError(new Error(OFFLINE_SAVE_ERROR))
    return true
  }

  /** Save draft, and the first step of Send for approval: the request needs a saved draft. */
  async function save(quiet = false): Promise<JournalDraft | null> {
    if (pending) return null
    const p = parse()
    if (!p || offline()) return null
    setPending('save')
    setError(null)
    try {
      const d = await persist(p)
      landed(d, p)
      if (!quiet) toast.success(JOURNAL_COPY.saved)
      return d
    } catch (caught) {
      refused(caught, p.keys)
      return null
    } finally {
      setPending(null)
    }
  }

  /**
   * Sends with the approver's note; `field` when the refusal sits under a field on the sheet;
   * `other` when someone else sent it meanwhile (the sheet then shows it waiting, read-only).
   */
  async function send(note: string): Promise<'sent' | 'field' | 'other' | 'error'> {
    const p = parse()
    if (!p || !current || offline()) return 'error'
    setPending('send')
    setError(null)
    let retried = false
    try {
      const at = { clientKey, id: current.id, version: current.version, note }
      const out = await sendDraft({ ...p.input, ...at }, () => {
        retried = true
      })
      done(out.draft, out.notice)
      return 'sent'
    } catch (caught) {
      const fresh =
        retried && errorReason(caught) === 'draft_sent'
          ? await readDraft(current.id).catch(() => null)
          : null
      if (fresh?.status === 'sent') {
        // The lost answer's own send holds what was sent; anything else is someone else's.
        if (holds(fresh, p.input) || fresh.sentBy === me.user.name) {
          done(fresh, JOURNAL_ALREADY_SENT_MESSAGE)
          return 'sent'
        }
        setCurrent(fresh)
        form.markSaved(form.values)
        storeDraft(queryClient, fresh)
        return 'other'
      }
      if (errorReason(caught) === 'stale' || serverProblem(caught, p.keys)) {
        refused(caught, p.keys)
        return 'field'
      }
      setError(caught)
      return 'error'
    } finally {
      setPending(null)
    }
  }

  function done(d: JournalDraft, notice: string) {
    setCurrent(d)
    storeDraft(queryClient, d)
    form.markSaved(form.values)
    refreshJournals(queryClient)
    void queryClient.invalidateQueries({ queryKey: orpc.approvals.key() })
    toast.success(notice)
  }

  async function discard(): Promise<boolean> {
    if (!current || pending || offline()) return false
    setPending('discard')
    setError(null)
    try {
      const d = await discardDraft(current.id, current.version)
      setCurrent(d)
      storeDraft(queryClient, d)
      form.markSaved(form.values)
      toast.success(JOURNAL_COPY.discarded)
      return true
    } catch (caught) {
      refused(caught, [])
      return false
    } finally {
      setPending(null)
    }
  }

  /** **Reload** on stale: the server's copy replaces what's on screen. */
  async function reload() {
    if (!current) return
    setPending('reload')
    try {
      const fresh = await readDraft(current.id)
      setCurrent(fresh)
      storeDraft(queryClient, fresh)
      const values = fromDraft(fresh)
      form.reset(
        values,
        draftProblems(
          fresh.problems,
          values.lines.map((l) => l.key),
        ),
      )
      setStale(false)
      setError(null)
    } catch (caught) {
      setError(caught)
    } finally {
      setPending(null)
    }
  }

  return {
    current,
    pending,
    error,
    stale,
    save,
    send,
    discard,
    reload,
    clearError: () => setError(null),
  }
}

export type JournalSave = ReturnType<typeof useJournalSave>
