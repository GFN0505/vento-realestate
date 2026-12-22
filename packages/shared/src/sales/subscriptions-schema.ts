import { z } from 'zod'
import { approvalReason } from '../approvals/outcome'
import { Decimal } from '../common/decimal'
import { money } from '../common/money'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { HIDDEN_CHARACTERS_IN_TEXT_MESSAGE, hasHiddenCharactersInText } from '../common/text'
import { MAX_PLAN_MONTHS } from '../payments/catalog'
import { scheduleLine, subscriptionMoney } from '../payments/money-schema'
import { offeredPlanTemplate } from '../payments/plans-schema'
import { refundTerms, refundTermsView } from '../payments/refunds-schema'
import { depositInput, fxRate } from '../payments/schedule-schema'
import { subscriptionAllocation, subscriptionContract } from './allocation-schema'
import { kycStatus } from './buyers-schema'
import {
  DISCOUNT_BASES,
  DISCOUNT_NOTE_MAX,
  DISCOUNT_REASONS,
  FX_RATE_SOURCES,
  LETTER_TERMS_MAX,
  PRICE_CHARGE_BASES,
  PRICE_CHARGE_DUES,
  SALES_DOCUMENT_KINDS,
  SALES_DOCUMENT_STATUSES,
  SUBSCRIPTION_CHIPS,
  SUBSCRIPTION_SORTS,
  SUBSCRIPTION_STATUSES,
} from './catalog'
import { pendingEnd, subscriptionEnding } from './ending-schema'
import { pendingReschedule, requestRescheduleResult } from './reschedule-schema'
import { reservationView, salesReason } from './reservations-schema'

// Subscriptions (Sales slice 3 plan §2, §5): the New subscription flow's draft and create, the
// list and detail, Extend offer, the letter of offer, and letter terms. Money is 2-dp text; the
// server never takes the plan's limits or price change from here (decision 0042, PR 1 review).

export const subscriptionStatus = z.enum(SUBSCRIPTION_STATUSES)
export const discountReason = z.enum(DISCOUNT_REASONS, { message: 'Choose why' })
export const discountBasis = z.enum(DISCOUNT_BASES)
export const fxRateSource = z.enum(FX_RATE_SOURCES, { message: 'Choose where the rate is from' })

const percentValue = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,2})?$/, { message: 'Enter a percentage, like 5 or 7.5' })
  .refine((v) => new Decimal(v).gt(0) && new Decimal(v).lte(100), {
    message: 'Enter a percentage above 0 and up to 100',
  })
  .transform((v) => new Decimal(v).toFixed(2))

const note = z
  .string()
  .trim()
  .max(DISCOUNT_NOTE_MAX, { message: `Use ${DISCOUNT_NOTE_MAX} characters or fewer` })
  .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE })
  .transform((v) => (v === '' ? null : v))
  .nullish()

export const discountInput = z
  .discriminatedUnion('kind', [
    z.strictObject({
      kind: z.literal('percent'),
      value: percentValue,
      reason: discountReason,
      note,
    }),
    z.strictObject({
      kind: z.literal('amount'),
      value: money.refine((v) => v !== '0.00', { message: 'Enter an amount above ₦0.00' }),
      reason: discountReason,
      note,
    }),
  ])
  .refine((d) => d.reason !== 'other' || Boolean(d.note), {
    path: ['note'],
    message: 'Say what the discount is for',
  })
export type DiscountInput = z.output<typeof discountInput>

export const fxInput = z.strictObject({
  rate: fxRate,
  source: fxRateSource,
  date: isoDate,
})

export const subscriptionPlanInput = z.strictObject({
  templateId: id,
  deposit: depositInput,
  months: z
    .number()
    .int({ message: 'Enter whole months' })
    .min(0, { message: 'Enter 0 or more months' })
    .max(MAX_PLAN_MONTHS, { message: `Enter ${MAX_PLAN_MONTHS} months or fewer` }),
  /** Default: one month after the deposit date. */
  firstInstalmentOn: isoDate.nullish(),
})

export const createSubscriptionInput = z
  .strictObject({
    unitId: id,
    contactId: id,
    /** The list and price the flow showed: a different current one is `prices_changed`. */
    priceListId: id,
    listPrice: money,
    discount: discountInput.nullable(),
    currency,
    fx: fxInput.nullable(),
    plan: subscriptionPlanInput,
    /** The preview's `scheduleDigest`: the server rebuilds the rows and refuses another. */
    scheduleDigest: z.string().min(1).max(20_000),
    emailLetter: z.boolean(),
    /** "Why?" when the discount is above the limit and goes for approval. */
    approvalReason: approvalReason.nullish(),
  })
  .refine((v) => (v.currency === 'NGN') === (v.fx === null), {
    path: ['fx'],
    message: 'Enter the FX rate and its source.',
  })
