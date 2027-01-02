import type { PaystackSwitchScope } from '@vento/shared'
import type { PreviewLine } from '@vento/shared/console'
import { and, eq, sql } from 'drizzle-orm'
import { coversEntitySql } from '@/access/effective-limits'
import { webUrl } from '@/auth/hooks/deps'
import type { DbOrTx } from '@/db/client'
import { qualified } from '@/db/qualified'
import { members, paystackCompanyStops, paystackSwitches, roles, users } from '@/db/schema'
import type { EmailMessage } from '@/email/mailer'
import { paystackPausedEmail } from '@/email/templates/paystack-paused'
import { isUniqueViolation } from '@/lib/errors'
import { formatDate, formatTime } from '@/lib/format'
import { logger } from '@/lib/logger'
import { shownBankAccounts } from '@/modules/payments/payment-instructions'
import {
  type PlatformActor,
  recordOrganizationNotice,
  recordPlatformAudit,
} from '../platform-audit'
import { PlatformError } from '../platform-error'
import { assertExpected, organizationById, staleError } from './common'

// Turning Paystack off from the console (three ways to get paid, plan §9a; B6). Each change runs
// in one transaction: a lock for what it changes, the before-state checked against the preview's
// (`expected`), the row, Vento's activity and, for one company, the organization's own trail and
// its owners' emails (sent by the router after commit). The database keeps the invariants too:
// one row may follow another switch row, one live stop per company. Takes effect at once: every
// gate reads the tables, nothing is cached.

const MAX_OWNER_EMAILS = 50

export type SwitchRow = {
  id: string
  isOn: boolean
  reason: string
  customerMessage: string | null
  changedAt: Date
  byName: string | null
}

/** The scope's newest row (the one nothing follows), or null when it was never changed. */
export async function newestSwitch(
  db: DbOrTx,
  scope: PaystackSwitchScope,
): Promise<SwitchRow | null> {
  const r = await db.execute<{
    id: string
    is_on: boolean
    reason: string
    customer_message: string | null
    created_at: string
    by_name: string | null
  }>(sql`select s.id, s.is_on, s.reason, s.customer_message, s.created_at::text as created_at,
      u.name as by_name
    from paystack_switches s left join users u on u.id = s.changed_by_user_id
    where s.scope = ${scope}::paystack_switch_scope
      and not exists (select 1 from paystack_switches n
        where n.scope = s.scope and n.previous_id = s.id)`)
  const row = r.rows[0]
  return row
    ? {
        id: row.id,
        isOn: row.is_on,
        reason: row.reason,
        customerMessage: row.customer_message,
        changedAt: new Date(row.created_at),
        byName: row.by_name,
      }
    : null
}

/** No row: all Paystack is on, Vento's is off (plan §6 M8). */
export const startsOn = (scope: PaystackSwitchScope) => scope === 'all'

async function connectedCompanies(db: DbOrTx): Promise<number> {
  const r = await db.execute<{
    n: number
  }>(sql`select count(distinct (organization_id, entity_id))::int
    as n from paystack_connections where status = 'live'`)
  return r.rows[0]?.n ?? 0
}

/** Companies connected now with no naira bank account shown to buyers: they'd have no way to pay. */
async function connectedWithoutBank(db: DbOrTx): Promise<number> {
  const r = await db.execute<{ n: number }>(sql`select count(distinct (pc.organization_id,
      pc.entity_id))::int as n
    from paystack_connections pc
    where pc.status = 'live' and not exists (select 1 from collection_accounts ca
      where ca.organization_id = pc.organization_id and ca.entity_id = pc.entity_id
        and ca.currency = 'NGN' and ca.kind = 'bank' and ca.show_on_letters
        and ca.archived_at is null)`)
  return r.rows[0]?.n ?? 0
}

async function liveStops(db: DbOrTx): Promise<number> {
  const r = await db.execute<{ n: number }>(sql`select count(*)::int as n
    from paystack_company_stops where cleared_at is null`)
  return r.rows[0]?.n ?? 0
}

/** "All Paystack" or "Vento's Paystack", in the scope's sentences. */
const SCOPE_NAME: Record<PaystackSwitchScope, string> = {
  all: 'All Paystack',
  vento: "Vento Real Estate's Paystack",
}

function already(scope: PaystackSwitchScope, on: boolean): PlatformError {
  return new PlatformError(`${SCOPE_NAME[scope]} is already ${on ? 'on' : 'off'} for everyone.`)
}

