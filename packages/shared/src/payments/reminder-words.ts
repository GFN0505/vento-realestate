import { z } from 'zod'
import { currency, id, isoDate } from '../common/schemas'
import { PAYSTACK_PROCESSOR_NOTICE_LINE, virtualPayLine } from '../paystack/paystack-words'
import { bankFirstPayLines } from './pay-words'
import { dueDateText, moneyText } from './words'

// What a reminder says (payments slice 4, Sales slice 7 plan §4): the same words for automatic
// and manual reminders, the email and the preview. `ReminderFacts` is what a reminder stored
// (rows, amounts, due dates, the account shown); never the buyer's email, phone or name, which
// are read again when the message is drawn. Reminders never shame (ux-writing rule 9), and never
// say why a payment is waiting (tipping-off): held cash already counts as paid on its rows.

export const REMINDER_FACTS_VERSION = 1

/** A positive amount with kobo or cents, as stored ("2479167.00"). */
const moneyAmount = z.string().regex(/^\d{1,12}\.\d{2}$/)

/** One row the message names: what is still owed on it. */
export const reminderFactRow = z.strictObject({
  id,
  /** The schedule row's label: "Deposit", "Instalment 3", "Legal fee". */
  label: z.string(),
  dueOn: isoDate,
  owing: moneyAmount,
  status: z.enum(['overdue', 'due']),
})
export type ReminderFactRow = z.infer<typeof reminderFactRow>

export const reminderFacts = z.strictObject({
  version: z.literal(REMINDER_FACTS_VERSION),
  /** `overdue` when any row is overdue; else `due_today` when one is due today; else `before_due`. */
  wording: z.enum(['before_due', 'due_today', 'overdue']),
  subscriptionNumber: z.string(),
  unitNumber: z.string(),
  projectName: z.string(),
  /** The selling company (the account holder's company, on the pay line). */
  companyName: z.string(),
  currency,
  /** Overdue rows first (oldest first), then rows coming due (soonest first). */
  rows: z.array(reminderFactRow).min(1),
  /** Σ owing over the overdue rows and the oldest due date, or null before anything is overdue. */
  overdue: z.strictObject({ amount: moneyAmount, since: isoDate }).nullable(),
  /** The account the buyer is told to pay into (the company's first in the plan's currency). */
  account: z
    .strictObject({
      bankName: z.string(),
      accountNumber: z.string(),
      accountName: z.string(),
      /** Finance slice 11 (decision 0088): the buyer's own virtual account. Absent before it. */
      virtual: z.boolean().optional(),
    })
    .nullable(),
  /** "SUB-0142". */
  narration: z.string(),
  /**
   * Finance slice 12 (decision 0090): the reminder offered the sale's card payment link. Only the
   * fact is stored: the link's address holds its token, a credential, so it is read from the
   * sale's link when the email is drawn (and on a retry), never kept in the reminder.
   */
  payLink: z.literal(true).optional(),
  /**
   * Three ways to get paid B2: the link opens the payment page (bank account first, card among the
   * other ways), so the reminder says "Or pay online". Absent before, which read "Or pay by card".
   */
  payPage: z.literal(true).optional(),
  /**
   * Three ways to get paid (B1, decision 0091): the payment reference ("SUB0142G"), the one amount
   * to send, and the buyer's own account, said after the bank account ("Or use your own account
   * for payments"). From B1 `account` is always the company's bank account. Absent on reminders
   * stored before, which read as they were sent.
   */
  reference: z.string().optional(),
  amountToSend: moneyAmount.optional(),
  own: z
    .strictObject({ bankName: z.string(), accountNumber: z.string(), accountName: z.string() })
    .optional(),
  /**
   * Three ways to get paid B3: the buyer told us "I've sent it" in the last 3 days and Finance
   * hadn't checked it when the reminder was made: "Already sent it? You can ignore this." An
   * older notice no longer holds a reminder back (security review S2).
   */
  sentNotice: z.literal(true).optional(),
})
export type ReminderFacts = z.infer<typeof reminderFacts>

export type ReminderMessageInput = {
  facts: ReminderFacts
  buyerName: string
  /** A company buyer is greeted by its full name; a person by their first name. */
  buyerKind: 'individual' | 'company'
  /** The developer's name in the subject ("Adeyemi Homes: …"). */
  organizationName: string
  /** Replies reach the developer (its brand has an email): only then may the message ask for one. */
  replies: boolean
  /** The sale's card payment link, read when the message is drawn (`facts.payLink`). */
  payUrl?: string
}

export type ReminderMessage = { subject: string; lines: string[] }

/** Words a reminder must never use (ux-writing rule 9: reminders never shame or threaten). */
export const BANNED_REMINDER_WORDS: readonly string[] = [
  'default',
  'legal action',
  'blacklist',
  'shame',
  'final warning',
]