export type CreateSubscriptionInput = z.input<typeof createSubscriptionInput>
export type CreateSubscriptionParsed = z.output<typeof createSubscriptionInput>

export const subscriptionDraftInput = z.strictObject({ unitId: id, contactId: id.nullish() })

export const listSubscriptionsInput = paginationInput.extend({
  q: z.string().trim().max(60, { message: 'Use 60 characters or fewer' }).optional(),
  chip: z.enum(SUBSCRIPTION_CHIPS).optional(),
  projectId: id.optional(),
  entityId: id.optional(),
  contactId: id.optional(),
  sort: z.enum(SUBSCRIPTION_SORTS).default('subscribed'),
  dir: z.enum(['asc', 'desc']).default('desc'),
})

export const extendOfferInput = z.strictObject({
  id,
  expectedVersion: z.number().int().min(1),
  until: isoDate,
  reason: salesReason,
  emailLetter: z.boolean(),
})

/** Which of the sale's letters: the letter of offer unless asked (slice 6). */
export const salesDocumentKind = z.enum(SALES_DOCUMENT_KINDS)

export const letterLinkInput = z.strictObject({
  id,
  kind: salesDocumentKind.default('letter_of_offer'),
  version: z.number().int().min(1).optional(),
  disposition: z.enum(['inline', 'attachment']).default('attachment'),
  /** For the buyer (Share): refused while the letter has the placeholder terms. */
  share: z.boolean().default(false),
})
export const letterLinkOutput = z.object({
  url: z.string(),
  expiresAt: z.iso.datetime(),
  fileName: z.string(),
})

export const emailLetterInput = z.strictObject({
  id,
  kind: salesDocumentKind.default('letter_of_offer'),
})
export const emailLetterOutput = z.object({ emailed: z.boolean() })

export const letterTermsInput = z.strictObject({ projectId: id })
export const saveLetterTermsInput = z.strictObject({
  projectId: id,
  /** 0 before the first save. */
  expectedVersion: z.number().int().min(0),
  body: z
    .string()
    .trim()
    .min(1, { message: 'Write the terms' })
    .max(LETTER_TERMS_MAX, {
      message: `Use ${LETTER_TERMS_MAX.toLocaleString('en-NG')} characters or fewer`,
    })
    .refine((v) => !hasHiddenCharactersInText(v), { message: HIDDEN_CHARACTERS_IN_TEXT_MESSAGE }),
  /** Slice 7: refund terms (payments). Left out means unchanged. */
  refund: refundTerms.optional(),
})
export const letterTerms = z.object({
  projectId: id,
  body: z.string(),
  isPlaceholder: z.boolean(),
  version: z.number().int().min(0),
  updatedByName: z.string().nullable(),
  /** Slice 7: 0% with no clause until someone sets them. */
  refund: refundTermsView,
  can: z.object({ edit: z.boolean() }),
})
export type LetterTerms = z.infer<typeof letterTerms>

// Outputs -------------------------------------------------------------------------------------

const amount = z.string().regex(/^-?\d{1,14}\.\d{2}$/)

export const refusal = z.object({ reason: z.string(), message: z.string() })

export const draftCharge = z.object({
  position: z.number().int().min(1),
  name: z.string(),
  basis: z.enum(PRICE_CHARGE_BASES),
  percent: z.string().nullable(),
  /** In naira, from the list price (question 5). */
  amountNgn: amount,
  due: z.enum(PRICE_CHARGE_DUES),
})

export const lastRate = z.object({ rate: z.string(), source: fxRateSource, date: isoDate })

export const subscriptionDraft = z.object({
  unit: z.object({
    id,
    number: z.string(),
    typeName: z.string(),
    projectId: id,
    projectName: z.string(),
    entityId: id,
    entityName: z.string(),
  }),
  priceList: z.object({ id, name: z.string(), since: isoDate }).nullable(),
  listPrice: amount.nullable(),
  charges: z.array(draftCharge),
  plans: z.array(offeredPlanTemplate),
  defaultPlanId: id.nullable(),
  discountLimitPercent: z.string(),
  /** Decision A: a rate further than this % from `lastRates` goes for approval. */
  fxTolerancePercent: z.string(),
  offerDays: z.number().int(),
  today: isoDate,
  offerValidUntil: isoDate,
  buyer: z
    .object({
      id,
      name: z.string(),
      country: z.string().nullable(),
      defaultCurrency: currency,
      /** Null without Compliance view. */
      kyc: z
        .object({ status: kycStatus, decidedOn: isoDate.nullable(), idExpired: z.boolean() })
        .nullable(),
      emailMasked: z.string().nullable(),
    })
    .nullable(),
  lastRates: z.object({
    USD: lastRate.optional(),
    GBP: lastRate.optional(),
    EUR: lastRate.optional(),
  }),
  /** The verified source-of-funds threshold in naira, or null when it applies to every sale. */
  sourceOfFundsAt: amount.nullable(),
  /** Someone else's hold on the unit, when there is one, and who made it. */
  heldFor: z.object({ name: z.string(), until: z.iso.datetime(), byName: z.string() }).nullable(),
  /** Why it can't be sold now (blocked land, no price, closed project…), checked again on create. */
  refusal: refusal.nullable(),
})
export type SubscriptionDraft = z.infer<typeof subscriptionDraft>

