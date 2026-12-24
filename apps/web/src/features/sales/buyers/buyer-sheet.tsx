import { useQueryClient } from '@tanstack/react-query'
import type { ContactMatch } from '@vento/shared'
import { useOnline } from '@vento/ui/lib/connection'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Sheet } from '@vento/ui/ui/sheet'
import { LockIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { contactQuery } from '@/features/contacts/contacts-queries'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusField } from '@/features/vendors/focus-problem'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { VendorSheetFooter } from '@/features/vendors/vendor-sheet-footer'
import { client } from '@/lib/orpc'
import { AddRoleFields } from './add-role-fields'
import { BuyerFieldsView } from './buyer-fields'
import type { BuyerSheetProps } from './buyer-sheet-lazy'
import {
  type BuyerField,
  type BuyerFields,
  type BuyerProblems,
  blankBuyer,
  buyerFields,
  FIELD_ORDER,
  rebaseBuyer,
} from './buyer-values'
import { DuplicatePanel } from './duplicate-panel'
import { useBuyerSave } from './use-buyer-save'
import { probeOf, useDuplicateCheck } from './use-duplicate-check'

const TITLES = { add: 'Add buyer', edit: 'Edit buyer', 'add-role': 'Add as buyer' } as const

/**
 * Add buyer, Edit buyer and Add as buyer (pattern: side sheet, full screen on phones; board
 * AddLead's duplicate panel). The phone, email and RC number are checked once complete; a match
 * offers **Use {name}**, **Open {name}** or **Create anyway**.
 */
export function BuyerSheet({ open, mode, contact, onClose }: BuyerSheetProps) {
  const height = useVisualViewportHeight(open)
  const guard: Guard = useRef(null)
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next || (guard.current && !guard.current())) return
        onClose()
      }}
    >
      <SheetFrame
        height={height}
        onOpenAutoFocus={focusOnOpen("input[id$='-name'], select[id$='-country']")}
        title={TITLES[mode]}
        description={
          mode === 'add'
            ? 'A person or company buying a unit'
            : mode === 'edit'
              ? contact?.name
              : `${contact?.name}'s details stay as they are. Add where they live.`
        }
      >
        {open && (
          <BuyerForm
            key={`${mode}:${contact?.id ?? 'new'}`}
            mode={mode}
            contact={contact}
            guard={guard}
            onClose={onClose}
          />
        )}
      </SheetFrame>
    </Sheet>
  )
}

type FormProps = Omit<BuyerSheetProps, 'open'> & { guard: Guard }

