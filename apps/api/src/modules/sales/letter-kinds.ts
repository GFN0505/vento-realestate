import {
  type AllocationLetterSnapshot,
  allocationLetterSnapshot,
  allocationRef,
  type FilePurpose,
  type LetterHead,
  type LetterOfOfferSnapshot,
  letterOfOfferSnapshot,
  letterRef,
  type SalesDocumentKind,
} from '@vento/shared'
import { createElement, type ReactElement } from 'react'
import type { z } from 'zod'
import { AllocationLetterDocument } from '@/documents/pdf/allocation-letter'
import { LetterOfOfferDocument } from '@/documents/pdf/letter-of-offer'
import type { LetterDocumentProps, LetterPdfLogo } from '@/documents/pdf/letter-parts'
import { allocationLetterEmail } from '@/email/templates/allocation-letter'
import type { RenderedEmail } from '@/email/templates/layout'
import { letterOfOfferEmail } from '@/email/templates/letter-of-offer'

// Each buyer letter kind (`sales_documents.kind`) and what makes it its own: how its number reads,
// the schema its snapshot is stored under, where its PDF is filed, how it's drawn and emailed, and
// what a void one refuses with. Issuing, storing, linking and emailing are the same for every kind
// (letters.ts, letter-files.ts, letter-delivery.ts).

type KindSpec<S extends LetterHead> = {
  /** "LO-0031": the number, the same across versions; also the PDF's file name. */
  ref: (n: number) => string
  snapshot: z.ZodType<S>
  filePurpose: FilePurpose
  document: (props: LetterDocumentProps<S>) => ReactElement
  email: (s: S) => RenderedEmail
  /** CONFLICT `letter_void`'s message when someone tries to send a void one again. */
  voidRefusal: string
}

/** A stored snapshot that reads under its kind's schema, ready to draw or email. */
export type ReadLetter = {
  head: LetterHead
  document: (logo: LetterPdfLogo | null, isVoid: boolean) => ReactElement
  email: () => RenderedEmail
}

export type LetterKindEntry = Omit<KindSpec<LetterHead>, 'snapshot' | 'document' | 'email'> & {
  /** The stored snapshot read under the kind's schema; null when it doesn't read. */
  read: (snapshot: unknown) => ReadLetter | null
}

// Binds each kind's schema to its own document and email, so callers never hold a snapshot typed
// for one kind and draw it with another.
function kind<S extends LetterHead>(spec: KindSpec<S>): LetterKindEntry {
  const { snapshot, document, email, ...rest } = spec
  return {
    ...rest,
    read: (raw) => {
      const parsed = snapshot.safeParse(raw)
      if (!parsed.success) return null
      const s = parsed.data
      return {
        head: s,
        document: (logo, isVoid) => createElement(document, { snapshot: s, logo, isVoid }),
        email: () => email(s),
      }
    },
  }
}

export const LETTER_KINDS = {
  letter_of_offer: kind<LetterOfOfferSnapshot>({
    ref: letterRef,
    snapshot: letterOfOfferSnapshot,
    filePurpose: 'letter_of_offer_pdf',
    document: LetterOfOfferDocument,
    email: letterOfOfferEmail,
    voidRefusal: 'This letter is void: the offer lapsed. Start a new subscription.',
  }),
  allocation_letter: kind<AllocationLetterSnapshot>({
    ref: allocationRef,
    snapshot: allocationLetterSnapshot,
    filePurpose: 'allocation_letter_pdf',
    document: AllocationLetterDocument,
    email: allocationLetterEmail,
    voidRefusal: 'This allocation letter is void: the sale ended.',
  }),
} satisfies Record<SalesDocumentKind, LetterKindEntry>

export type LetterKind = keyof typeof LETTER_KINDS

/** Each kind's snapshot type, for the transaction that issues it. */
export type LetterSnapshots = {
  letter_of_offer: LetterOfOfferSnapshot
  allocation_letter: AllocationLetterSnapshot
}
