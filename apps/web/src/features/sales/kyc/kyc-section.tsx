import { useQuery } from '@tanstack/react-query'
import type { ContactDetail } from '@vento/shared'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { kycQuery } from '@/features/contacts/contacts-queries'
import type { ContactsSearch } from '@/features/contacts/contacts-search'
import { FlagDialog } from './flag-dialog'
import { KycCard } from './kyc-card'
import { LazyKycSheet, preloadKycSheet } from './kyc-sheet-lazy'
import { KYC_COPY } from './kyc-words'
import { useKycFile } from './use-kyc-file'
import { VerifyDialog } from './verify-dialog'

type Sheet = ContactsSearch['sheet']

type Props = {
  contact: ContactDetail
  sheet: Sheet
  open: (sheet: Sheet) => void
  close: () => void
}

/**
 * A buyer's KYC on their profile (Compliance view): the card, the KYC sheet (`?sheet=kyc`) and
 * the Verify and Flag dialogs (`?sheet=verify|flag`), each opened only when the server's `can`
 * allows it.
 */
export function KycSection({ contact, sheet, open, close }: Props) {
  const query = useQuery(kycQuery(contact.id))
  const files = useKycFile(contact.id)
  const kyc = query.data
  // The button that opened a sheet or dialog: focus goes back to it on Cancel or Escape.
  const opener = useRef<HTMLElement | null>(null)
  // The dialog opened from this card: it stays until closed, even when a reload after a stale
  // refusal takes the action away (the refusal is what the person needs to read).
  const [openedHere, setOpenedHere] = useState<Sheet>(undefined)
  const openFrom = (next: Sheet) => () => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setOpenedHere(next)
    open(next)
  }
  // The dialogs are mounted only while open (a closing one never shows a card reloaded under
  // it), so focus goes back by hand once the address has moved on.
  const closeDialog = () => {
    const back = opener.current
    setOpenedHere(undefined)
    close()
    setTimeout(() => {
      if (back?.isConnected) back.focus()
    }, 0)
  }
  if (!kyc) {
    return query.isError ? (
      <section className="flex flex-col items-start gap-2 rounded-[10px] border bg-card p-4 sm:p-5">
        <h2 className="font-heading font-semibold text-[15px]">{KYC_COPY.title}</h2>
        <p role="alert" className="text-[13px] text-muted-foreground">
          {KYC_COPY.loadError}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void query.refetch()}
          disabled={query.isFetching}
          className="max-md:h-11"
        >
          Try again
        </Button>
      </section>
    ) : (
      <div aria-hidden className="flex flex-col gap-3 rounded-[10px] border bg-card p-5">
        <Skeleton className="h-4 w-36" />
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-4/5" />
        <Skeleton className="h-12 w-full" />
      </div>
    )
  }
  const company = contact.kind === 'company'
  const decidable = kyc.status === 'pending' || kyc.status === 'flagged'
  return (
    <>
      <KycCard
        kyc={kyc}
        company={company}
        onEdit={kyc.can.save ? openFrom('kyc') : null}
        onVerify={kyc.can.verify ? openFrom('verify') : null}
        onFlag={kyc.can.flag ? openFrom('flag') : null}
        onView={kyc.can.openFiles ? (fileId) => void files.view(fileId) : null}
        opening={files.opening}
        onIntent={preloadKycSheet}
      />
      <LazyKycSheet
        open={kyc.can.save && sheet === 'kyc'}
        contact={contact}
        kyc={kyc}
        onClose={close}
        returnFocus={opener}
      />
      {sheet === 'verify' && ((kyc.can.verify && decidable) || openedHere === 'verify') && (
        <VerifyDialog
          open
          name={contact.name}
          company={company}
          kyc={kyc}
          onClose={closeDialog}
          returnFocus={opener}
        />
      )}
      {sheet === 'flag' && (kyc.can.flag || openedHere === 'flag') && (
        <FlagDialog open name={contact.name} kyc={kyc} onClose={closeDialog} returnFocus={opener} />
      )}
    </>
  )
}