/** "Instalment 3" → "instalment 3", "Legal fee" → "legal fee"; "CofO fee" stays as written. */
function inSentence(label: string): string {
  const [first = '', second = ''] = label
  return second && second === second.toLowerCase() ? first.toLowerCase() + label.slice(1) : label
}

/** From B1 the bank account first, then the buyer's own; before, as the reminder was sent. */
function payLines(f: ReminderFacts): string[] {
  if (!f.reference) return [payLine(f)]
  return bankFirstPayLines({
    bank: f.account,
    own: f.own ?? null,
    currency: f.currency,
    amount: f.amountToSend ?? null,
    reference: f.reference,
    missing: 'Payment details will follow from our finance team.',
  })
}

/** A reminder stored before B1, word for word. */
function payLine(f: ReminderFacts): string {
  if (!f.account) return 'Payment details will follow from our finance team.'
  const a = f.account
  // The buyer's own account (decision 0088): transfers to it are matched, so no narration.
  if (a.virtual) return `${virtualPayLine(a)} ${PAYSTACK_PROCESSOR_NOTICE_LINE}`
  const to = `${a.bankName} ${a.accountNumber} (${a.accountName}), narration ${f.narration}.`
  return f.currency === 'NGN' ? `Pay to ${to}` : `Pay by foreign transfer to ${to}`
}

/** B3: a fresh waiting "I've sent it" on the sale (plan §3 rule 5). */
export const ALREADY_SENT_LINE = 'Already sent it? You can ignore this.'

/** Finance slice 12 (decision 0090): the sale's card payment link, on reminders that carry one. */
export const payByCardLine = (url: string) => `Or pay by card: ${url}`

/** B2: the link opens the payment page, which works with or without a card. */
export const payOnlineLine = (url: string) => `Or pay online: ${url}`

const linkLine = (f: ReminderFacts, url: string) =>
  f.payPage ? payOnlineLine(url) : payByCardLine(url)

/** "instalment 2 of ₦2,479,167.00". */
const what = (r: ReminderFactRow, f: ReminderFacts) =>
  `${inSentence(r.label)} of ${moneyText(r.owing, f.currency)}`

/** "is due on 14 Feb 2027" / "is due today, 14 Feb 2027". */
const when = (r: ReminderFactRow, today: string) =>
  r.dueOn === today ? `is due today, ${dueDateText(r.dueOn)}` : `is due on ${dueDateText(r.dueOn)}`

/**
 * How a buyer is greeted ("Hello Tunde"): a person by their first name, a company by its full
 * name. Reminders and the new-schedule email share it.
 */
export function greetingName(name: string, kind: 'individual' | 'company'): string {
  const trimmed = name.trim()
  return kind === 'company' ? trimmed : trimmed.split(/\s+/)[0] || name
}

/**
 * The reminder's subject and lines, exactly as the buyer reads them, as at `today` (Lagos: the
 * day the reminder was sent, so a retry the same day says the same).
 */
export function reminderMessage(input: ReminderMessageInput, today: string): ReminderMessage {
  const { facts: f } = input
  const first = greetingName(input.buyerName, input.buyerKind)
  const unit = `Unit ${f.unitNumber}, ${f.projectName}`
  const coming = f.rows.filter((r) => r.status === 'due')
  // A link offered when the reminder was made and still there now.
  const card = f.payLink && input.payUrl ? input.payUrl : null
  const lines: string[] = []
  if (f.overdue) {
    lines.push(
      `Hello ${first}, ${moneyText(f.overdue.amount, f.currency)} for ${unit} is overdue since ${dueDateText(f.overdue.since)}.`,
    )
    for (const r of coming) lines.push(`Also, ${what(r, f)} ${when(r, today)}.`)
    lines.push(...payLines(f))
    if (card) lines.push(linkLine(f, card))
    lines.push(
      input.replies
        ? 'Please pay at your earliest convenience or reply to discuss a plan.'
        : 'Please pay at your earliest convenience.',
    )
  } else {
    const [lead, ...rest] = coming
    if (lead) lines.push(`Hello ${first}, ${what(lead, f)} for ${unit} ${when(lead, today)}.`)
    for (const r of rest) lines.push(`Also, ${what(r, f)} ${when(r, today)}.`)
    lines.push(...payLines(f))
    if (card) lines.push(linkLine(f, card))
  }
  if (f.sentNotice) lines.push(ALREADY_SENT_LINE)
  else if (input.replies) lines.push('Already paid? Reply with the transfer reference.')
  lines.push('Thank you.')
  lines.push('We will never ask you to pay into a new account by email.')
  const subject = f.overdue
    ? `${input.organizationName}: payment reminder for Unit ${f.unitNumber}`
    : `${input.organizationName}: payment due for Unit ${f.unitNumber}`
  return { subject, lines }
}
