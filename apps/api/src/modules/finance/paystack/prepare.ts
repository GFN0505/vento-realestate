import {
  keyInUseMessage,
  keyLast4,
  modeOfKey,
  PAYSTACK_ALREADY_WAITING_MESSAGE,
  PAYSTACK_DEFAULT_DVA_LIMIT,
  PAYSTACK_KEY_REJECTED_MESSAGE,
  PAYSTACK_LIVE_KEYS_OFF_MESSAGE,
  PAYSTACK_STALE_MESSAGE,
  PAYSTACK_UNAVAILABLE_MESSAGE,
  type PaystackMode,
  type PreparePaystackOutput,
  type preparePaystackInput,
  SECRET_KEY_MESSAGE,
  SECRET_KEY_PATTERN,
} from '@vento/shared'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { actorOf, type ServiceContext } from '@/access/context'
import { expireOnRead } from '@/approvals/engine'
import type { DbOrTx } from '@/db/client'
import type {
  DvaProvider,
  GatewayFailure,
  GatewayResult,
  PaystackGateway,
} from '@/integrations/paystack/gateway'
import { cutMessage } from '@/integrations/paystack/gateway'
import { badRequest, conflict, isUniqueViolation, providerUnavailable } from '@/lib/errors'
import { recordAudit } from '@/modules/audit/audit.service'
import {
  integrationSecretHash,
  integrationSecretHashWith,
  sealIntegrationSecretWith,
} from '@/pii/integration-secrets'
import { activeDataKey } from '@/pii/keyring'
import { lockKycIds } from '@/pii/rotation'
import {
  buyersNeeding,
  type ConnectionRow,
  lockConnections,
  type PaystackServiceDeps,
  paystackCompany,
  previousOf,
  settlementAccount,
} from './connections'
import { cancelPending } from './discard'
import {
  type AccountProbe,
  accountProbeOf,
  canRead,
  otherAccountsOf,
  sameAccountOf,
} from './same-account'

// **Test connection** (Finance slice 11 plan §2 rule 3, §5 "prepare.ts"; decision 0087). A key is
// checked with Paystack before anything is stored, and only a key Paystack accepts is sealed onto
// a pending row with what the test found. Paystack is called outside any transaction. Hashing,
// the "already connected" check and sealing happen in one transaction under the KYC-ids lock,
// the lock data-key rotation takes, so a rotation committing in between can't leave this row's
// hash under one data key and another row's under the next (the check would miss a duplicate).
// The key is never logged, audited or returned: only its mode and last 4.

type Input = z.output<typeof preparePaystackInput>

/** In test mode Paystack offers DVAs at `test-bank` (plan §2 rule 3). */
const TEST_BANK = { slug: 'test-bank', bankName: 'Test Bank' }

type DvaFinding = {
  status: 'available' | 'unavailable'
  slug: string | null
  bankName: string | null
  message: string | null
}

/** A failure of the checks: refused key, or Paystack didn't answer. Nothing is stored. */
function refusal(f: GatewayFailure): Error {
  if (f.kind === 'rejected') return conflict('key_rejected', PAYSTACK_KEY_REJECTED_MESSAGE)
  return providerUnavailable(PAYSTACK_UNAVAILABLE_MESSAGE)
}

/**
 * `GET /balance` and `GET /dedicated_account/available_providers` together decide whether the
 * key works. A 401 from either says it's wrong. A refused or 404 balance (a business without
 * transfers may get one: *unverified*) counts as accepted only when the providers call answered
 * 2xx with the same key, so some call positively proved it; with neither 2xx, nothing did, and
 * the answer is "Paystack didn't answer". 429, 5xx and timeouts: try again.
 */
function keyChecked(
  r: GatewayResult<{ currencies: string[] }>,
  providers: GatewayResult<DvaProvider[]>,
): GatewayFailure | null {
  if (r.ok) return null
  if (!providers.ok && providers.kind === 'rejected') return providers
  if ((r.kind === 'refused' || r.kind === 'not_found') && providers.ok) return null
  if (r.kind === 'rejected') return r
  return { ok: false, kind: 'unavailable', status: r.status, message: r.message }
}

/**
 * `GET /dedicated_account/available_providers`. A 401 refuses the key; 429, 5xx and timeouts ask
 * to try again (a departure from plan §2 rule 3, which marked them unavailable: a passing outage
 * shouldn't switch virtual accounts off for the connection). Any other refusal, or no provider,
 * means Paystack hasn't turned DVAs on for the business (*unverified*: the error Paystack sends
 * then isn't documented), kept with its words.
 */
function dvaOf(r: GatewayResult<DvaProvider[]>, mode: PaystackMode): DvaFinding | GatewayFailure {
  if (!r.ok) {
    if (r.kind === 'rejected' || r.kind === 'limited' || r.kind === 'unavailable') return r
    return { status: 'unavailable', slug: null, bankName: null, message: cutMessage(r.message) }
  }
  if (mode === 'test') {
    const listed = r.data.find((p) => p.slug === TEST_BANK.slug)
    return {
      status: 'available',
      slug: TEST_BANK.slug,
      bankName: listed?.bankName ?? TEST_BANK.bankName,
      message: null,
    }
  }
  const first = r.data[0]
  if (!first) return { status: 'unavailable', slug: null, bankName: null, message: null }
  return { status: 'available', slug: first.slug, bankName: first.bankName, message: null }
}

