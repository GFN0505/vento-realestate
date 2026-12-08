import {
  type BuyerRow,
  type ContactSegment,
  hasPermission,
  idExpired,
  type KycStatus,
  lagosTodayIso,
  type listBuyersInput,
} from '@vento/shared'
import { and, asc, desc, eq, isNotNull, isNull, type SQL, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { ServiceContext } from '@/access/context'
import type { DbOrTx } from '@/db/client'
import { runQueries } from '@/db/run-queries'
import { buyerKyc, buyerProfiles, contacts } from '@/db/schema'
import { badRequest, notFound } from '@/lib/errors'
import { pageOffset } from '@/lib/paginate'
import { buyerJoin, buyerScope } from './buyer-access'
import { contactSearch } from './contacts-read'

// The Buyers list (Sales slice 2 plan §8) and one buyer's row. KYC status and its chips need
// Compliance view (owner answer 10): without it the column and counts are null, and filtering by
// KYC is BAD_REQUEST `kyc_not_visible`, so status can't be learned by filtering either.

type ReadCtx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

const kycJoin = and(
  eq(buyerKyc.organizationId, buyerProfiles.organizationId),
  eq(buyerKyc.contactId, buyerProfiles.contactId),
) as SQL

const rowColumns = {
  id: contacts.id,
  name: contacts.name,
  kind: contacts.kind,
  phone: contacts.phone,
  email: contacts.email,
  country: contacts.country,
  segment: contacts.segment,
  since: buyerProfiles.createdAt,
  archivedAt: buyerProfiles.archivedAt,
  kycStatus: buyerKyc.status,
  idExpiresOn: buyerKyc.idExpiresOn,
}

type RawRow = {
  id: string
  name: string
  kind: BuyerRow['kind']
  phone: string | null
  email: string | null
  country: string | null
  segment: string | null
  since: Date
  archivedAt: Date | null
  kycStatus: KycStatus
  idExpiresOn: string | null
}

function toRow(r: RawRow, showKyc: boolean, today: string): BuyerRow {
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    phone: r.phone,
    email: r.email,
    country: r.country,
    segment: r.segment as ContactSegment | null,
    since: r.since.toISOString(),
    archivedAt: r.archivedAt?.toISOString() ?? null,
    kyc: showKyc
      ? {
          status: r.kycStatus,
          idExpired: r.kycStatus !== 'not_collected' && idExpired(r.idExpiresOn, today),
        }
      : null,
  }
}

const canSeeKyc = (ctx: ReadCtx) => hasPermission(ctx.member.permissions, 'compliance', 'view')

function kycCondition(kyc: z.output<typeof listBuyersInput>['kyc'], today: string) {
  if (!kyc) return undefined
  if (kyc === 'expired') {
    return and(
      sql`${buyerKyc.status} <> 'not_collected'`,
      isNotNull(buyerKyc.idExpiresOn),
      sql`${buyerKyc.idExpiresOn} < ${today}::date`,
    )
  }
  return eq(buyerKyc.status, kyc)
}

export async function listBuyers(ctx: ReadCtx, input: z.output<typeof listBuyersInput>) {
  const showKyc = canSeeKyc(ctx)
  if (input.kyc && !showKyc) {
    throw badRequest('kyc_not_visible', 'Only people who handle KYC can filter buyers by KYC.')
  }
  const today = lagosTodayIso()
  const base = and(
    eq(contacts.organizationId, ctx.organizationId),
    buyerScope(ctx),
    input.archived ? isNotNull(buyerProfiles.archivedAt) : isNull(buyerProfiles.archivedAt),
    input.segment ? eq(contacts.segment, input.segment) : undefined,
    contactSearch(input.q),
  )
  const where = and(base, kycCondition(input.kyc, today))
  const dir = input.dir === 'asc' ? asc : desc
  const order =
    input.sort === 'since'
      ? dir(buyerProfiles.createdAt)
      : input.sort === 'updated'
        ? dir(contacts.updatedAt)
        : dir(sql`lower(${contacts.name})`)
  const { limit, offset } = pageOffset(input)
  const from = () =>
    ctx.db
      .select(rowColumns)
      .from(contacts)
      .innerJoin(buyerProfiles, buyerJoin)
      .innerJoin(buyerKyc, kycJoin)
  const [rows, [count], [counts]] = await runQueries(ctx.db, [
    () => from().where(where).orderBy(order, asc(contacts.id)).limit(limit).offset(offset),
    () =>
      ctx.db
        .select({ n: sql<number>`count(*)::int` })
        .from(contacts)
        .innerJoin(buyerProfiles, buyerJoin)
        .innerJoin(buyerKyc, kycJoin)
        .where(where),
    // The chips' counts: the same buyers whatever KYC chip is on.
    () =>
      showKyc
        ? ctx.db
            .select({
              notCollected: sql<number>`count(*) filter (where ${buyerKyc.status} = 'not_collected')::int`,
              pending: sql<number>`count(*) filter (where ${buyerKyc.status} = 'pending')::int`,
              verified: sql<number>`count(*) filter (where ${buyerKyc.status} = 'verified')::int`,
              flagged: sql<number>`count(*) filter (where ${buyerKyc.status} = 'flagged')::int`,
            })
            .from(contacts)
            .innerJoin(buyerProfiles, buyerJoin)
            .innerJoin(buyerKyc, kycJoin)
            .where(base)
        : Promise.resolve([null]),
  ])
  return {
    items: rows.map((r) => toRow(r, showKyc, today)),
    page: input.page,
    pageSize: input.pageSize,
    total: count?.n ?? 0,
    counts: counts ?? null,
  }
}

/** One buyer as the list shows it (archive and restore answer with it). */
export async function buyerRow(db: DbOrTx, ctx: ReadCtx, id: string): Promise<BuyerRow> {
  const [row] = await db
    .select(rowColumns)
    .from(contacts)
    .innerJoin(buyerProfiles, buyerJoin)
    .innerJoin(buyerKyc, kycJoin)
    .where(
      and(eq(contacts.organizationId, ctx.organizationId), eq(contacts.id, id), buyerScope(ctx)),
    )
  if (!row) throw notFound()
  return toRow(row, canSeeKyc(ctx), lagosTodayIso())
}
