import { z } from 'zod'
import { Decimal, toMoneyString } from '../common/decimal'
import { currency, id, isoDate, paginated, paginationInput } from '../common/schemas'
import { hasHiddenCharacters, hasHiddenCharactersInText } from '../common/text'
import { CURRENCY_NAMES } from '../paystack/pay-page'
import { addDays } from '../projects/days'
import { CURRENCY_SYMBOLS, dueDateText, moneyText } from './words'

// Transfer notices (three ways to get paid, plan §3 rules 5–7, §4, §6 M2; decisions 0091, 0097):
// a buyer's "I've sent it" on the payment page. It never confirms money by itself: only Finance,
// looking in the bank, records the receipt. waiting → received (a receipt names it) | not_seen
// ("Not in the bank", one of a fixed list of reasons); not_seen → received (found later); a
// reversed receipt's notice waits again. The rules are here so the page, the API and B4's
// screens agree. "Company", never "entity", in every word.

export const TRANSFER_NOTICE_STATUSES = ['waiting', 'received', 'not_seen'] as const
export type TransferNoticeStatus = (typeof TRANSFER_NOTICE_STATUSES)[number]
export const transferNoticeStatus = z.enum(TRANSFER_NOTICE_STATUSES)

/**
 * At most this many notices newer than `NOTICE_STALE_DAYS` wait on one sale (plan §4): a sale
 * Finance is slow on doesn't lock its buyer out for good (security review S2).
 */
export const MAX_WAITING_NOTICES = 5
/** And never more than this many waiting on one sale in all, however old. */
export const MAX_WAITING_IN_ALL = 20
/** Notices one link may make an hour, held in the database (the page's limiter counts presses). */
export const MAX_NOTICES_PER_HOUR = 10
/** The date sent: today (Lagos) or up to this many days back. */
export const NOTICE_DAYS_BACK = 30
/** The optional bank reference the buyer types. */
export const NOTICE_REFERENCE_MAX = 40
/** What the field takes, so a longer paste reaches the server and is explained. */
export const NOTICE_REFERENCE_FIELD_MAX = 60
/** Letters, digits, spaces and . / _ -: a bank's reference, never markup or a link. */
export const NOTICE_REFERENCE_SHAPE = /^[A-Za-z0-9 ./_-]+$/
/** An attached file is deleted this many days after its notice is closed (plan §4). */
export const PROOF_KEPT_DAYS = 90
/**
 * ...or this many days after it was made, if it is still waiting (security review S-L3). The
 * database guard (0139's transfer_notices_flow) holds the same number.
 */
export const PROOF_WAITING_KEPT_DAYS = 180
/** A notice waiting longer than this is flagged (B4 draws it amber). */
export const NOTICE_STALE_DAYS = 3
/** "Not in the bank" emails to one sale's buyer a Lagos day; past it the notice still closes. */
export const MAX_NOT_SEEN_EMAILS_A_DAY = 2
export const NOT_SEEN_NOTE_MIN = 3
export const NOT_SEEN_NOTE_MAX = 300

/**
 * "Not in the bank": a fixed list, each with fixed words to the buyer (security review S1), so
 * nothing Finance types reaches a buyer's inbox under the company's name.
 */
export const NOT_SEEN_REASONS = [
  'not_in_account',
  'amount_differs',
  'send_proof',
  'date_differs',
] as const
export type NotSeenReason = (typeof NOT_SEEN_REASONS)[number]
export const notSeenReason = z.enum(NOT_SEEN_REASONS)

/** Finance's label for each reason (B4's picker), and the line the buyer reads. */
export const NOT_SEEN_REASON_WORDS: Readonly<
  Record<NotSeenReason, { label: string; buyer: string }>
> = {
  not_in_account: { label: 'Not in our account yet', buyer: "The money isn't in our account yet." },
  amount_differs: {
    label: 'The amount we received differs',
    buyer: 'The amount we received is different from the amount you told us.',
  },
  send_proof: {
    label: "Ask for the bank's receipt",
    buyer: "Please send us your bank's receipt or the transfer reference.",
  },
  date_differs: { label: "The date doesn't match", buyer: "The date doesn't match our records." },
}

/** The earliest and latest day a buyer may say they sent it, as at `today` (Lagos). */
export function sentOnBounds(today: string): { min: string; max: string } {
  return { min: addDays(today, -NOTICE_DAYS_BACK), max: today }
}

type Currency = z.infer<typeof currency>

