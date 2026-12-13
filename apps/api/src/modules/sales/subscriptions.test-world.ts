import {
  buildSchedule,
  type CreateSubscriptionParsed,
  type Currency,
  contractPrice,
  createSubscriptionInput,
  DEFAULT_OFFER_DAYS,
  type DiscountInput,
  discountAmount,
  foreignAmount,
  offerValidUntil,
  scheduleInput,
} from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import type { DbOrTx } from '@/db/client'
import { projectLetterTerms, projects, units } from '@/db/schema'
import { createMemoryStorage } from '@/storage/memory-driver'
import { createBuyer, createKyc, createPlanTemplate } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { priceSheetWorld } from './price-sheet.test-world'
import { TODAY } from './sales.test-world'

// The reserve-and-subscribe tests' world (slice 3 plan §12): the price sheet world (Victoria
// Gardens Phase 2 on a linked parcel; A-01 at ₦90,000,000, A-02 and A-03 at ₦85,000,000, C-01 and
// C-02 at ₦98,000,000 on today's approved list; A-04 already sold), the *24 months* plan (30%,
// default) and *Outright* (100%, −5%), and two buyers: Adaeze (Lagos, NIN verified, an email) and
// Chidi (Manchester, passport verified).

export async function subscribeWorld(db: DbOrTx, opts: { letterTerms?: boolean } = {}) {
  const w = await priceSheetWorld(db)
  const plan24 = await createPlanTemplate(db, w.org, {
    name: '24 months',
    depositMinPercent: '30.00',
    maxMonths: 24,
    isDefault: true,
  })
  const outright = await createPlanTemplate(db, w.org, {
    name: 'Outright',
    depositMinPercent: '100.00',
    maxMonths: 0,
    priceChangePercent: '-5.00',
  })
  const adaeze = await createBuyer(db, w.org, {
    name: 'Adaeze Okonkwo',
    phone: '+2348031234567',
    email: 'adaeze.okonkwo@example.com',
    country: 'NG',
    city: 'Lagos',
    address: '14 Bourdillon Road, Ikoyi, Lagos',
  })
  await createKyc(db, w.org, adaeze, {
    savedBy: w.grace.user,
    status: 'verified',
    decidedBy: w.org.owner,
    idType: 'nin',
    number: '12345678901',
    expiresOn: null,
  })
  const chidi = await createBuyer(db, w.org, {
    name: 'Chidi Eze',
    email: 'chidi.eze@example.com',
  })
  await createKyc(db, w.org, chidi, { savedBy: w.grace.user, status: 'verified' })
  const unitId = async (number: string) => {
    const [u] = await db
      .select({ id: units.id })
      .from(units)
      .where(and(eq(units.organizationId, w.org.id), eq(units.number, number)))
    if (!u) throw new Error(`no unit ${number}`)
    return u.id
  }
  // Every project has its terms, so letters go to the buyer; a test removes them to see the hold.
  const projectRows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.organizationId, w.org.id))
  for (const p of opts.letterTerms === false ? [] : projectRows) {
    await db.insert(projectLetterTerms).values({
      organizationId: w.org.id,
      projectId: p.id,
      body: '1. Sample terms for tests.',
      updatedByUserId: w.org.owner.id,
    })
  }
  const storage = createMemoryStorage()
  const client = (user: typeof w.grace.user) =>
    clientAs(db, user, { activeOrganizationId: w.org.id, storage })
  return { ...w, plan24, outright, adaeze, chidi, unitId, storage, client }
}

export type SubscribeWorld = Awaited<ReturnType<typeof subscribeWorld>>

type Plan = { id: string; depositMinPercent: string; maxMonths: number; priceChangePercent: string }

/**
 * A create input as the flow would send it: the price lines and the schedule's digest worked out
 * with the shared maths, exactly as the browser does.
 */
type SaleOptions = {
  unitId: string
  contactId: string
  priceListId: string
  listPrice: string
  plan: Plan
  discount?: DiscountInput | null
  currency?: Currency
  fx?: { rate: string; source: 'cbn_official' | 'bank' | 'manual'; date: string } | null
  months?: number
  depositPercent?: string
  firstInstalmentOn?: string
  charges?: { label: string; amount: string; due: 'with_deposit' | 'with_last_instalment' }[]
  today?: string
  offerDays?: number
  emailLetter?: boolean
  approvalReason?: string
}

/** The schedule the flow would build for these choices, with its totals and digest. */
export function saleSchedule(o: SaleOptions) {
  const discount = o.discount ?? null
  const lines = contractPrice({
    listPrice: o.listPrice,
    discountAmount: discountAmount(o.listPrice, discount),
    planChangePercent: o.plan.priceChangePercent,
  })
  const rate = o.fx?.rate ?? null
  const contract = rate ? foreignAmount(lines.contractPriceNgn, rate) : lines.contractPriceNgn
  const months = o.months ?? o.plan.maxMonths
  const deposit = { by: 'percent' as const, percent: o.depositPercent ?? o.plan.depositMinPercent }
  const built = buildSchedule(
    scheduleInput.parse({
      contractPrice: contract,
      currency: o.currency ?? 'NGN',
      ngnRate: rate,
      depositMinPercent: o.plan.depositMinPercent,
      maxMonths: o.plan.maxMonths,
      deposit,
      months,
      depositDueOn: offerValidUntil(o.today ?? TODAY, o.offerDays ?? DEFAULT_OFFER_DAYS),
      ...(o.firstInstalmentOn && { firstInstalmentOn: o.firstInstalmentOn }),
      charges: o.charges ?? [],
    }),
  )
  if (built.errors.length) throw new Error(`test schedule: ${built.errors[0]?.message}`)
  return { built, contract, deposit, months }
}

export function saleInput(o: SaleOptions): CreateSubscriptionParsed {
  const { built, deposit, months } = saleSchedule(o)
  return createSubscriptionInput.parse({
    unitId: o.unitId,
    contactId: o.contactId,
    priceListId: o.priceListId,
    listPrice: o.listPrice,
    discount: o.discount ?? null,
    currency: o.currency ?? 'NGN',
    fx: o.fx ?? null,
    plan: {
      templateId: o.plan.id,
      deposit,
      months,
      ...(o.firstInstalmentOn && { firstInstalmentOn: o.firstInstalmentOn }),
    },
    scheduleDigest: built.digest,
    emailLetter: o.emailLetter ?? true,
    approvalReason: o.approvalReason ?? null,
  })
}