const isFailure = (x: DvaFinding | GatewayFailure): x is GatewayFailure =>
  'ok' in x && x.ok === false

/** More buyers than Paystack's documented default of 1,000 virtual accounts a business. */
export function overDvaLimit(buyers: number): boolean {
  return buyers > PAYSTACK_DEFAULT_DVA_LIMIT
}

/**
 * The company that already has this key, if any (one Paystack account each): pending or live
 * anywhere, or kept on another company's replaced or disconnected connection, whose key still
 * verifies that company's webhooks. The same company may connect its own old key again. A
 * different key of the same Paystack account is caught by the account probe (`sharedWith`).
 */
async function keyInUse(
  tx: DbOrTx,
  organizationId: string,
  entityId: string,
  hash: Buffer,
  exceptId: string | null,
): Promise<{ entity_id: string; name: string } | null> {
  const result = await tx.execute<{ entity_id: string; name: string }>(sql`
    select c.entity_id, e.name from paystack_connections c
    join entities e on e.organization_id = c.organization_id and e.id = c.entity_id
    where c.organization_id = ${organizationId} and c.secret_key_hash = ${hash}
      and (c.status in ('pending', 'live')
        or (c.status in ('replaced', 'disconnected') and c.entity_id <> ${entityId}))
      ${exceptId ? sql`and c.id <> ${exceptId}` : sql``}
    order by (c.status in ('pending', 'live')) desc
    limit 1`)
  return result.rows[0] ?? null
}

function refuseInUse(hit: { entity_id: string; name: string } | null, entityId: string): void {
  if (hit) throw conflict('key_in_use', keyInUseMessage(hit.name, hit.entity_id === entityId))
}

const unsentOf = (rows: readonly ConnectionRow[]) =>
  rows.find((r) => r.status === 'pending' && r.approval_request_id === null) ?? null

function refuseWaiting(rows: readonly ConnectionRow[]): void {
  const waiting = rows.find((r) => r.status === 'pending' && r.approval_request_id !== null)
  if (waiting?.approval_request_id) {
    throw conflict('already_pending', PAYSTACK_ALREADY_WAITING_MESSAGE, {
      requestId: waiting.approval_request_id,
    })
  }
}

/**
 * A different key of the same Paystack account in another company (decision 0087: one Paystack
 * account per company): the new key reads that company's buyers' accounts or customers. Asked
 * one company at a time, after the key is known to work. With no buyer's account anywhere else
 * to read, nothing can tell, and the keyed hash stays the only check (*unverified*: Paystack has
 * no "which business is this key" call).
 */
async function sharedWith(
  gateway: PaystackGateway,
  others: readonly { entityId: string; name: string; probe: AccountProbe }[],
): Promise<{ entityId: string; name: string } | null> {
  for (const other of others) {
    const read = await canRead(gateway, other.probe)
    if (read === true) return other
    if (read !== false) throw refusal(read)
  }
  return null
}

/** What the key's Paystack account answered: the key works, DVAs, same account or not. */
async function tested(
  gateway: PaystackGateway,
  mode: PaystackMode,
  previous: ConnectionRow | null,
  probe: AccountProbe | null,
  others: readonly { entityId: string; name: string; probe: AccountProbe }[],
) {
  const [check, providers, same] = await Promise.all([
    gateway.checkKey(),
    gateway.providers(),
    previous ? sameAccountOf(gateway, previous, mode, probe) : Promise.resolve(null),
  ])
  const failed = keyChecked(check, providers)
  if (failed) throw refusal(failed)
  const dva = dvaOf(providers, mode)
  if (isFailure(dva)) throw refusal(dva)
  if (same && !same.ok) throw refusal(same.failure)
  const shared = await sharedWith(gateway, others)
  if (shared) throw conflict('key_in_use', keyInUseMessage(shared.name, false))
  return { dva, sameAccount: same ? same.same : null }
}

