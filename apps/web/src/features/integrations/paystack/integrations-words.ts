import {
  PAYSTACK_DVA_UNAVAILABLE_MESSAGE,
  type PaystackCompanyCard,
  type PaystackMode,
  type PreparePaystackOutput,
} from '@vento/shared'
import type { StatusTone } from '@vento/ui/components/status-badge'
import { formatDate } from '@vento/ui/lib/format'

// Settings → Integrations' own words (Finance slice 11 plan §7). The API's words (refusals, the
// key test, failure reasons) come from `@vento/shared`'s paystack-words; "company", never
// "entity" (decision 0018). Kept pure, so they're tested without rendering.

export const INTEGRATIONS_COPY = {
  title: 'Integrations',
  description:
    'Services Vento Real Estate connects to. Keys are stored encrypted; you only ever see the last 4 characters.',
  paystack: 'Paystack',
  paystackWhat: 'Card and transfer payments from buyers',
  loadError: "Integrations couldn't load. Check your connection and try again.",
  noCompany: "You don't have access to any company's settings here.",
  connect: 'Connect Paystack',
  connectAgain: 'Connect again',
  changeKeys: 'Change keys',
  changeSettlement: 'Change settlement account',
  disconnect: 'Disconnect',
  cancelRequest: 'Cancel request',
  copy: 'Copy',
  copied: 'Copied',
  copyFailed: "Couldn't copy. Select the text and copy it.",
  webhookCopied: 'Webhook address copied',
  accountCopied: 'Account number copied',
  show: 'Show',
  tryAgain: 'Try again',
  notConnected: 'Not connected',
  addBankAccount: 'Add bank account',
  seeRequest: 'See the request',
  disconnectedKeep: 'Accounts buyers already have keep working.',
  nothingToConnect: 'Every company you can change already has Paystack.',
  keyHelp: 'Paystack → Settings → API Keys & Webhooks. Starts with sk_live_ or sk_test_.',
  testing: 'Checking with Paystack…',
  test: 'Test connection',
  send: 'Send for approval',
  useAnotherKey: 'Use a different key',
  sent: 'Sent for approval',
  offline: "You're offline. Connect to test the key.",
} as const

/** Change settlement account's own lines. */
export const SETTLEMENT_COPY = {
  waiting: 'A change for this company is already waiting for approval.',
  unchanged: 'This is the current account. Choose another.',
} as const

export type CardState = 'none' | 'waiting' | 'live' | 'disconnected'

/** What the card shows: a live connection, a request waiting, an ended one, or nothing yet. */
export function cardState(card: PaystackCompanyCard): CardState {
  if (card.connection?.status === 'live') return 'live'
  if (card.pending?.request) return 'waiting'
  if (card.connection?.status === 'disconnected') return 'disconnected'
  return 'none'
}

/** The badge beside "Paystack": never colour alone, the word says it. */
export function stateBadge(card: PaystackCompanyCard): { tone: StatusTone; label: string } {
  switch (cardState(card)) {
    case 'live':
      if (card.connection?.flag) return { tone: 'rose', label: 'Needs attention' }
      // Vento Real Estate's console paused it (B6): connected, but taking no new payments.
      return card.paused
        ? { tone: 'amber', label: 'Paused' }
        : { tone: 'emerald', label: 'Connected' }
    case 'waiting':
      return { tone: 'amber', label: 'Waiting for approval' }
    case 'disconnected':
      return { tone: 'slate', label: 'Disconnected' }
    default:
      return { tone: 'slate', label: INTEGRATIONS_COPY.notConnected }
  }
}

const modeWord = (mode: PaystackMode) => (mode === 'live' ? 'Live' : 'Test')

/** "Live · key ••••a91c". */
export const modeText = (mode: PaystackMode, last4: string) =>
  `${modeWord(mode)} · key ••••${last4}`

/** "Key ••••a91c": beside a *Test* badge, which already says the mode. */
export const keyText = (last4: string) => `Key ••••${last4}`

/** "Add Victoria Gardens Dev. Ltd's naira bank account first. Paystack pays out into it." */
export const noBankText = (company: string) =>
  `Add ${company}'s naira bank account first. Paystack pays out into it.`

