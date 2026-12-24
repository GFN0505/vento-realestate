import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useOnline } from '@vento/ui/lib/connection'
import { useVisualViewportHeight } from '@vento/ui/lib/use-visual-viewport'
import { SheetFrame } from '@vento/ui/team/sheet-frame'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import { Sheet } from '@vento/ui/ui/sheet'
import { ShieldCheckIcon } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { kycQuery } from '@/features/contacts/contacts-queries'
import type { Guard } from '@/features/land/parcel-sheet/sheet-parts'
import { useDiscard } from '@/features/projects/detail/use-discard'
import { focusField } from '@/features/vendors/focus-problem'
import { focusOnOpen } from '@/features/vendors/open-focus'
import { VendorSheetFooter } from '@/features/vendors/vendor-sheet-footer'
import { waitingForUploads } from '@/lib/upload/upload-item'
import { useFileUpload } from '@/lib/upload/use-file-upload'
import { AboutFields } from './about-fields'
import { IdFields } from './id-fields'
import { KycDocument } from './kyc-document'
import type { KycSheetProps } from './kyc-sheet-lazy'
import {
  hasChanges,
  idNumberProblem,
  KYC_FIELD_ORDER,
  type KycFields,
  type KycProblems,
  kycFields,
  needsNewNumber,
  saveValues,
} from './kyc-values'
import { KYC_COPY } from './kyc-words'
import { useKycFile } from './use-kyc-file'
import { useKycSave } from './use-kyc-save'

/**
 * Add / Edit KYC (pattern: side sheet; boards BuyerProfile and NewSubscription's KYC fields,
 * manual path). A person: the ID, its photo, address, occupation, source of funds and PEP. A
 * company: one director's name and ID, the CAC certificate and the RC number. Partial saves are
 * fine; complete ones wait for someone else to verify.
 */
export function KycSheet({ open, contact, kyc, onClose, returnFocus }: KycSheetProps) {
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
        onOpenAutoFocus={focusOnOpen("input[id$='-directorName'], input[type='radio']")}
        onCloseAutoFocus={(event) => {
          const back = returnFocus?.current
          if (!back?.isConnected) return
          event.preventDefault()
          back.focus()
        }}
        title={kyc.savedAt === null ? 'Add KYC' : 'Edit KYC'}
        description={
          <span className="flex gap-1.5">
            <ShieldCheckIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            {KYC_COPY.privacy}
          </span>
        }
      >
        {/* Unmounted on close: the ID number's input, and anything typed in it, goes with it. */}
        {open && <KycForm contact={contact} kyc={kyc} guard={guard} onClose={onClose} />}
      </SheetFrame>
    </Sheet>
  )
}

type FormProps = Omit<KycSheetProps, 'open'> & { guard: Guard }

