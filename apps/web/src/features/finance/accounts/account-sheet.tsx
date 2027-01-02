import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BANK_ACCOUNT_COPY,
  type CollectionAccountRow,
  type CollectionAccountSaved,
} from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { LandmarkIcon, LoaderCircleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { SendForApprovalSheet } from '@/features/approvals/send/send-for-approval-sheet'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { client } from '@/lib/orpc'
import { ACCOUNTS_COPY } from '../finance-words'
import {
  AccountWaitingBanner,
  NeedsOwnerNote,
  ShowSummary,
  useShowPreview,
} from './account-approval'
import { ACCOUNT_FORM_ID, AccountFields } from './account-fields'
import {
  ACCOUNT_FIELDS,
  type AccountValues,
  changeOf,
  newAccount,
  parseAccountUpdate,
  parseNewAccount,
  sameAccount,
  shownOf,
  valuesFromAccount,
} from './account-values'
import { accountsKey } from './accounts-queries'
import { accountLabel } from './use-account-actions'

type Props = {
  /** `new`, an account, or undefined (closed). */
  target: 'new' | CollectionAccountRow | undefined
  /** The shell's company: a new account starts there. */
  entityId: string | undefined
  onClose: () => void
}

/** Add account, or one account's sheet (`pattern`; `?account=new|<id>`). */
export function AccountSheet({ target, entityId, onClose }: Props) {
  const guard: Guard = useRef(null)
  // After a save, focus goes to the account's row (review U5), once the list has it.
  const savedId = useRef<string | null>(null)
  // The last target stays on screen while the sheet slides out.
  const [shown, setShown] = useState(target)
  if (target && target !== shown) setShown(target)
  const account = shown && shown !== 'new' ? shown : null
  return (
    <Sheet
      open={Boolean(target)}
      onOpenChange={(next) => !next && (!guard.current || guard.current()) && onClose()}
    >
      <SheetFrame
        title={account ? accountLabel(account) : ACCOUNTS_COPY.add}
        description={account ? account.entityName : ACCOUNTS_COPY.description}
        lead={<LandmarkIcon aria-hidden className="size-5 text-muted-foreground" />}
        onCloseAutoFocus={(event) => {
          const id = savedId.current
          savedId.current = null
          const row = id && document.querySelector<HTMLElement>(`[data-account-row="${id}"]`)
          if (row) {
            event.preventDefault()
            row.focus()
          }
        }}
      >
        {shown && (
          <Editor
            key={account ? `${account.id}:${account.version}` : 'new'}
            account={account}
            entityId={entityId}
            guard={guard}
            onClose={onClose}
            onSaved={(id) => {
              savedId.current = id
            }}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type EditorProps = {
  account: CollectionAccountRow | null
  entityId: string | undefined
  guard: Guard
  onClose: () => void
  onSaved: (id: string) => void
}

function Editor({ account, entityId, guard, onClose, onSaved }: EditorProps) {
  const queryClient = useQueryClient()
  const online = useOnline()
  const companies = useQuery(entitiesQuery()).data?.items ?? []
  // One company: it's that one. Otherwise the shell's, or a choice.
  const startCompany = entityId ?? (companies.length === 1 ? (companies[0]?.id ?? '') : '')
  const [start, setStart] = useState(() =>
    account ? valuesFromAccount(account) : newAccount(startCompany),
  )
  const [values, setValues] = useState<AccountValues>(start)
  const [problems, setProblems] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)
  const [pending, setPending] = useState(false)
  const dirty = !sameAccount(values, start)
  const discard = useDiscard(dirty, guard, onClose, 'account')
  // A company picked later (the list arrived after the sheet opened) fills the empty choice.
  if (!account && values.entityId === '' && startCompany && !dirty) {
    setStart((v) => ({ ...v, entityId: startCompany }))
    setValues((v) => ({ ...v, entityId: startCompany }))
  }

  // B7 (decision 0098): a change buyers would see waits for the Owner, asked with **Why?**.
  const change = dirty || !account ? changeOf(values, account) : null
  const preview = useShowPreview(account, values.entityId, change)
  const waiting = account?.waiting ?? null
  const asks = change !== null && preview.chain !== null
  // One change waits per account: another one buyers would see waits until it's decided.
  const held = waiting !== null && change !== null
  const [asking, setAsking] = useState(false)
  // What was typed in Why? stays if the sheet is closed and opened again (review U5).
  const [reasonDraft, setReasonDraft] = useState('')
  const submit = useRef<HTMLButtonElement>(null)

  async function save(reason?: string) {
    if (pending) return
    setError(null)
    const update = account ? parseAccountUpdate(values, account) : null
    const create = account ? null : parseNewAccount(values)
    const parsed = update ?? create
    if (!parsed) return
    if (!parsed.ok) {
      setProblems(parsed.problems)
      return focusFirst(ACCOUNT_FORM_ID, ACCOUNT_FIELDS, parsed.problems)
    }
    if (held || preview.blocked || preview.loading) return
    if (asks && reason === undefined) return setAsking(true)
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    const why = reason === undefined ? {} : { reason }
    try {
      const saved =
        update?.ok === true
          ? await client.finance.collectionAccounts.update({ ...update.input, ...why })
          : create?.ok === true
            ? await client.finance.collectionAccounts.create({ ...create.input, ...why })
            : null
      if (!saved) return
      discard.saved()
      setAsking(false)
      onSaved(saved.id)
      await queryClient.invalidateQueries({ queryKey: accountsKey() })
      toast.success(savedToast(saved, account !== null))
      onClose()
    } catch (caught) {
      // The number is the company's already: say so on the field, keep everything typed.
      if (errorReason(caught) === 'account_taken') {
        setAsking(false)
        setProblems({ accountNumber: 'This company already has that account.' })
        focusFirst(ACCOUNT_FORM_ID, ['accountNumber'], { accountNumber: true })
      } else if (errorReason(caught) === 'reason_required' && !asking) {
        // A rule appeared since the preview: ask Why? now.
        setAsking(true)
      } else setError(caught)
    } finally {
      setPending(false)
    }
  }

  return (
    <form
      id={ACCOUNT_FORM_ID}
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="flex flex-1 flex-col gap-5"
    >
      {waiting && <AccountWaitingBanner waiting={waiting} />}
      {account?.declinedShow && (
        <p role="note" className="text-pretty text-[13px] text-muted-foreground">
          {BANK_ACCOUNT_COPY.rejectedNew}
        </p>
      )}
      <AccountFields
        values={values}
        problems={problems}
        companies={companies}
        frozen={account?.inUse === true}
        editing={account !== null}
        onChange={(patch) => {
          setValues((v) => ({ ...v, ...patch }))
          const touched = Object.keys(patch)
          if (touched.some((k) => problems[k])) {
            setProblems((p) =>
              Object.fromEntries(Object.entries(p).filter(([k]) => !touched.includes(k))),
            )
          }
        }}
      />
      <SheetFooter>
        <SaveErrorAlert error={asking ? null : error} />
        {held ? (
          <p role="status" className="text-pretty text-[13px] text-muted-foreground">
            {BANK_ACCOUNT_COPY.alreadyWaiting}
          </p>
        ) : waiting && dirty ? (
          <p role="status" className="text-pretty text-[13px] text-muted-foreground">
            {BANK_ACCOUNT_COPY.endsWaiting}
          </p>
        ) : (
          <NeedsOwnerNote
            chain={asks ? preview.chain : null}
            blocked={change ? preview.blocked : null}
          />
        )}
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
            Cancel
          </Button>
          <Button
            ref={submit}
            type="submit"
            disabled={
              pending ||
              !online ||
              (account !== null && !dirty) ||
              held ||
              (change !== null && (preview.loading || preview.blocked !== null))
            }
            aria-busy={pending || undefined}
            title={online ? undefined : "You're offline. Save when you're back online."}
            className="max-md:h-11 max-md:flex-1"
          >
            {pending && !asking && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {asks ? 'Send for approval' : ACCOUNTS_COPY.save}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
      <SendForApprovalSheet
        open={asking}
        onOpenChange={(o) => !o && setAsking(false)}
        lead={<LandmarkIcon aria-hidden className="size-5 text-muted-foreground" />}
        summary={
          change && (
            <ShowSummary
              change={change}
              before={account}
              after={shownOf(values)}
              companyName={
                account?.entityName ?? companies.find((c) => c.id === values.entityId)?.name ?? ''
              }
            />
          )
        }
        chain={preview.chain}
        pending={pending}
        error={asking ? error : null}
        initialReason={reasonDraft}
        onReasonChange={setReasonDraft}
        // Closed without sending (Escape, Cancel): back to Send for approval (review T4).
        onCloseAutoFocus={(event) => {
          if (!submit.current) return
          event.preventDefault()
          submit.current.focus()
        }}
        onSend={(reason) => void save(reason)}
      />
    </form>
  )
}

/** "Wema Bank ··6789 saved", or where it went for approval (B7). */
function savedToast(saved: CollectionAccountSaved, editing: boolean): string {
  const label = accountLabel(saved)
  if (saved.notice) {
    const sent = saved.notice.charAt(0).toLowerCase() + saved.notice.slice(1)
    return editing ? `Change ${sent}` : `${label} added · ${sent}`
  }
  return editing ? `${label} saved` : `${label} added to ${saved.entityName}`
}