/** Paystack's own words, quieter, after the product's (plan §2 rule 3). */
export const paystackSaid = (dva: { status: string; message: string | null }) =>
  dva.status === 'unavailable' && dva.message ? `Paystack said: ${dva.message}` : null

/** "Waiting for approval by Olumide Bankole". */
export const waitingText = (waitingFor: string) =>
  waitingFor ? `Waiting for approval by ${waitingFor}` : 'Waiting for approval'

/** A local copy's address, which Paystack can't reach (the server says so once connected). */
export const isLocalAddress = (url: string) =>
  /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url)

/** Where Paystack's dashboard takes the address, for the key's mode. */
export const webhookHelp = (mode: PaystackMode) =>
  `Paste this into Paystack → Settings → API Keys & Webhooks → ${modeWord(mode)} Webhook URL.`

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

/** "just now", "2 min ago", "3 h ago", then "25 Nov 2026" (as the inbox says it). */
export function ageText(iso: string, now = new Date()): string {
  const ms = Math.max(0, now.getTime() - new Date(iso).getTime())
  if (ms < MINUTE_MS) return 'just now'
  if (ms < HOUR_MS) return `${Math.floor(ms / MINUTE_MS)} min ago`
  if (ms < DAY_MS) return `${Math.floor(ms / HOUR_MS)} h ago`
  return formatDate(iso)
}

type Connection = NonNullable<PaystackCompanyCard['connection']>

/**
 * *Webhooks*: "Last event 2 min ago" or "No events yet"; quiet for a day while buyers have
 * accounts, it says so (rose), since money paid in may not be reaching Vento Real Estate.
 */
export function webhookText(c: Connection, now = new Date()): { text: string; quiet: boolean } {
  const since = c.lastEventAt ?? c.connectedAt
  const quiet =
    c.virtualAccounts.active > 0 &&
    since !== null &&
    now.getTime() - new Date(since).getTime() > DAY_MS
  if (quiet) {
    return {
      text: 'No events from Paystack in 24 hours. Check the webhook address in Paystack.',
      quiet,
    }
  }
  return {
    text: c.lastEventAt ? `Last event ${ageText(c.lastEventAt, now)}` : 'No events yet',
    quiet,
  }
}

const buyers = (n: number) => (n === 1 ? '1 buyer' : `${n} buyers`)

/**
 * *Buyers' accounts*: "Giving buyers their own accounts · 140 of 212", "210 of 212 have their own
 * account", the unavailable words, or none needed yet. `attention` is the failed count.
 */
export function buyersText(c: Connection): { text: string; attention: string | null } {
  if (c.dva.status === 'unavailable') {
    return { text: PAYSTACK_DVA_UNAVAILABLE_MESSAGE, attention: null }
  }
  const { active, pending, failed, needed } = c.virtualAccounts
  const attention = failed > 0 ? `${failed} need${failed === 1 ? 's' : ''} attention` : null
  if (pending > 0) {
    return { text: `Giving buyers their own accounts · ${active} of ${needed}`, attention }
  }
  if (needed === 0 && active === 0) {
    return { text: 'No buyers with open naira sales yet', attention }
  }
  return { text: `${active} of ${needed} have their own account`, attention }
}

/** "Disconnected on 3 Jan 2027 by Aisha Bello". */
export function disconnectedText(c: Connection): string {
  const day = c.endedAt ? ` on ${formatDate(c.endedAt)}` : ''
  return `Disconnected${day}${c.endedBy ? ` by ${c.endedBy}` : ''}`
}

/**
 * The test's second line: "Buyers can get their own accounts at Wema Bank. 212 buyers with open
 * naira sales will get one.", or Paystack hasn't turned them on.
 */
export function testBuyersText(out: PreparePaystackOutput): string {
  if (out.dva.status === 'unavailable') return PAYSTACK_DVA_UNAVAILABLE_MESSAGE
  const bank = out.dva.bankName ? ` at ${out.dva.bankName}` : ''
  const n = out.buyersExpected
  const who =
    n === 0
      ? 'No buyer has an open naira sale yet; new buyers get one when they buy.'
      : `${buyers(n)} with open naira sales will get one.`
  return `Buyers can get their own accounts${bank}. ${who}`
}