export const subscriptionRow = z.object({
  id,
  number: z.string(),
  status: subscriptionStatus,
  buyer: z.object({ id, name: z.string() }),
  unit: z.object({ id, number: z.string() }),
  project: z.object({ id, name: z.string() }),
  entityId: id,
  currency,
  contractPrice: amount,
  contractPriceNgn: amount,
  percentPaid: z.number().int().min(0).max(100),
  overdue: z.boolean(),
  subscribedOn: isoDate,
  offerValidUntil: isoDate,
  /** Brought in by a sales register import (Sales slice 5): the "Imported" chip. */
  imported: z.boolean(),
  /** Slice 6: a current allocation ("Active · Allocated"). */
  allocated: z.boolean(),
})
export type SubscriptionRow = z.infer<typeof subscriptionRow>
export const subscriptionList = paginated(subscriptionRow).extend({
  /**
   * Offers sent for approval (a discount over the limit or an off rate) and not decided yet, in the
   * same company and project filter: "2 waiting for approval" above the list (PR 6 review).
   */
  waitingApproval: z.number().int().min(0),
  /** Slice 7: the *Refund due* chip's count; null without Finance view or payments' `finance`. */
  refundDue: z.number().int().min(0).nullable(),
})

export const createSubscriptionOutput = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('created'),
    subscription: subscriptionRow,
    letter: z.object({
      id,
      number: z.string(),
      /** After commit: a failed send keeps the sale ("The letter wasn't emailed. Share it or try again."). */
      /** `held`: the letter has the placeholder terms, so it isn't sent until they're set. */
      emailed: z.enum(['sent', 'failed', 'skipped', 'held']),
    }),
  }),
  z.object({
    status: z.literal('pending_approval'),
    requestId: id,
    /** "Sent to Olumide Bankole for approval". */
    notice: z.string(),
    waitingOn: z.string(),
  }),
])
export type CreateSubscriptionOutput = z.infer<typeof createSubscriptionOutput>

export const subscriptionLetter = z.object({
  id,
  kind: salesDocumentKind,
  number: z.string(),
  version: z.number().int().min(1),
  status: z.enum(SALES_DOCUMENT_STATUSES),
  issuedAt: z.iso.datetime(),
  issuedByName: z.string(),
  voidedAt: z.iso.datetime().nullable(),
  /** Printed with the placeholder terms: it can't be emailed or shared to the buyer. */
  placeholderTerms: z.boolean(),
})