function BuyerForm({ mode, contact, guard, onClose }: FormProps) {
  const id = useId()
  const queryClient = useQueryClient()
  const online = useOnline()
  const [base, setBase] = useState(contact)
  const [initial, setInitial] = useState(() => (contact ? buyerFields(contact) : blankBuyer()))
  const [fields, setFields] = useState<BuyerFields>(initial)
  const [problems, setProblems] = useState<BuyerProblems>({})
  const [left, setLeft] = useState<ReadonlySet<BuyerField>>(new Set())
  const [overriding, setOverriding] = useState(false)
  const [reason, setReason] = useState('')
  const [found, setFound] = useState<ContactMatch[]>([])
  const [checking, setChecking] = useState(false)
  const [refreshed, setRefreshed] = useState<string[] | null>(null)
  /** Save was pressed with a match on screen and no choice made. */
  const [unresolved, setUnresolved] = useState(false)
  const dirty = JSON.stringify(fields) !== JSON.stringify(initial)
  const discard = useDiscard(dirty, guard, onClose)
  const locked = mode === 'edit' ? (base?.buyer?.sharedFieldsLocked ?? null) : null

  function show(next: BuyerProblems) {
    setProblems(next)
    const first = FIELD_ORDER.find((k) => next[k])
    if (first) focusField(id, first === 'phone' ? 'phone' : first)
  }
  const save = useBuyerSave({
    mode,
    base,
    show,
    onMatches: (matches) => {
      setFound(matches)
      requestAnimationFrame(() =>
        document.getElementById(`${id}-dup`)?.scrollIntoView({ block: 'center' }),
      )
    },
    saved: discard.saved,
    onClose,
  })
  const probe =
    mode === 'add-role' ? null : probeOf(fields, left, mode === 'edit' ? initial : null, base?.id)
  const live = useDuplicateCheck(probe)
  const matches = live.matches.length > 0 ? live.matches : found
  // A fixed typo clears the matches: Create anyway and its reason go with them, so the next save
  // is an ordinary one (an override naming nothing would be refused).
  const cleared = matches.length === 0 && !live.checking
  useEffect(() => {
    if (!cleared) return
    setOverriding(false)
    setReason('')
    setUnresolved(false)
  }, [cleared])

  function set(patch: Partial<BuyerFields>) {
    setFields((f) => {
      const next = { ...f, ...patch }
      // The phone's code follows the country of residence until a number is typed.
      if (patch.country && !f.phoneNational.trim()) next.phoneCountry = patch.country
      return next
    })
    setFound([])
    setProblems((p) => {
      const keys = Object.keys(patch) as BuyerField[]
      if (patch.phoneNational !== undefined || patch.phoneCountry !== undefined) keys.push('phone')
      return keys.some((k) => p[k])
        ? Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k as BuyerField)))
        : p
    })
  }

  async function checkLatest() {
    if (!base) return
    setChecking(true)
    try {
      const latest = await client.sales.contacts.get({ id: base.id })
      queryClient.setQueryData(contactQuery(latest.id).queryKey, latest)
      const next = buyerFields(latest)
      const rebased = rebaseBuyer(initial, fields, next)
      setFields(rebased.fields)
      setInitial(next)
      setBase(latest)
      save.setStale(false)
      save.setError(null)
      setRefreshed(rebased.both)
    } catch (caught) {
      save.setError(caught)
    } finally {
      setChecking(false)
    }
  }

  function submit() {
    setRefreshed(null)
    if (matches.length > 0 && !overriding) {
      setUnresolved(true)
      requestAnimationFrame(() =>
        document
          .getElementById(`${id}-dup`)
          ?.parentElement?.querySelector<HTMLElement>('a, button')
          ?.focus(),
      )
      return
    }
    setUnresolved(false)
    void save.submit(fields, initial, overriding && matches.length > 0 ? { reason, matches } : null)
  }

  return (
    <>
      <form
        id={id}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        className="flex flex-1 flex-col gap-5"
      >
        {locked && (
          <p className="flex gap-2 rounded-lg border bg-muted/40 px-3 py-2.5 text-[13px]">
            <LockIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            {locked}
          </p>
        )}
        {mode === 'add-role' && contact ? (
          <AddRoleFields id={id} contact={contact} fields={fields} set={set} problems={problems} />
        ) : (
          <BuyerFieldsView
            id={id}
            adding={mode === 'add'}
            fields={fields}
            set={set}
            problems={problems}
            onLeave={(field) => setLeft((s) => (s.has(field) ? s : new Set(s).add(field)))}
            locked={locked !== null}
            duplicates={
              <DuplicatePanel
                id={id}
                matches={matches}
                onUse={mode === 'add' ? (m) => void save.use(m, fields) : null}
                using={save.using}
                overriding={overriding}
                onOverride={(on) => {
                  setOverriding(on)
                  save.setError(null)
                  if (on)
                    requestAnimationFrame(() => document.getElementById(`${id}-reason`)?.focus())
                }}
                reason={reason}
                onReason={(r) => {
                  setReason(r)
                  setProblems(({ reason: _, ...rest }) => rest)
                }}
                reasonError={problems.reason}
                onLeave={discard.saved}
              />
            }
          />
        )}
        {unresolved && matches.length > 0 && !overriding && (
          <p role="alert" className="-mb-2 text-[13px] text-destructive">
            This looks like someone you already have. Use them, or choose Create anyway.
          </p>
        )}
        <VendorSheetFooter
          label={mode === 'add-role' ? 'Add as buyer' : 'Save buyer'}
          error={save.error}
          online={online}
          pending={save.pending || live.checking}
          stale={save.stale}
          checking={checking}
          onCheck={() => void checkLatest()}
          refreshed={refreshed}
          onCancel={discard.cancel}
        />
      </form>
      {discard.dialog}
    </>
  )
}
