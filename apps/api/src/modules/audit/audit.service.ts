import type { AuditAction } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { type ChunkOptions, eachChunk } from '@/db/bulk'
import type { DbOrTx } from '@/db/client'
import { auditEvents, members } from '@/db/schema'
import { logger } from '@/lib/logger'
import { requestScope } from '@/lib/request-scope'
import { recordStaffAccountEvent } from '@/platform/staff-account-events'

export type AuditActor = { userId: string | null; name: string }

export type AuditTarget = { type: string; id?: string | null; label?: string | null }

export type AuditInput = {
  organizationId: string
  action: AuditAction
  actor: AuditActor
  target: AuditTarget
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  metadata?: Record<string, unknown> | null
  /** When it happened, if not now: only the demo seed backdates events. */
  at?: Date
  /**
   * Leave out the request's masked IP and browser (the public application form, Sales slice 4):
   * a stranger's device details are personal data the trail doesn't need. The request id stays.
   */
  withoutClient?: true
}

// `api_key` / `private_key` (and camel case) too: integration secrets (decision 0061).
const SECRET_KEY = /password|secret|token|code|backup|api_?key|private_?key/i

/**
 * A provider key in any value, at any depth, whatever its key is called (decision 0061):
 * Paystack's `sk_test_` / `sk_live_` secret keys and `pk_…` public keys.
 */
const PROVIDER_KEY_VALUE = /(?:^|[^A-Za-z0-9])(?:sk|pk)_(?:test|live)_/

const holdsProviderKey = (value: unknown) =>
  typeof value === 'string' && PROVIDER_KEY_VALUE.test(value)

/**
 * Personal ID numbers (decision 0041): KYC services write only markers, and this is the
 * backstop. A key is read without case or separators ("ID_NUMBER", "id-number", "idNumber" are one
 * key), and short words like `nin` or `id no` are matched as words, so "planning" or "remaining"
 * stay. An ID-like key keeps only the markers "Added", "Changed" or "Removed"; any other value is
 * dropped with the key.
 */
const ID_FRAGMENTS = [
  'idnumber',
  'identitynumber',
  'nationalid',
  'documentnumber',
  'passport',
  'licence',
  'license',
  'ciphertext',
  // A vendor's tax ID (decision 0081): taxId, tax_id, taxIdLast4 and anything under them.
  'taxid',
]
const ID_WORDS = new Set(['nin', 'nins', 'bvn'])
const MARKERS = new Set(['Added', 'Changed', 'Removed'])

/** "directorNIN" → ["director", "nin"]; "ID_NUMBER" → ["id", "number"]. */
const wordsOf = (key: string) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean)

export function isIdKey(key: string): boolean {
  const flat = key.replace(/[^a-z]/gi, '').toLowerCase()
  if (ID_FRAGMENTS.some((f) => flat.includes(f))) return true
  const words = wordsOf(key)
  return words.some(
    (w, i) => ID_WORDS.has(w) || (w === 'id' && ['no', 'num', 'nr'].includes(words[i + 1] ?? '')),
  )
}

/** Whether `redact` drops this key and its value. */
export function isRedactedKey(key: string, value?: unknown): boolean {
  if (SECRET_KEY.test(key) || holdsProviderKey(value)) return true
  return isIdKey(key) && !(typeof value === 'string' && MARKERS.has(value))
}

/**
 * Drops any key that could hold a secret or a personal ID number, at any depth, so it can never
 * reach the audit trail.
 */
export function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter((v) => !holdsProviderKey(v)).map(redact)
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key, v]) => !isRedactedKey(key, v))
        .map(([key, v]) => [key, redact(v)]),
    )
  }
  return value
}

const PROVIDER_KEY_TEXT = /(?<![A-Za-z0-9])(sk|pk)_(test|live)_[A-Za-z0-9]+/g

/** Free text (a record's label, a person's name) with any provider key masked. */
const scrubKeys = (text: string): string => text.replace(PROVIDER_KEY_TEXT, '••••')

function row(input: AuditInput) {
  const scope = requestScope()
  return {
    organizationId: input.organizationId,
    actorUserId: input.actor.userId,
    actorName: scrubKeys(input.actor.name),
    action: input.action,
    targetType: input.target.type,
    targetId: input.target.id ?? null,
    targetLabel: input.target.label == null ? null : scrubKeys(input.target.label),
    before: input.before ? redact(input.before) : null,
    after: input.after ? redact(input.after) : null,
    metadata: input.metadata ? redact(input.metadata) : null,
    requestId: scope.requestId,
    ipMasked: input.withoutClient ? null : scope.ipMasked,
    userAgentSummary: input.withoutClient ? null : scope.userAgentSummary,
    ...(input.at && { createdAt: input.at, updatedAt: input.at }),
  }
}

/** Writes one event. Call it inside the same transaction as the change it records. */
export async function recordAudit(db: DbOrTx, input: AuditInput): Promise<void> {
  await db.insert(auditEvents).values(row(input))
}

/** Writes several events in one statement (an import creating many materials). */
export async function recordAudits(
  db: DbOrTx,
  inputs: readonly AuditInput[],
  chunk: ChunkOptions = {},
): Promise<void> {
  // In chunks: an import's events can bind more than Postgres' 65,535 parameters at once.
  await eachChunk(inputs.map(row), (batch) => db.insert(auditEvents).values(batch), chunk)
}

/**
 * Events about a person's account (sign-ins, lockouts, password and two-step changes) are
 * written once per organization they're an active member of, so each one's owners see them.
 * Before they belong to any organization, only a log line is kept, with no personal data;
 * a staff account's events go to the platform trail instead.
 */
export async function recordAccountEvent(
  db: DbOrTx,
  input: Omit<AuditInput, 'organizationId' | 'target'> & {
    userId: string
    target?: AuditTarget
  },
): Promise<number> {
  const memberships = await db
    .select({ organizationId: members.organizationId })
    .from(members)
    .where(and(eq(members.userId, input.userId), eq(members.status, 'active')))
  const organizationIds = memberships.map((m) => m.organizationId)
  if (organizationIds.length === 0) {
    // A staff account has no organization trail: its events go to the platform trail.
    if (await recordStaffAccountEvent(db, input)) return 1
    logger.info('Account event before any organization', {
      action: input.action,
      requestId: requestScope().requestId,
    })
    return 0
  }
  const target = input.target ?? { type: 'user', id: input.userId }
  await db
    .insert(auditEvents)
    .values(organizationIds.map((organizationId) => row({ ...input, organizationId, target })))
  return organizationIds.length
}