/** `paystack.prepare`. See the contract for its refusals. */
export async function preparePaystack(
  ctx: ServiceContext,
  input: Input,
  deps: PaystackServiceDeps,
): Promise<PreparePaystackOutput> {
  const org = ctx.organizationId
  const company = await paystackCompany(ctx.db, ctx, input.entityId, { write: true })
  const key = input.secretKey.trim()
  const mode = modeOfKey(key)
  if (!SECRET_KEY_PATTERN.test(key) || !mode) throw badRequest('key_format', SECRET_KEY_MESSAGE)
  if (mode === 'live' && !deps.liveKeys) {
    throw badRequest('live_keys_off', PAYSTACK_LIVE_KEYS_OFF_MESSAGE)
  }
  await settlementAccount(ctx.db, org, company.id, input.settlementAccountId)
  // An unswept request past its 7 days releases its row first (cancelled, key wiped), so it
  // isn't read as still waiting. Its own transaction: an expired request releases (and locks)
  // its row, which must not come before the KYC-ids lock below (rotation takes that lock, then
  // the rows).
  await expireOnRead(ctx.db, org)
  // Early answers, before Paystack is asked; each is decided again under the locks below.
  const seen = await lockFree(ctx.db, org, company.id)
  refuseWaiting(seen)
  refuseInUse(
    await keyInUse(
      ctx.db,
      org,
      company.id,
      await integrationSecretHash(ctx.db, org, key),
      unsentOf(seen)?.id ?? null,
    ),
    company.id,
  )
  const previous = previousOf(seen)
  const probe = previous
    ? await accountProbeOf(ctx.db, org, company.id, previous.account_ref)
    : null
  const others = await otherAccountsOf(ctx.db, org, company.id)
  const found = await tested(
    deps.transport.bind(key, { organizationId: org }),
    mode,
    previous,
    probe,
    others,
  )
  const buyersExpected = (await buyersNeeding(ctx.db, org, [company.id])).get(company.id) ?? 0

  try {
    return await ctx.db.transaction(async (tx) => {
      await lockKycIds(tx, org)
      await settlementAccount(tx, org, company.id, input.settlementAccountId, { lock: true })
      const rows = await lockConnections(tx, org, company.id)
      refuseWaiting(rows)
      // A connection decided meanwhile changes what "same account" was compared with.
      if ((previousOf(rows)?.id ?? null) !== (previous?.id ?? null)) {
        throw conflict('stale', PAYSTACK_STALE_MESSAGE)
      }
      const dataKey = await activeDataKey(tx, org)
      const hash = integrationSecretHashWith(dataKey.key, key)
      const unsent = unsentOf(rows)
      refuseInUse(await keyInUse(tx, org, company.id, hash, unsent?.id ?? null), company.id)
      if (unsent) await cancelPending(tx, org, unsent, actorOf(ctx), 'tested_again')
      // The id first (still made by Postgres, decision 0012), so the key is sealed with it.
      const made = await tx.execute<{ id: string }>(sql`select uuidv7() as id`)
      const id = made.rows[0]?.id
      if (!id) throw new Error('uuidv7() returned nothing')
      const sealed = sealIntegrationSecretWith(
        dataKey,
        { organizationId: org, connectionId: id, field: 'secret_key' },
        key,
      )
      const accountRef = found.sameAccount && previous ? previous.account_ref : id
      const last4 = keyLast4(key)
      await tx.execute(sql`
        insert into paystack_connections (id, organization_id, entity_id, mode,
          secret_key_ciphertext, secret_key_key_id, secret_key_last4, secret_key_hash,
          settlement_account_id, account_ref, dva_status, dva_bank_slug, dva_bank_name,
          dva_unavailable_message, same_account, buyers_expected, prepared_by_user_id)
        values (${id}, ${org}, ${company.id}, ${mode}, ${sealed.ciphertext}, ${sealed.keyId},
          ${last4}, ${hash}, ${input.settlementAccountId}, ${accountRef}, ${found.dva.status},
          ${found.dva.slug}, ${found.dva.bankName}, ${found.dva.message}, ${found.sameAccount},
          ${buyersExpected}, ${ctx.user.id})`)
      await recordAudit(tx, {
        organizationId: org,
        action: 'finance.paystack.tested',
        actor: actorOf(ctx),
        target: { type: 'entity', id: company.id, label: company.name },
        metadata: {
          entityId: company.id,
          connectionId: id,
          mode,
          keyLast4: last4,
          dva: found.dva.status,
          sameAccount: found.sameAccount,
        },
      })
      return {
        pendingId: id,
        mode,
        keyLast4: last4,
        dva: {
          status: found.dva.status,
          bankName: found.dva.bankName,
          message: found.dva.message,
        },
        sameAccount: found.sameAccount,
        buyersExpected,
        overLimit: overDvaLimit(buyersExpected),
      }
    })
  } catch (error) {
    // Two companies racing with one key: the partial unique index decides.
    if (isUniqueViolation(error, 'paystack_connections_key_unique')) {
      throw conflict('key_in_use', keyInUseMessage('another company', false))
    }
    throw error
  }
}

/** The company's connections without a lock, for the early answers. */
async function lockFree(db: DbOrTx, organizationId: string, entityId: string) {
  const result = await db.execute<ConnectionRow>(sql`
    select id, entity_id, status::text as status, mode::text as mode, secret_key_last4,
      settlement_account_id, gateway_account_id, account_ref, dva_status, dva_bank_slug,
      dva_bank_name, dva_unavailable_message, same_account, buyers_expected, approval_request_id,
      prepared_by_user_id, requested_by_user_id, version, created_at::text as created_at
    from paystack_connections
    where organization_id = ${organizationId} and entity_id = ${entityId}
    order by created_at desc, id desc`)
  return result.rows
}