const info = (text: string): PreviewLine => ({ text, tone: 'info' })
const danger = (text: string): PreviewLine => ({ text, tone: 'danger' })
const warning = (text: string): PreviewLine => ({ text, tone: 'warning' })

type SwitchInput = { isOn: boolean; customerMessage?: string }

function messageFor(input: SwitchInput): string | null {
  if (input.isOn) return null
  const words = input.customerMessage?.trim()
  if (!words) throw new PlatformError("Add the words companies' Paystack cards will show.")
  return words
}

export async function previewSwitch(db: DbOrTx, scope: PaystackSwitchScope, input: SwitchInput) {
  const current = await newestSwitch(db, scope)
  const on = current?.isOn ?? startsOn(scope)
  if (on === input.isOn) throw already(scope, on)
  const message = messageFor(input)
  const [connected, stopped, noBank] = await Promise.all([
    connectedCompanies(db),
    liveStops(db),
    input.isOn ? Promise.resolve(0) : connectedWithoutBank(db),
  ])
  const companies = `${connected} ${connected === 1 ? 'company is' : 'companies are'}`
  const lines: PreviewLine[] = input.isOn
    ? [
        info(`Card payments and buyers' own accounts through Paystack start again for everyone.`),
        ...(stopped > 0
          ? [
              warning(
                `${stopped} ${stopped === 1 ? 'company stays' : 'companies stay'} paused until you turn ${stopped === 1 ? 'it' : 'them'} back on.`,
              ),
            ]
          : []),
        info(`${companies} connected to Paystack now.`),
      ]
    : [
        danger(
          `New card payments and new buyer accounts through Paystack stop for every company now. ${companies} connected.`,
        ),
        info(`Their Paystack cards will say: "${message}"`),
        info(
          'Money already on its way is still checked and recorded, and buyers see the bank account instead.',
        ),
        ...(noBank > 0
          ? [
              danger(
                `${noBank} connected ${noBank === 1 ? 'company has' : 'companies have'} no bank account to show, so ${noBank === 1 ? 'its' : 'their'} buyers can't pay until one is added.`,
              ),
            ]
          : []),
        warning(
          "Buyer accounts Paystack already gave still take transfers at Paystack. They're recorded as usual.",
        ),
        warning("Owners aren't emailed. Post a status note."),
      ]
  return { lines, expected: { switchId: current?.id ?? null } }
}