const SIGNS: ReadonlyArray<readonly [RegExp, Currency]> = [
  [/^(₦|NGN|N)/i, 'NGN'],
  [/^(\$|USD)/i, 'USD'],
  [/^(£|GBP)/i, 'GBP'],
  [/^(€|EUR)/i, 'EUR'],
]

export type SentAmount =
  | { ok: true; amount: string }
  | { ok: false; why: 'unreadable' | 'other_currency' }

/**
 * The amount a buyer typed, in the sale's currency: an optional leading sign or code (₦, N, $,
 * £, €, NGN, USD, GBP, EUR), which must be the sale's; commas only between groups of three
 * ("1,5" is refused: it may mean 1.5); spaces and a trailing dot go; digits with up to two
 * decimals. The exact amount as a string, never a float.
 */
export function readSentAmount(typed: string, saleCurrency: Currency): SentAmount {
  let rest = typed.trim()
  for (const [sign, code] of SIGNS) {
    if (!sign.test(rest)) continue
    if (code !== saleCurrency) return { ok: false, why: 'other_currency' }
    rest = rest.replace(sign, '')
    break
  }
  rest = rest.replace(/\s/g, '').replace(/\.$/, '')
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(rest)) return { ok: false, why: 'unreadable' }
  const digits = rest.replace(/,/g, '')
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(digits)) return { ok: false, why: 'unreadable' }
  return { ok: true, amount: toMoneyString(new Decimal(digits)) }
}

/** `proof`: the attached file (B3b, `finance.transfer_proof`), checked by the server only. */
export type SentField = 'amount' | 'sentOn' | 'bankReference' | 'proof'
export type SentCheck =
  | { ok: true; amount: string; sentOn: string; bankReference: string | null }
  | { ok: false; field: SentField; message: string }

/** The "I've sent it" form, checked as the server checks it. `max`: what's left on the sale. */
export function checkSentForm(
  form: { amount: string; sentOn: string; bankReference: string },
  o: { today: string; max: string; currency: Currency },
): SentCheck {
  const W = TRANSFER_NOTICE_WORDS
  const read = readSentAmount(form.amount, o.currency)
  if (!read.ok) {
    const message =
      read.why === 'other_currency' ? W.otherCurrency(o.currency) : W.amountUnreadable(o.currency)
    return { ok: false, field: 'amount', message }
  }
  const { amount } = read
  if (new Decimal(amount).lte(0)) return { ok: false, field: 'amount', message: W.amountZero }
  if (new Decimal(amount).gt(o.max)) {
    return { ok: false, field: 'amount', message: W.aboveBalance(moneyText(o.max, o.currency)) }
  }
  const sentOn = form.sentOn.trim()
  const { min, max } = sentOnBounds(o.today)
  if (!isoDate.safeParse(sentOn).success) {
    return { ok: false, field: 'sentOn', message: W.dateUnreadable }
  }
  if (sentOn > max) return { ok: false, field: 'sentOn', message: W.dateFuture }
  if (sentOn < min) return { ok: false, field: 'sentOn', message: W.dateTooOld }
  const reference = form.bankReference.trim()
  const refused = referenceProblem(reference)
  if (refused) return { ok: false, field: 'bankReference', message: refused }
  return { ok: true, amount, sentOn, bankReference: reference === '' ? null : reference }
}

/** Why a bank reference can't be kept, in the order a buyer can fix it; null when it can. */
function referenceProblem(reference: string): string | null {
  const W = TRANSFER_NOTICE_WORDS
  if (reference === '') return null
  // A tab or other hidden character first: a length message would send them counting.
  if (hasHiddenCharacters(reference)) return W.referenceHidden
  if (reference.length > NOTICE_REFERENCE_MAX) return W.referenceTooLong
  if (!NOTICE_REFERENCE_SHAPE.test(reference)) return W.referenceCharacters
  return null
}

/** "30 Dec 2026", kept on one line. */
const dayText = (isoDay: string) => dueDateText(isoDay).replace(/ /g, '\u00a0')

