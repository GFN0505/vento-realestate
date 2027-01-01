import type { Env } from '@/env'
import { logger } from '@/lib/logger'
import { createDevTransport } from './transports/dev'
import { createMemoryTransport, type MemoryMailer } from './transports/memory'

export type EmailTag =
  | 'verify_email'
  | 'existing_account'
  | 'reset_password'
  | 'invitation'
  | 'security_alert'
  | 'trial_ending'
  | 'platform_notice'
  | 'staff_invitation'
  | 'approval'
  /** Land & title alerts to owners (an encumbrance recorded). */
  | 'land_alert'
  /** Projects alerts to owners (an original budget superseded). */
  | 'projects_alert'
  /** Finance alerts to owners (bank details buyers see added or changed). */
  | 'finance_alert'
  /** A letter of offer to the buyer, in the developer's branding (no Vento mark). */
  | 'sales_letter'
  /** A receipt to the buyer, in the developer's branding (no Vento mark, decision 0045). */
  | 'receipt'
  /** A statement of account to the buyer, in the developer's branding (no Vento mark). */
  | 'statement'
  /** The new schedule (statement attached) to the buyer after a reschedule, no Vento mark. */
  | 'reschedule'
  /** A payment reminder to the buyer, in the developer's branding (no Vento mark). */
  | 'reminder'
  /** Sales alerts to staff (an application link locked after refused submits). */
  | 'sales_alert'
  /** WHT credit notes to a vendor, in the developer's branding (no Vento mark, decision 0045). */
  | 'wht_credit_note'
  /** A vendor told their emailed WHT credit notes are cancelled (decision 0086), same branding. */
  | 'wht_credit_note_cancelled'
  /** A buyer told their "I've sent it" isn't in the bank yet, in the developer's branding (B3). */
  | 'transfer_notice'

/** A file sent with the message (a letter of offer's PDF). */
export type EmailAttachment = { name: string; contentType: string; content: Uint8Array }

export type EmailMessage = {
  to: string
  subject: string
  html: string
  text: string
  tag: EmailTag
  /** Display name instead of the default, e.g. "Vento Homes Ltd via Vento" (invitations). */
  fromName?: string
  /** Replies go to a colleague, not a no-reply box (invitations: the inviter). */
  replyTo?: { name: string; email: string }
  /** Ids only, never personal data: the bounce webhook matches on it. */
  metadata?: { invitationId: string }
  attachments?: EmailAttachment[]
}

/**
 * What happened to one message. `skipped`: not allowed to send it here (staging allow-list).
 * `failed.kind`: `inactive` (the provider suppressed the address), `rejected` (refused the
 * message), `transient` (network or provider error after a retry), `config` (bad credentials).
 */
export type SendResult =
  | { status: 'sent'; messageId: string }
  | { status: 'skipped' }
  | { status: 'failed'; kind: 'inactive' | 'rejected' | 'transient' | 'config'; code?: number }

/** The only way the app sends email. A provider (Postmark) is one new transport. */
export type Mailer = {
  send(message: EmailMessage): Promise<SendResult>
  /** One result per message, in order. A provider may send them in one call. */
  sendBatch(messages: readonly EmailMessage[]): Promise<SendResult[]>
}

/** For transports without a batch call: one message after another; one failure stays one. */
export async function sendEachInTurn(
  send: (message: EmailMessage) => Promise<SendResult>,
  messages: readonly EmailMessage[],
): Promise<SendResult[]> {
  const results: SendResult[] = []
  for (const message of messages) {
    try {
      results.push(await send(message))
    } catch (error) {
      logger.error('Email transport threw', {
        tag: message.tag,
        error: error instanceof Error ? error.message : String(error),
      })
      results.push({ status: 'failed', kind: 'transient' })
    }
  }
  return results
}

/** One header line: CR, LF and other control characters become a space (no header injection). */
export function headerSafe(value: string): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()
}

/** The message with every header value made one line: names and subjects can hold user text. */
export function withSafeHeaders(message: EmailMessage): EmailMessage {
  return {
    ...message,
    to: headerSafe(message.to),
    subject: headerSafe(message.subject),
    ...(message.fromName !== undefined && { fromName: headerSafe(message.fromName) }),
    ...(message.replyTo && {
      replyTo: { name: headerSafe(message.replyTo.name), email: headerSafe(message.replyTo.email) },
    }),
  }
}

/** Every transport sends through this, so no caller can forget the header check. */
function safeMailer<M extends Mailer>(mailer: M): M {
  const send = mailer.send.bind(mailer)
  const sendBatch = mailer.sendBatch.bind(mailer)
  return Object.assign(mailer, {
    send: (message: EmailMessage) => send(withSafeHeaders(message)),
    sendBatch: (messages: readonly EmailMessage[]) => sendBatch(messages.map(withSafeHeaders)),
  })
}

export function createMailer(
  config: Pick<Env, 'EMAIL_TRANSPORT' | 'EMAIL_DEV_DIR' | 'NODE_ENV'>,
): Mailer | MemoryMailer {
  // No real provider exists yet: refuse to start rather than silently drop security emails.
  if (config.NODE_ENV === 'production') {
    throw new Error(
      'Production needs a real email provider; dev and memory transports only work locally',
    )
  }
  return config.EMAIL_TRANSPORT === 'memory'
    ? safeMailer(createMemoryTransport())
    : safeMailer(createDevTransport(config.EMAIL_DEV_DIR))
}

const thrown: SendResult = { status: 'failed', kind: 'transient' }

/**
 * Sends after the change has committed and never throws: a failed send is logged (tag, kind and
 * code only, never the address) and never undoes the change; the person can ask again. Returns
 * one result per message, in order, for callers that record delivery (invitations).
 */
export async function sendAll(
  mailer: Mailer,
  messages: readonly EmailMessage[],
): Promise<SendResult[]> {
  if (!messages.length) return []
  let results: SendResult[]
  try {
    results = await mailer.sendBatch(messages)
  } catch (error) {
    logger.error('Email send failed', {
      tags: [...new Set(messages.map((m) => m.tag))],
      error: error instanceof Error ? error.message : String(error),
    })
    return messages.map(() => thrown)
  }
  messages.forEach((message, i) => {
    const result = results[i]
    if (result?.status === 'failed') {
      logger.error('Email send failed', {
        tag: message.tag,
        kind: result.kind,
        ...(result.code !== undefined && { code: result.code }),
      })
    }
  })
  return messages.map((_, i) => results[i] ?? thrown)
}
