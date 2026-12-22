import type { SubscriptionDetail } from '@vento/shared'
import { CARD, CARD_TITLE } from '@/features/contacts/contact-cards'
import { canShareFiles } from '@/lib/pdf-share'
import { AllocationRow } from './allocation-row'
import { ContractRow } from './contract-row'
import { LetterVersions } from './letter-versions'
import { PlaceholderNote } from './placeholder-note'
import type { useLetterActions } from './use-letter-actions'

type Actions = ReturnType<typeof useLetterActions>

type Props = {
  s: SubscriptionDetail
  offerActions: Actions
  allocationActions: Actions
  onSetTerms: () => void
  /** Set letter terms from the allocation's reason; null without Documents edit. */
  onSetTermsForAllocation: (() => void) | null
  onReissue: () => void
  /** Issue allocation letter from the ready row; null without Sales edit. */
  onAllocate: (() => void) | null
  /** Upload signed contract (`?sheet=upload-contract`); null without Sales edit. */
  onUploadContract: (() => void) | null
}

/**
 * Documents (board SubscriptionDetailMobile, replaces *Letters*): the allocation letter (or where
 * the sale stands on it), the signed contract of sale, then each version of the letter of offer.
 * A letter with the placeholder terms is for staff only: the note says why and how to fix it.
 */
export function DocumentsCard({
  s,
  offerActions,
  allocationActions,
  onSetTerms,
  onSetTermsForAllocation,
  onReissue,
  onAllocate,
  onUploadContract,
}: Props) {
  const held = s.letters.find((l) => l.status === 'issued')?.placeholderTerms ?? false
  return (
    <section aria-labelledby="documents-card" className={CARD}>
      <h2 id="documents-card" className={CARD_TITLE}>
        Documents
      </h2>
      <div className="flex flex-col divide-y">
        <AllocationRow
          s={s}
          actions={allocationActions}
          onReissue={onReissue}
          onAllocate={onAllocate}
          onSetTerms={onSetTermsForAllocation}
        />
        <ContractRow s={s} onUpload={onUploadContract} />
        <div className="flex flex-col">
          {s.letters.length === 0 ? (
            <p className="py-2.5 text-[13px] text-muted-foreground">No letter of offer yet.</p>
          ) : (
            <LetterVersions
              label="Letter of offer"
              letters={s.letters}
              actions={offerActions}
              share={s.can.shareLetter && canShareFiles()}
              email={s.can.emailLetter}
              buyerName={s.buyer.name}
            />
          )}
          {/* About the letter of offer, so it sits under it. */}
          {held && <PlaceholderNote s={s} onSetTerms={onSetTerms} />}
        </div>
      </div>
    </section>
  )
}