/** The payment page's and the emails' words (plan §4, §10). Never "paid". */
export const TRANSFER_NOTICE_WORDS = {
  sentSummary: "I've sent it",
  /** The fold's label once the buyer has told us about one. */
  sentAnother: 'Sent another transfer?',
  sentIntro: "Only after you've made the transfer. This doesn't send any money.",
  amountLabel: (symbol: string) => `Amount you sent (${symbol})`,
  dateLabel: 'Date you sent it',
  referenceLabel: 'Bank reference (optional)',
  referenceHint: "From your bank's receipt or app.",
  sentButton: "Confirm I've sent it",
  sending: 'Sending…',
  /** What is kept and why, where it is collected (NDPA). */
  kept: (company: string) =>
    `We keep what you type here and the bank details shown, so ${company} can find your transfer.`,
  /** The same, with the file field (B3b): the file goes 90 days after they check. */
  keptWithProof: (company: string) =>
    `We keep what you type here, the bank details shown and any file you attach, so ${company} can find your transfer. The file is deleted ${PROOF_KEPT_DAYS} days after they check.`,
  proofLabel: "Your bank's receipt (optional)",
  proofHint:
    "A photo (JPG or PNG) or a PDF, up to 5\u00a0MB. It helps them find your transfer. It doesn't confirm payment.",
  /** Under the file field once a notice waits (U-B2): a file joins a notice by amount and day. */
  proofSameHint:
    "Adding the receipt to a transfer you've told us about? Enter the same amount and date.",
  proofKind: 'Attach a photo (JPG or PNG) or a PDF of the receipt.',
  proofTooBig: 'That file is over 5\u00a0MB. Attach a smaller photo or PDF.',
  proofUnreadable: "We couldn't read that photo. Attach another, or a PDF.",
  /** A refusal of another field: the browser has dropped the file the buyer chose (U-B1). */
  proofAgain: 'Choose your file again.',
  /** Every upload slot for this company is taken (security review S-M2): the form comes back. */
  proofBusy: "We're busy. Send without the file, or try again in a few minutes.",
  /** The same link's first upload is still arriving. */
  proofStillSending:
    "Your first try is still sending. Wait a minute, then check this page. Don't send the money again.",
  /** With a script, once a file is chosen and the form is sent. */
  proofSending: 'Sending your receipt. Keep this page open.',
  proofRemove: 'Remove file',
  /** The page's 413: the body was too big to read at all. */
  proofBodyTooBig:
    'That file is over 5\u00a0MB. Open the payment page again and attach a smaller photo or PDF.',
  /** The page's 408: the upload stopped arriving. */
  proofTooSlow:
    'Your file was taking too long to arrive. Open the payment page again and send the form, with or without it.',
  backToPage: 'Back to the payment page',
  /** A file sent while attaching one is off. */
  proofOff: "Attaching a file isn't available. Go back and send the form without it.",
  /** The same press again, with a file, on a notice that already has one. */
  proofKeptFirst: 'We already had a file for this transfer, so we kept the first one.',
  /** After a waiting notice's line when it has a file (U-S1). */
  receiptAttached: 'Receipt attached.',
  thanks: (company: string) =>
    `Thank you. We've told ${company}. They'll check their bank account and email your receipt.`,
  toldHeading: (company: string) => `Waiting for ${company} to check`,
  told: (amount: string, sentOn: string) => `You told us about ${amount} on ${dayText(sentOn)}.`,
  amountUnreadable: (c: Currency) =>
    `Enter the amount you sent, for example ${moneyText('2479167.00', c).slice(CURRENCY_SYMBOLS[c].length)}.`,
  otherCurrency: (c: Currency) =>
    `This sale is in ${CURRENCY_NAMES[c] ?? c}. Enter the amount in ${CURRENCY_SYMBOLS[c]}.`,
  amountZero: 'Enter an amount above zero.',
  aboveBalance: (max: string) => `That's more than the ${max} left on this sale.`,
  dateUnreadable: 'Enter the date you sent it.',
  dateFuture: 'Pick today or an earlier date.',
  dateTooOld: `Pick a date in the last ${NOTICE_DAYS_BACK} days.`,
  referenceTooLong: `Keep the bank reference to ${NOTICE_REFERENCE_MAX} characters or fewer.`,
  referenceHidden: 'Remove tabs or other hidden characters from the bank reference.',
  referenceCharacters: 'Use only letters, numbers, spaces and . / _ - in the bank reference.',
  tooManyWaiting: (company: string) =>
    `${company} hasn't checked your last ${MAX_WAITING_NOTICES} transfers yet. Please wait for them to check, or contact them.`,
  /** The page's 429 for "I've sent it". */
  tooManyPresses:
    "Too many tries. Try again in an hour. If you've sent the money, don't send it again.",
  /** To the buyer after "Not in the bank". */
  notSeenSubject: (organization: string, company: string) =>
    `${organization}: ${company} hasn't seen your transfer yet`,
  notSeenHeading: "We haven't seen your transfer yet",
  notSeen: (first: string, company: string, amount: string, sentOn: string) =>
    `Hello ${first}, ${company} hasn't seen your transfer of ${amount} from ${dueDateText(sentOn)} yet.`,
  notSeenReason: (reason: NotSeenReason) => NOT_SEEN_REASON_WORDS[reason].buyer,
  notSeenNext: (company: string) =>
    `If you've sent it, check with your bank, then send ${company} your bank's receipt.`,
  /** To Finance. */
  financeSubject: (organization: string, sale: string) =>
    `${organization}: a transfer to check for ${sale}`,
  financeHeading: 'A buyer says they sent a transfer',
  finance: (sale: string, unit: string, amount: string, company: string, sentOn: string) =>
    `The buyer on ${sale} (${unit}) says they sent ${amount} to ${company} on ${dueDateText(sentOn)}.`,
  financeNext:
    'Check the bank account. Record the receipt when you see the money, or mark it not in the bank.',
  financeButton: 'Open transfers to check',
  /** Finance's home: "2 transfers to check". */
  homeItem: (n: number) => (n === 1 ? '1 transfer to check' : `${n} transfers to check`),
  /** Home, when a sale's buyer can tell us no more until Finance checks. */
  homeFull: (n: number) =>
    n === 1 ? "1 buyer can't tell you about more" : `${n} buyers can't tell you about more`,
} as const