export const subscriptionDetail = subscriptionRow.extend({
  entityName: z.string(),
  unitTypeName: z.string(),
  salesAgentName: z.string(),
  /** The day a sales register import brought it in (Lagos); null for a sale made in Vento. */
  importedOn: isoDate.nullable(),
  buyer: z.object({
    id,
    name: z.string(),
    /** "a•••@example.com", or null with no email on file (the email switch turns off). */
    emailMasked: z.string().nullable(),
  }),
  lines: z.object({
    /** Null for an imported sale: it has no price list ("Imported · no price list"). */
    priceListName: z.string().nullable(),
    listPrice: amount,
    discountAmount: amount,
    discountPercentEntered: z.string().nullable(),
    discountReason: discountReason.nullable(),
    discountNote: z.string().nullable(),
    discountBasis,
    planName: z.string(),
    planChangePercent: z.string(),
    planChangeAmount: amount,
    contractPriceNgn: amount,
    contractPrice: amount,
    fx: z.object({ rate: z.string(), source: fxRateSource, date: isoDate }).nullable(),
  }),
  charges: z.array(
    z.object({ name: z.string(), amount, amountNgn: amount, due: z.enum(PRICE_CHARGE_DUES) }),
  ),
  plan: z.object({
    depositAmount: amount,
    months: z.number().int(),
    firstInstalmentOn: isoDate.nullable(),
  }),
  offer: z.object({
    validUntil: isoDate,
    firstUntil: isoDate,
    extension: z
      .object({ at: z.iso.datetime(), byName: z.string(), reason: z.string() })
      .nullable(),
  }),
  activatedAt: z.iso.datetime().nullable(),
  lapsedAt: z.iso.datetime().nullable(),
  checklist: z.object({
    depositReceived: z.boolean(),
    kycVerified: z.boolean(),
    /** "Source of funds needed", "ID expired", "Flagged"… when KYC isn't satisfied; null without Compliance view. */
    kycNeed: z.string().nullable(),
  }),
  money: subscriptionMoney,
  schedule: z.array(scheduleLine),
  /** The letter of offer's versions, newest first. */
  letters: z.array(subscriptionLetter),
  /** Slice 6: the allocation letter's versions, newest first. */
  allocationLetters: z.array(subscriptionLetter),
  allocation: subscriptionAllocation,
  /** Slice 6: the signed contract; null without Compliance view (question 8). */
  contract: subscriptionContract.nullable(),
  /**
   * The current signed contract's version number for everyone who sees the sale ("Signed
   * contract on file · v2", no link); null when there's none.
   */
  contractOnFile: z.number().int().min(1).nullable(),
  reservations: z.array(
    reservationView.pick({ id: true, status: true, heldUntil: true, createdByName: true }),
  ),
  /** Slice 7: how and why it ended; null while it hasn't. */
  ending: subscriptionEnding.nullable(),
  /** Slice 7: an ending waiting for approval; null otherwise. */
  pendingEnd: pendingEnd.nullable(),
  /** Slice 8: a new schedule waiting for approval; null otherwise (and once the sale ended). */
  pendingReschedule: pendingReschedule.nullable(),
  /** Slice 8: "rescheduled 20 Dec 2026" and **Earlier schedules (1)**; null when never. */
  rescheduled: z.object({ count: z.number().int().min(1), lastOn: isoDate }).nullable(),
  version: z.number().int().min(1),
  can: z.object({
    extendOffer: z.boolean(),
    /** The letter of offer. */
    shareLetter: z.boolean(),
    emailLetter: z.boolean(),
    /** Slice 6: the allocation letter, worked out the same way for its own versions. */
    shareAllocationLetter: z.boolean(),
    emailAllocationLetter: z.boolean(),
    /** Sales edit and ready. */
    allocate: z.boolean(),
    /**
     * Sales edit, allocated by letter, the letter issued, under the version cap and nothing
     * refusing it (`allocation.reissueReasonText` is null): exactly when Reissue would run.
     */
    reissueAllocation: z.boolean(),
    /** Sales edit, the sale not ended, under the version cap. */
    uploadContract: z.boolean(),
    /** Compliance view as well as Sales view: list and open the versions. */
    seeContract: z.boolean(),
    /** Sales delete (Owner, Admin) with Compliance view: hide a wrong upload. */
    removeContract: z.boolean(),
    /** Sales delete with Compliance view: removed versions are listed, struck through. */
    seeRemovedContracts: z.boolean(),
    /** Slice 7: Sales edit, offered or active, no ending waiting. Blockers show in the sheet. */
    cancel: z.boolean(),
    /** Slice 7: as cancel, active and overdue only. */
    markDefaulted: z.boolean(),
    /**
     * Slice 8: Sales edit, `finance` available, active, something left to pay, nothing waiting
     * (an ending or a reschedule). Other blockers show in the sheet.
     */
    reschedule: z.boolean(),
  }),
  warnings: z.array(z.string()),
})
export type SubscriptionDetail = z.infer<typeof subscriptionDetail>

/** Issue allocation letter and Reissue letter (slice 6): the sale as it now reads, and the letter. */
export const allocateOutput = z.object({
  subscription: subscriptionDetail,
  letter: z.object({
    id,
    /** "AL-0031". */
    number: z.string(),
    version: z.number().int().min(1),
    /** After commit: a failed send keeps the allocation ("The letter wasn't emailed…"). */
    emailed: z.enum(['sent', 'failed', 'skipped']),
  }),
})
export type AllocateOutput = z.infer<typeof allocateOutput>

/** Slice 7: **Cancel subscription** / **Mark as defaulted**: ended at once, or sent for approval. */
export const endSubscriptionOutput = z.object({
  subscription: subscriptionDetail,
  outcome: z.enum(['ended', 'sent_for_approval']),
  /** "SUB-0044 cancelled. B-07 is available again." or "Sent to Aisha Bello for approval". */
  notice: z.string(),
  /** The request, when sent for approval. */
  requestId: id.nullable(),
})
export type EndSubscriptionOutput = z.infer<typeof endSubscriptionOutput>

/** Slice 8: **Send for approval** on the reschedule sheet: the request and the sale as it reads. */
export const requestRescheduleOutput = requestRescheduleResult.extend({
  subscription: subscriptionDetail,
})
export type RequestRescheduleOutput = z.infer<typeof requestRescheduleOutput>
