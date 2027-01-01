import { useQuery } from '@tanstack/react-query'
import type { JournalDraft } from '@vento/shared'
import { useMediaQuery } from '@vento/ui/lib/use-media-query'
import { useEffect, useState } from 'react'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { lineAccountsQuery } from '../../lines/line-accounts'
import { JournalActions } from './journal-actions'
import { controlAccount, sendBlock, totalsOf } from './journal-balance'
import { JournalFields, ReasonField } from './journal-fields'
import { JournalLines } from './journal-lines'
import { AccountsError, CameBack, ClearsNotice, StaleNotice } from './journal-notices'
import { draftProblems, focusProblem, hasProblems } from './journal-problems'
import { JournalTotals } from './journal-totals'
import { type ClearsTarget, fromDraft, type JournalValues, parseJournal } from './journal-values'
import { JOURNAL_COPY } from './journal-words'

import type { LineContext } from './line-props'
import { SendJournal } from './send-journal'
import { useAccountsOf } from './use-accounts-of'
import { useJournalForm } from './use-journal-form'
import { useJournalSave } from './use-journal-save'

const WIDE = '(min-width: 1024px)'

type Props = {
  /** The saved draft, or null for a new journal. */
  draft: JournalDraft | null
  /** A new journal's values: the page's company (or none yet) and today. */
  fresh: JournalValues
  today: string
  startOn: string | null
  /** A new journal under All companies asks for its company. */
  pickCompany: boolean
  /** Accounting approve: control accounts are offered, with a reason. */
  canApprove: boolean
  guard: Guard
  onClose: () => void
  /** A new journal's first save: the address names the draft from now on. */
  onCreated: (draft: JournalDraft) => void
  /** A new clearing journal's target (Finance slice 14, decision 0095). */
  clears?: ClearsTarget
}

/**
 * The Manual journal form (plan §7): the journal's fields, its lines, the reason on a control
 * line, and the foot's balance with **Send for approval**, **Save draft** and ⋯ **Discard draft**.
 * Send saves first, then opens the shared approval sheet. Closing with unsaved changes asks.
 */
export function JournalEditor({
  draft,
  fresh,
  today,
  startOn,
  pickCompany,
  canApprove,
  guard,
  onClose,
  onCreated,
  clears,
}: Props) {
  // Once: a draft's lines get their keys here, and its problems are placed by them.
  const [start] = useState(() => {
    const values = draft ? fromDraft(draft) : fresh
    const keys = values.lines.map((l) => l.key)
    return { values, problems: draft ? draftProblems(draft.problems, keys) : undefined }
  })
  const [entityId, setEntityId] = useState(start.values.entityId)
  const accountsRead = useQuery({
    ...lineAccountsQuery(entityId, canApprove),
    enabled: Boolean(entityId),
  })
  // A failed read stops the pickers' spinners; the alert above the lines offers Try again.
  const accounts = accountsRead.isError && !accountsRead.data ? [] : accountsRead.data
  const { accountOf, labelOf } = useAccountsOf(accounts, draft)
  const form = useJournalForm(start.values, accountOf, start.problems)
  if (form.values.entityId !== entityId) setEntityId(form.values.entityId)
  const discard = useDiscard(form.dirty, guard, onClose, 'journal')
  // Sent or discarded from elsewhere while open: the sheet no longer asks about this form.
  useEffect(
    () => () => {
      guard.current = null
    },
    [guard],
  )
  const save = useJournalSave(
    form,
    draft,
    accountOf,
    (d) => {
      discard.saved()
      onCreated(d)
    },
    clears,
  )
  const [sending, setSending] = useState(false)
  const wide = useMediaQuery(WIDE)
  const totals = totalsOf(form.values.lines, accountOf)
  const block = sendBlock(form.values, totals, accountOf)
  const control = controlAccount(form.values, accountOf)
  const ctx: LineContext = {
    entityId: form.values.entityId,
    entryOn: form.values.entryOn,
    accounts,
    accountOf,
    labelOf,
    accountHint: canApprove ? JOURNAL_COPY.accountHintControl : JOURNAL_COPY.accountHint,
    noCompany: !form.values.entityId,
    accountsFailed: accountsRead.isError && !accountsRead.data,
  }

  async function startSend() {
    const saved = form.dirty || !save.current ? await save.save(true) : save.current
    if (saved) setSending(true)
  }
  async function send(note: string) {
    const outcome = await save.send(note)
    if (outcome === 'error') return
    // 'other': someone else sent it meanwhile; the sheet now shows it waiting, read-only.
    setSending(false)
    if (outcome === 'sent') {
      discard.saved()
      onClose()
    }
  }
  /** Send pressed while off: every problem under its field, and focus on the first. */
  function blocked() {
    const keys = form.values.lines.map((l) => l.key)
    const parsed = parseJournal(form.values, accountOf)
    const problems = parsed.ok ? { form: {}, lines: {} } : parsed.problems
    if (block?.kind === 'reason') problems.form = { ...problems.form, reason: block.message }
    if (!hasProblems(problems)) return
    form.showProblems(problems)
    focusProblem(problems, keys)
  }

  return (
    <>
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void save.save()
        }}
        className="flex flex-1 flex-col gap-5"
      >
        {draft?.cameBack && draft.status === 'draft' && <CameBack cameBack={draft.cameBack} />}
        <ClearsNotice draft={save.current} clears={clears} />
        <div className="@container flex flex-col gap-5">
          <JournalFields form={form} pickCompany={pickCompany} today={today} startOn={startOn} />
          {accountsRead.isError && (
            <AccountsError
              retrying={accountsRead.isFetching}
              onRetry={() => void accountsRead.refetch()}
            />
          )}
          <JournalLines form={form} ctx={ctx} wide={wide} />
          {control && <ReasonField form={form} accountName={control.name} />}
        </div>
        <SheetFooter>
          <JournalTotals totals={totals} block={block} />
          {/* Beside the buttons, where the refusal happened (a save, a send or a discard). */}
          {save.stale && (
            <StaleNotice
              reloading={save.pending === 'reload'}
              onReload={() => void save.reload()}
            />
          )}
          <SaveErrorAlert error={save.error} />
          <JournalActions
            pending={save.pending}
            block={block}
            canDiscard={save.current !== null}
            onSave={() => void save.save()}
            onSend={() => void startSend()}
            onBlocked={blocked}
            onDiscard={async () => {
              const ok = await save.discard()
              if (ok) {
                discard.saved()
                onClose()
              }
              return ok
            }}
          />
        </SheetFooter>
        {discard.dialog}
      </form>
      {/* Outside the form: the approval sheet's own form would submit this one through React. */}
      <SendJournal
        draft={save.current}
        open={sending}
        onOpenChange={(open) => {
          setSending(open)
          if (!open) save.clearError()
        }}
        pending={save.pending === 'send'}
        error={sending ? save.error : null}
        onSend={(note) => void send(note)}
      />
    </>
  )
}