function KycForm({ contact, kyc, guard, onClose }: FormProps) {
  const id = useId()
  const online = useOnline()
  const company = contact.kind === 'company'
  const [initial] = useState(() => kycFields(kyc))
  const [fields, setFields] = useState<KycFields>(initial)
  const [problems, setProblems] = useState<KycProblems>({})
  const [taken, setTaken] = useState<{ id: string; name: string } | null>(null)
  const [replacing, setReplacing] = useState(kyc.idMasked === null)
  const [typed, setTyped] = useState(false)
  const idRef = useRef<HTMLInputElement>(null)
  const scan = useFileUpload({ purpose: 'kyc_document' })
  const cac = useFileUpload({ purpose: 'kyc_document' })
  const files = useKycFile(contact.id)
  const scanId = scan.done[0]?.fileId ?? null
  const cacId = cac.done[0]?.fileId ?? null
  const dirty =
    hasChanges(initial, fields, {
      idNumber: typed ? 'x' : null,
      idScanFileId: scanId,
      cacFileId: cacId,
    }) || scan.items.length + cac.items.length > 0
  const discard = useDiscard(dirty, guard, onClose)
  const waiting = scan.pendingCount + cac.pendingCount

  function show(next: KycProblems, by: { id: string; name: string } | null = null) {
    setProblems(next)
    setTaken(by)
    const first = KYC_FIELD_ORDER.find((k) => next[k])
    if (first) focusField(id, first)
  }
  const kycSave = useKycSave({ show, saved: discard.saved, onClose })
  const queryClient = useQueryClient()
  const [checking, setChecking] = useState(false)
  const [refreshed, setRefreshed] = useState(false)

  /**
   * Someone saved first: load their version. Only the fields changed here are sent, so saving
   * again keeps theirs and adds these on top.
   */
  async function checkLatest() {
    setChecking(true)
    try {
      await queryClient.refetchQueries({ queryKey: kycQuery(kyc.contactId).queryKey })
      kycSave.setStale(false)
      kycSave.setError(null)
      setRefreshed(true)
    } finally {
      setChecking(false)
    }
  }
  const set = (patch: Partial<KycFields>) => {
    setFields((f) => ({ ...f, ...patch }))
    setProblems((p) => {
      const keys = Object.keys(patch)
      return Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k)))
    })
  }
  // A new type or issuing country makes the saved number meaningless: ask for it again.
  const mustRetype = needsNewNumber(initial, fields, kyc.idMasked !== null)

  function submit() {
    setRefreshed(false)
    if (waiting > 0) return
    const checked = saveValues(initial, fields, kyc, {
      // Read from the input now, and held only by this call (decision 0041).
      idNumber: replacing || mustRetype ? (idRef.current?.value ?? null) : null,
      idScanFileId: scanId,
      cacFileId: company ? cacId : null,
    })
    if (!checked.ok) return show(checked.problems)
    show({})
    void kycSave.save(checked.input)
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
        {company && (
          <Field data-invalid={!!problems.directorName}>
            <FieldLabel htmlFor={`${id}-directorName`}>Director's full name</FieldLabel>
            <Input
              id={`${id}-directorName`}
              autoComplete="off"
              autoCapitalize="words"
              value={fields.directorName}
              aria-invalid={!!problems.directorName}
              onChange={(e) => set({ directorName: e.target.value })}
            />
            <FieldError>{problems.directorName}</FieldError>
          </Field>
        )}
        <IdFields
          id={id}
          fields={fields}
          set={set}
          problems={problems}
          masked={kyc.idMasked}
          replacing={replacing || mustRetype}
          onReplace={setReplacing}
          idRef={idRef}
          onTyped={setTyped}
          onIdBlur={() => {
            const problem = idNumberProblem(fields.idType, idRef.current?.value ?? '')
            setProblems((p) => ({ ...p, idNumber: problem ?? undefined }))
            setTaken(null)
          }}
        />
        {taken && (
          <Link
            to="/contacts/{-$contactId}"
            params={{ contactId: taken.id }}
            onClick={discard.saved}
            className="-mt-3 self-start font-semibold text-[13px] text-link underline-offset-4 hover:underline max-md:py-2"
          >
            Open {taken.name}
          </Link>
        )}
        <KycDocument
          id={`${id}-idScan`}
          label={company ? "Photo or scan of the director's ID" : 'Photo or scan of the ID'}
          current={kyc.idScan}
          uploads={scan}
          newNeeded={(replacing || mustRetype) && kyc.idMasked !== null && typed}
          onView={
            kyc.can.openFiles && kyc.idScan ? () => void files.view(kyc.idScan?.fileId ?? '') : null
          }
          opening={files.opening !== null}
          error={problems.idScan}
        />
        {company && (
          <>
            <KycDocument
              id={`${id}-cac`}
              label="CAC certificate"
              current={kyc.cacCertificate}
              uploads={cac}
              newNeeded={false}
              onView={
                kyc.can.openFiles && kyc.cacCertificate
                  ? () => void files.view(kyc.cacCertificate?.fileId ?? '')
                  : null
              }
              opening={files.opening !== null}
              error={problems.cac}
            />
            <p className="-mt-2 text-[13px] text-muted-foreground">
              {contact.rcNumber
                ? `RC number ${contact.rcNumber.replace(/^RC\s*/, '')}. Change it in Edit buyer.`
                : 'No RC number yet. Add it in Edit buyer.'}
            </p>
          </>
        )}
        <AboutFields
          id={id}
          company={company}
          fields={fields}
          set={set}
          problems={problems}
          addressLocked={contact.buyer?.sharedFieldsLocked ?? null}
          sourceRequired={kyc.sourceOfFundsRequired}
        />
        <VendorSheetFooter
          label={waiting > 0 ? waitingForUploads(waiting) : 'Save KYC'}
          error={kycSave.error}
          online={online}
          pending={kycSave.pending || waiting > 0}
          stale={kycSave.stale}
          checking={checking}
          onCheck={() => void checkLatest()}
          refreshed={refreshed ? [] : null}
          note={kyc.status === 'verified' && dirty ? KYC_COPY.backToPending : null}
          onCancel={discard.cancel}
        />
      </form>
      {discard.dialog}
    </>
  )
}