export async function setSwitch(
  db: DbOrTx,
  actor: PlatformActor,
  input: SwitchInput & {
    scope: PaystackSwitchScope
    reason: string
    expected?: { switchId: string | null }
  },
): Promise<string> {
  if (!actor.userId) throw new PlatformError('Only a signed-in super-admin can change this.')
  const changedBy = actor.userId
  const message = messageFor(input)
  const name = SCOPE_NAME[input.scope]
  const done = input.isOn
    ? `${name} is back on for everyone.`
    : `${name} is off for everyone. Money already on its way is still recorded.`
  try {
    await db.transaction(async (tx) => {
      // One change of a scope at a time; the chain's unique key backs it up.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(
        ${`paystack_switches:${input.scope}`}, 0))`)
      const current = await newestSwitch(tx, input.scope)
      await assertExpected(
        tx,
        input.expected,
        { switchId: current?.id ?? null },
        { targetType: 'paystack', targetKey: input.scope },
      )
      const on = current?.isOn ?? startsOn(input.scope)
      if (on === input.isOn) throw already(input.scope, on)
      await tx.insert(paystackSwitches).values({
        scope: input.scope,
        isOn: input.isOn,
        previousId: current?.id ?? null,
        reason: input.reason,
        customerMessage: message,
        changedByUserId: changedBy,
      })
      await recordPlatformAudit(tx, {
        actor,
        action: 'paystack.switch_changed',
        targetType: 'paystack',
        targetKey: input.scope,
        before: { isOn: on },
        after: { isOn: input.isOn, customerMessage: message },
        reason: input.reason,
        done,
      })
    })
  } catch (error) {
    // Another change of the chain got in first (the lock makes this rare): it's stale.
    if (isUniqueViolation(error, 'paystack_switches_follows_once')) {
      throw await staleError(db, { targetType: 'paystack', targetKey: input.scope })
    }
    throw error
  }
  return done
}

// ── One company ─────────────────────────────────────────────────────────────

type Company = { id: string; name: string; organizationName: string }

async function companyOf(db: DbOrTx, organizationId: string, entityId: string): Promise<Company> {
  const org = await organizationById(db, organizationId)
  const r = await db.execute<{ id: string; name: string }>(sql`select id, name from entities
    where organization_id = ${organizationId} and id = ${entityId}`)
  const row = r.rows[0]
  if (!row) throw new PlatformError(`${org.name} has no company with that id.`, 'not_found')
  return { ...row, organizationName: org.name }
}

async function liveStop(db: DbOrTx, organizationId: string, entityId: string) {
  const [row] = await db
    .select({ id: paystackCompanyStops.id })
    .from(paystackCompanyStops)
    .where(
      and(
        eq(paystackCompanyStops.organizationId, organizationId),
        eq(paystackCompanyStops.entityId, entityId),
        sql`${paystackCompanyStops.clearedAt} is null`,
      ),
    )
  return row?.id ?? null
}

async function everyoneOff(db: DbOrTx): Promise<boolean> {
  const current = await newestSwitch(db, 'all')
  return !(current?.isOn ?? startsOn('all'))
}

async function hasLiveConnection(db: DbOrTx, organizationId: string, entityId: string) {
  const r = await db.execute(sql`select 1 from paystack_connections
    where organization_id = ${organizationId} and entity_id = ${entityId} and status = 'live'`)
  return (r.rowCount ?? 0) > 0
}

type CompanyInput = { organizationId: string; entityId: string; customerMessage: string }

async function previewCompany(db: DbOrTx, input: CompanyInput, stop: boolean) {
  const company = await companyOf(db, input.organizationId, input.entityId)
  const [stopId, allOff, connected, banks] = await Promise.all([
    liveStop(db, input.organizationId, input.entityId),
    everyoneOff(db),
    hasLiveConnection(db, input.organizationId, input.entityId),
    stop
      ? shownBankAccounts(db, input.organizationId, { entityId: input.entityId, currency: 'NGN' })
      : Promise.resolve([]),
  ])
  if (stop && stopId) throw new PlatformError(`Paystack is already paused for ${company.name}.`)
  if (!stop && !stopId) throw new PlatformError(`Paystack isn't paused for ${company.name}.`)
  const who = `${company.name} (${company.organizationName})`
  const message = input.customerMessage.trim()
  const lines: PreviewLine[] = stop
    ? [
        danger(`New card payments and new buyer accounts through Paystack stop for ${who} now.`),
        info(`Its owners are emailed, and its Paystack card says: "${message}"`),
        banks.length > 0
          ? info('Its buyers see its bank account on the payment page, letters and statements.')
          : danger(
              `${company.name} has no bank account to show, so its buyers can't pay until one is added.`,
            ),
        info(
          "Money already on its way is still recorded. Buyer accounts Paystack already gave still take transfers at Paystack; they're recorded as usual.",
        ),
        ...(connected
          ? []
          : [info("It isn't connected to Paystack now. The pause holds if it connects later.")]),
        ...(allOff
          ? [
              warning(
                'All Paystack is off for everyone too. This pause stays when that comes back.',
              ),
            ]
          : []),
      ]
    : [
        info(`Card payments and buyers' own accounts through Paystack start again for ${who}.`),
        info(`Its owners are emailed: "${message}"`),
        ...(allOff
          ? [
              warning(
                'All Paystack is still off for everyone, so nothing starts until that is turned back on.',
              ),
            ]
          : []),
      ]
  return { lines, stopId }
}

export async function previewStop(db: DbOrTx, input: CompanyInput) {
  const { lines } = await previewCompany(db, input, true)
  return { lines, expected: { stopId: null } }
}

export async function previewStart(db: DbOrTx, input: CompanyInput) {
  const { lines, stopId } = await previewCompany(db, input, false)
  // previewCompany refuses a start with nothing to start, so there's always an id here.
  if (!stopId) throw new PlatformError("Paystack isn't paused for this company.")
  return { lines, expected: { stopId } }
}

async function ownerEmails(
  tx: DbOrTx,
  company: Company & { organizationId: string },
  message: string,
  started: boolean,
  stillOffForEveryone: boolean,
): Promise<EmailMessage[]> {
  const owners = await tx
    .select({ email: users.email })
    .from(members)
    .innerJoin(users, eq(users.id, members.userId))
    .innerJoin(
      roles,
      and(eq(roles.id, members.roleId), eq(roles.organizationId, members.organizationId)),
    )
    .where(
      and(
        eq(members.organizationId, company.organizationId),
        eq(members.status, 'active'),
        eq(roles.key, 'owner'),
        coversEntitySql(qualified(members.id), company.id),
      ),
    )
    .orderBy(users.email)
    .limit(MAX_OWNER_EMAILS + 1)
  if (owners.length > MAX_OWNER_EMAILS) {
    // The count only, never the addresses (security review S-L4).
    const [{ n } = { n: 0 }] = (
      await tx.execute<{ n: number }>(sql`select count(*)::int as n from members m
        join roles r on r.organization_id = m.organization_id and r.id = m.role_id
        where m.organization_id = ${company.organizationId} and m.status = 'active'
          and r.key = 'owner' and ${coversEntitySql(sql`m.id`, company.id)}`)
    ).rows
    logger.warn('paystack_pause_owner_emails_capped', {
      organizationId: company.organizationId,
      dropped: n - MAX_OWNER_EMAILS,
    })
    owners.length = MAX_OWNER_EMAILS
  }
  if (owners.length === 0) return []
  const now = new Date()
  const rendered = paystackPausedEmail({
    companyName: company.name,
    organizationName: company.organizationName,
    message,
    started,
    stillOffForEveryone,
    at: formatTime(now),
    on: formatDate(now),
    url: webUrl(`/settings/integrations?company=${company.id}`),
  })
  return owners.map((o) => ({ to: o.email, tag: 'platform_notice' as const, ...rendered }))
}

/** Stops (`stop`) or starts one company. The emails go after commit (the router sends them). */
export async function setCompany(
  db: DbOrTx,
  actor: PlatformActor,
  input: CompanyInput & { reason: string; expected?: { stopId: string | null } },
  stop: boolean,
): Promise<{ done: string; emails: EmailMessage[] }> {
  if (!actor.userId) throw new PlatformError('Only a signed-in super-admin can change this.')
  const by = actor.userId
  const message = input.customerMessage.trim()
  const company = await companyOf(db, input.organizationId, input.entityId)
  const target = { targetType: 'paystack' as const, targetKey: input.entityId }
  const done = stop
    ? `Paystack is paused for ${company.name}. Its owners are emailed.`
    : `Paystack is back on for ${company.name}. Its owners are emailed.`
  try {
    const emails = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(
        ${`paystack_company_stops:${input.organizationId}:${input.entityId}`}, 0))`)
      const stopId = await liveStop(tx, input.organizationId, input.entityId)
      await assertExpected(tx, input.expected, { stopId }, target)
      if (stop) {
        if (stopId) throw new PlatformError(`Paystack is already paused for ${company.name}.`)
        await tx.insert(paystackCompanyStops).values({
          organizationId: input.organizationId,
          entityId: input.entityId,
          reason: input.reason,
          customerMessage: message,
          stoppedByUserId: by,
        })
      } else {
        if (!stopId) throw new PlatformError(`Paystack isn't paused for ${company.name}.`)
        await tx
          .update(paystackCompanyStops)
          .set({
            clearedAt: new Date(),
            clearedByUserId: by,
            clearedReason: input.reason,
            clearedMessage: message,
          })
          .where(
            and(
              eq(paystackCompanyStops.organizationId, input.organizationId),
              eq(paystackCompanyStops.id, stopId),
            ),
          )
      }
      const after = { stopped: stop, companyName: company.name, customerMessage: message }
      await recordPlatformAudit(tx, {
        actor,
        action: stop ? 'paystack.company_stopped' : 'paystack.company_started',
        targetType: 'paystack',
        targetKey: input.entityId,
        organizationId: input.organizationId,
        before: { stopped: !stop },
        after,
        reason: input.reason,
        done,
      })
      await recordOrganizationNotice(tx, {
        organizationId: input.organizationId,
        action: stop ? 'finance.paystack.paused_by_vento' : 'finance.paystack.resumed_by_vento',
        message: stop
          ? `Vento Real Estate paused Paystack for ${company.name}: ${message}`
          : `Vento Real Estate turned Paystack back on for ${company.name}: ${message}`,
        before: { stopped: !stop },
        after: { stopped: stop },
      })
      const allOff = stop ? false : await everyoneOff(tx)
      return ownerEmails(
        tx,
        { ...company, organizationId: input.organizationId },
        message,
        !stop,
        allOff,
      )
    })
    return { done, emails }
  } catch (error) {
    if (isUniqueViolation(error, 'paystack_company_stops_live_unique')) {
      throw await staleError(db, target)
    }
    throw error
  }
}