const amount = z.string().regex(/^\d{1,12}\.\d{2}$/)

export const listTransferNoticesInput = paginationInput.extend({
  /** The company (location filter); intersected with the member's companies. */
  entityId: id.optional(),
  status: transferNoticeStatus.default('waiting'),
  /** The notices on one sale (the receipt sheet, the sale page). */
  subscriptionId: id.optional(),
})

export const transferNoticeRow = z.object({
  id,
  company: z.object({ id, name: z.string() }),
  subscription: z.object({
    id,
    /** "SUB-0142". */
    number: z.string(),
    unitNumber: z.string(),
    projectName: z.string(),
    buyerName: z.string(),
  }),
  amount,
  currency,
  sentOn: isoDate,
  /** As the buyer typed it: B4 shows it as plain text, never a link. */
  bankReference: z.string().nullable(),
  status: transferNoticeStatus,
  createdAt: z.iso.datetime(),
  /** Waiting longer than `NOTICE_STALE_DAYS` (B4: amber). */
  stale: z.boolean(),
  receipt: z.object({ id, number: z.string() }).nullable(),
  /** "Not in the bank": the reason the buyer was given, and Finance's own note (never emailed). */
  reason: notSeenReason.nullable(),
  note: z.string().nullable(),
  /** The page's bank details changed between the buyer seeing them and pressing: check `shown`. */
  shownChanged: z.boolean(),
  /** The buyer attached their bank's receipt and it isn't deleted yet (`payments.transferProof`). */
  hasFile: z.boolean(),
  closedBy: z.string().nullable(),
  closedAt: z.iso.datetime().nullable(),
})
export type TransferNoticeRow = z.infer<typeof transferNoticeRow>

export const transferNoticeList = paginated(transferNoticeRow)
export type TransferNoticeList = z.infer<typeof transferNoticeList>

export const transferNoticeById = z.strictObject({ id })

/** The item: the row and the exact bank details the page showed the buyer. */
export const transferNoticeItem = transferNoticeRow.extend({
  shown: z.object({
    currency,
    accounts: z.array(
      z.object({ bankName: z.string(), accountName: z.string(), accountNumber: z.string() }),
    ),
    firstShownAt: z.iso.datetime(),
  }),
})
export type TransferNoticeItem = z.infer<typeof transferNoticeItem>

/** No link, email address or long number in Finance's note: it is for Finance only. */
const NOTE_REFUSES = /(https?:\/\/|www\.|@|\d{10,})/i

export const closeTransferNoticeInput = z.strictObject({
  id,
  reason: notSeenReason,
  note: z
    .string()
    .trim()
    .min(NOT_SEEN_NOTE_MIN, { message: 'Say what you checked, in a few words' })
    .max(NOT_SEEN_NOTE_MAX, { message: `Keep it under ${NOT_SEEN_NOTE_MAX} characters` })
    .refine((v) => !hasHiddenCharactersInText(v), {
      message: 'Remove hidden characters, like tabs',
    })
    // Spaces and dashes out first, so "0123 456 789" is a number too.
    .refine((v) => !NOTE_REFUSES.test(v) && !NOTE_REFUSES.test(v.replace(/[\s-]/g, '')), {
      message: 'Leave out links, email addresses and account numbers',
    })
    .nullish(),
})
export type CloseTransferNoticeInput = z.infer<typeof closeTransferNoticeInput>
