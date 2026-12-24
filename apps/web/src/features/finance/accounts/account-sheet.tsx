import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { CollectionAccountRow } from '@vento/shared'
import { OFFLINE_SAVE_ERROR } from '@vento/ui/lib/api-errors'
import { connection, useOnline } from '@vento/ui/lib/connection'
import { errorReason } from '@vento/ui/lib/error-data'
import { Button } from '@vento/ui/ui/button'
import { Sheet } from '@vento/ui/ui/sheet'
import { LandmarkIcon, LoaderCircleIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { SaveErrorAlert } from '@/components/access-changed-alert'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { type Guard, SheetFooter } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusFirst } from '@/features/sales/form-parts'
import { SheetFrame } from '@/features/team/sheet-frame'
import { client } from '@/lib/orpc'
import { ACCOUNTS_COPY } from '../finance-words'
import { ACCOUNT_FORM_ID, AccountFields } from './account-fields'
import {
  ACCOUNT_FIELDS,
  type AccountValues,
  newAccount,
  parseAccountUpdate,
  parseNewAccount,
  sameAccount,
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
      >
        {shown && (
          <Editor
            key={account ? `${account.id}:${account.version}` : 'new'}
            account={account}
            entityId={entityId}
            guard={guard}
            onClose={onClose}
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
}

function Editor({ account, entityId, guard, onClose }: EditorProps) {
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

  async function save() {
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
    if (!connection.isOnline()) return setError(new Error(OFFLINE_SAVE_ERROR))
    setPending(true)
    try {
      const saved =
        update?.ok === true
          ? await client.finance.collectionAccounts.update(update.input)
          : create?.ok === true
            ? await client.finance.collectionAccounts.create(create.input)
            : null
      if (!saved) return
      discard.saved()
      await queryClient.invalidateQueries({ queryKey: accountsKey() })
      toast.success(
        account
          ? `${accountLabel(saved)} saved`
          : `${accountLabel(saved)} added to ${saved.entityName}`,
      )
      onClose()
    } catch (caught) {
      // The number is the company's already: say so on the field, keep everything typed.
      if (errorReason(caught) === 'account_taken') {
        setProblems({ accountNumber: 'This company already has that account.' })
        focusFirst(ACCOUNT_FORM_ID, ['accountNumber'], { accountNumber: true })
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
        <SaveErrorAlert error={error} />
        <div className="flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={discard.cancel} className="max-md:h-11">
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={pending || !online || (account !== null && !dirty)}
            aria-busy={pending || undefined}
            title={online ? undefined : "You're offline. Save when you're back online."}
            className="max-md:h-11 max-md:flex-1"
          >
            {pending && <LoaderCircleIcon aria-hidden className="animate-spin" />}
            {ACCOUNTS_COPY.save}
          </Button>
        </div>
      </SheetFooter>
      {discard.dialog}
    </form>
  )
}
