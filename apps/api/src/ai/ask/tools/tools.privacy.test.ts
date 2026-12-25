import { addDays } from '@vento/shared'
import { sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { cancelForLeaver } from '@/approvals/engine'
import { approvalRequests } from '@/db/schema'
import { recordAudits } from '@/modules/audit/audit.service'
import { INSTALMENT } from '@/modules/payments/reschedule/reschedule.test-world'
import { overdueWorld } from '@/modules/sales/overdue/overdue.test-world'
import {
  type SalesRescheduleWorld,
  salesRescheduleWorld,
} from '@/modules/sales/reschedule/reschedule.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { saleInput } from '@/modules/sales/subscriptions.test-world'
import { withRollback } from '@/test/db'
import {
  createBuyer,
  createDiaryEntry,
  createEncumbrance,
  createIssue,
  createKyc,
  createParcel,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { ASK_TOOLS, runTool } from './index'
import { type AskRecordPage, LinkBook, type ToolContext } from './parts'

// Privacy scan (spec "How it works" 11, plan §8): every part of every tool, run over a
// deliberately messy world, as every kind of member, never lets a name, phone, email or
// ID-like number through. Unlike a list of banned words, the patterns here catch a value the
// seed didn't think of.

const MESSY = [
  'Mama Nkechi',
  'Chief Bode Thomas',
  'Folu Ayo',
  'Ifeanyi Obi',
  'Zainab Bello',
  '08031234567',
  '+2348099998888',
  '70123456789',
  'secret.reason@example.com',
  'scaffold.guy@example.com',
]

/** Email, a Nigerian or international phone, or an 11-digit ID (NIN, BVN) anywhere in the text. */
const PERSONAL = [/[\w.+-]+@[\w-]+\.[\w.]+/, /\+\d{8,}/, /\b0[789]\d{9}\b/, /\b\d{10,}\b/]

async function messyWorld(tx: Parameters<typeof overdueWorld>[0]) {
  const w = await overdueWorld(tx)
  // Free text in every place a part might read: notes, references, reasons, claimants, sellers.
  await w.record(w.tunde.user, w.sales.adaVg, '1000.00', {
    reference: 'Transfer from 08031234567 Zainab Bello',
    email: false,
  })
  await createBuyer(tx, w.org, {
    name: 'Ifeanyi Obi',
    email: 'secret.reason@example.com',
    phone: '+2348099998888',
    address: '70123456789 Instruction Close',
  })
  const parcel = await createParcel(tx, w.org, {
    entityId: w.victoria.id,
    name: 'Plot 9, Mama Nkechi',
    seller: 'Folu Ayo +2348099998888',
    stages: [
      {
        type: 'survey_plan',
        status: 'in_progress',
        statusOn: '2026-01-02',
        note: 'Call Chief Bode Thomas on 08031234567',
        reference: '70123456789',
        issuedBy: 'Ifeanyi Obi',
      },
    ],
  })
  await createEncumbrance(tx, w.org, parcel, {
    blocksSales: true,
    claimant: 'Chief Bode Thomas',
    reference: 'Zainab Bello 08031234567',
  })
  const vendor = await createVendor(tx, w.org, {
    kind: 'individual',
    name: 'Mama Nkechi',
    phone: '08031234567',
  })
  await createPurchaseOrder(tx, w.org, w.vg, vendor, { status: 'approved' })
  const entry = await createDiaryEntry(tx, w.org, w.vg, {
    workDone: 'Told Ifeanyi Obi at scaffold.guy@example.com',
  })
  await createIssue(
    tx,
    w.org,
    { id: entry.id, projectId: w.vg.id, authorUserId: w.org.owner.id },
    { description: 'Call Zainab Bello on 08031234567 or scaffold.guy@example.com' },
  )
  await tx.insert(approvalRequests).values({
    organizationId: w.org.id,
    actionKey: 'finance.receipt.reverse',
    module: 'finance',
    subjectType: 'receipt',
    subjectId: crypto.randomUUID(),
    payload: {},
    summary: { title: 'Zainab Bello' },
    reason: 'Because secret.reason@example.com asked on 08031234567',
    makerMemberId: w.org.ownerMemberId,
    makerUserId: w.org.owner.id,
    makerName: 'Ifeanyi Obi',
    stepCount: 1,
    policy: 'Owner approves',
    expiresAt: new Date(Date.now() + 86_400_000),
  })
  return w
}

describe('Ask tools: privacy scan over a messy seed', { timeout: 120_000 }, () => {
  it('lets no name, phone, email or ID through any part of any tool, with any option, for any member', () =>
    withRollback(async (tx) => {
      const w = await messyWorld(tx)
      const options: Record<string, string>[] = [
        {},
        { project: 'Victoria Gardens Phase 2' },
        { company: 'Parkview Residences SPV Ltd' },
        { from: '2026-01-01', to: TODAY },
        { query: 'Zainab Bello 08031234567' },
      ]
      let partsRun = 0
      for (const user of [w.org.owner, w.grace.user, w.funmi.user, w.halima.user, w.tunde.user]) {
        const ctx = await w.ctxOf(user)
        for (const tool of ASK_TOOLS) {
          const props = tool.inputSchema.properties as Record<
            string,
            { items?: { enum: string[] } }
          >
          const parts = props.parts?.items?.enum ?? []
          const fields = (tool.inputSchema.required as string[]).filter((f) => f !== 'parts')
          for (const option of options) {
            // Each part alone, so one part's "unavailable" can't hide another's output.
            for (const part of parts) {
              const input: Record<string, unknown> = { parts: [part] }
              for (const f of fields) input[f] = option[f] ?? ''
              const toolCtx: ToolContext = {
                ...ctx,
                today: TODAY,
                now: new Date(),
                links: new LinkBook(),
                page: null,
              }
              const { content } = await runTool(toolCtx, tool.name, input)
              partsRun += 1
              for (const banned of MESSY)
                expect(content, `${tool.name}.${part}`).not.toContain(banned)
              for (const pattern of PERSONAL) {
                expect(content, `${tool.name}.${part} ${pattern}`).not.toMatch(pattern)
              }
            }
          }
        }
      }
      // 5 members x 5 option sets x every part of the 8 tools: the loop ran them all.
      const allParts = ASK_TOOLS.flatMap((t) => {
        const props = t.inputSchema.properties as Record<string, { items?: { enum: string[] } }>
        return props.parts?.items?.enum ?? []
      })
      expect(partsRun).toBe(5 * options.length * allParts.length)
      expect(allParts.length).toBeGreaterThanOrEqual(18)
    }))
})

// Brick 2 (plan ask-brick-2 §11 *Privacy scan*): free text on sales and units in every place a
// record part might read it (a reschedule's Why?, a rejection's note, an ending's Why?, a call's
// note, an offer extension's reason, a document's name), naming the buyer, a company buyer's KYC
// director and outsiders, with phones, an email, an ID, an account number and a web address.

const RECORD_MESSY = [
  'Adaeze',
  'Okonkwo',
  'Adaézé',
  'Ọkọnkwọ',
  'Adaèze',
  'Okónkwo',
  'Mama',
  '4567',
  '４５６７',
  '234 5678',
  'person who asked left',
  'because Grace',
  'Okafor',
  'Ebube',
  'Nwosu',
  'Nkechi',
  'Adeyemi',
  'Bode Thomas',
  '0803 123 4567',
  '+44 7700 900123',
  '12345678901',
  '0123456789',
  'okafor-homes',
  'example.com',
]

/** Brick 1's patterns, a spaced phone and a web address. */
const RECORD_PERSONAL = [
  ...PERSONAL,
  /\b0[789]\d{2}[\s-]\d{3}[\s-]\d{4}\b/,
  /\+\d{1,3}[\s-]\d{3,4}[\s-]\d{3,6}/,
  /\bwww\.|https?:\/\/|\.ng\b/,
]

/** Who-fields: the only place a staff member's name may appear (decision 0071). */
const WHO_FIELDS = new Set(['by', 'asked_by', 'sent_by', 'approved_by'])

function withoutWho(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutWho)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !WHO_FIELDS.has(k))
        .map(([k, v]) => [k, withoutWho(v)]),
    )
  }
  return value
}

async function messyRecords(w: SalesRescheduleWorld) {
  const tx = w.tx
  await w.rule()
  const next = addDays(TODAY, 30)
  // A-02: rescheduled, the Why? naming an outsider, an account and a phone.
  const { sub: approved } = await w.partPaid('A-02', [INSTALMENT])
  const one = await w.ask(approved, {
    months: 18,
    nextDueOn: next,
    note: "Paid from 0123456789, ask Mr Okafor's brother on 0803 123 4567",
  })
  await w.approved(one.requestId)
  // A-03: a reschedule rejected with a note naming the buyer, a UK phone and a web address.
  const { sub: rejected } = await w.partPaid('A-03', [INSTALMENT])
  const two = await w.ask(rejected, { months: 12, nextDueOn: next })
  await w.client(w.aisha.user).client.approvals.decide({
    requestId: two.requestId,
    decision: 'reject',
    comment:
      'Adaeze Okonkwo says call +44 7700 900123 or see www.okafor-homes.ng; Mama Nkechi on 0803\u2011123\u20114567',
  })
  // A-01: cancelled, its Why? holding an NIN and an email.
  const { sub: ended } = await w.partPaid('A-01', [INSTALMENT])
  const end = await w.askEnd(ended, 'cancelled')
  await w.approve(w.aisha.user, end)
  await w.approved(end, w.org.owner)
  await tx.execute(sql`set local session_replication_role = replica`)
  await tx.execute(sql`update subscription_endings
    set note = 'NIN 12345678901, write to adaeze.okonkwo@example.com, Chief Bode Thomas knows; Adaézé Ọkọnkwọ on ０８０３ １２３ ４５６７'
    where subscription_id = ${ended}`)
  await tx.execute(sql`set local session_replication_role = origin`)
  // A-03 again: a second reschedule, asked by a leaver (cancelled "because Grace Umeh left"), its
  // Why? with an accented buyer's name, a title and phones in odd shapes.
  await w.ask(rejected, {
    months: 18,
    nextDueOn: next,
    note: 'Mama Nkechi and Adaèze Okónkwo will pay; (0803) 123 4567, 0803/123/4567 or 01 234 5678',
  })
  await cancelForLeaver(tx, {
    organizationId: w.org.id,
    memberId: w.grace.member.id,
    makerName: w.grace.user.name,
    actor: { userId: w.org.owner.id, name: w.org.owner.name },
  })
  // C-01: a company buyer (KYC director Ebube Nwosu), with a call note and an
  // extension reason.
  // C-01 is the world's 4-bed at ₦98,000,000.
  const free = 'C-01'
  const company = await createBuyer(tx, w.org, { name: 'Okafor Homes Ltd', kind: 'company' })
  await createKyc(tx, w.org, company, { savedBy: w.grace.user, status: 'verified' })
  const created = await w.client(w.grace.user).client.sales.subscriptions.create(
    saleInput({
      unitId: await w.unitId(free),
      contactId: company.id,
      priceListId: w.list.id,
      listPrice: '98000000.00',
      plan: w.plan24,
      emailLetter: false,
    }),
  )
  if (created.status !== 'created') throw new Error('expected created')
  const offered = created.subscription.id
  const text = 'Ebube Nwosu and Mama Nkechi (Adeyemi family) on 0803 123 4567, www.okafor-homes.ng'
  const event = (
    action: 'sales.call.logged' | 'sales.subscription.offer_extended' | 'sales.document.uploaded',
    metadata: Record<string, unknown>,
  ) => ({
    organizationId: w.org.id,
    action,
    actor: { userId: w.grace.user.id, name: w.grace.user.name },
    target: { type: 'subscription', id: offered, label: 'SUB' },
    metadata,
  })
  await recordAudits(tx, [
    event('sales.call.logged', { outcome: 'answered', note: text, promiseOn: TODAY }),
    event('sales.subscription.offer_extended', { reason: text, note: text }),
    event('sales.document.uploaded', {
      kind: 'other',
      documentName: 'family receipt (Adeyemi family)',
      fileName: 'okafor-homes.pdf',
    }),
  ])
  return {
    sales: [approved, rejected, ended, offered],
    units: ['A-01', 'A-02', 'A-03', free],
  }
}

describe('Ask record_lookup: privacy scan over messy sales', { timeout: 180_000 }, () => {
  it('lets no outsider, contact detail or ID through, and names staff only in who-fields', () =>
    withRollback(async (tx) => {
      const w = await salesRescheduleWorld(tx)
      const { sales, units } = await messyRecords(w)
      const refs = await tx.execute<{ n: number }>(
        sql`select number as n from subscriptions where organization_id = ${w.org.id}`,
      )
      const options: { reference: string; page: AskRecordPage | null; from?: string }[] = [
        ...refs.rows.map((r) => ({ reference: `SUB-${String(r.n).padStart(4, '0')}`, page: null })),
        ...units.map((u) => ({ reference: u, page: null })),
        ...sales.map((id) => ({
          reference: '',
          page: { key: 'subscription' as const, recordId: id },
        })),
        { reference: 'A-02', page: null, from: `${TODAY.slice(0, 7)}-01` },
      ]
      const staff = [w.grace, w.aisha, w.funmi, w.halima, w.kunle, w.tunde, w.bola].map(
        (m) => m.user.name,
      )
      const tool = ASK_TOOLS.find((t) => t.name === 'record_lookup')
      if (!tool) throw new Error('no record_lookup')
      const parts = (tool.inputSchema.properties as { parts: { items: { enum: string[] } } }).parts
        .items.enum
      let runs = 0
      for (const user of [w.org.owner, w.grace.user, w.aisha.user, w.funmi.user, w.halima.user]) {
        const ctx = await w.ctxOf(user)
        for (const o of options) {
          for (const part of parts) {
            const toolCtx: ToolContext = {
              ...ctx,
              today: TODAY,
              now: new Date(),
              links: new LinkBook(),
              page: o.page,
            }
            const input = {
              parts: [part],
              reference: o.reference,
              project: '',
              from: o.from ?? '',
              to: '',
            }
            const { content } = await runTool(toolCtx, 'record_lookup', input)
            runs += 1
            const label = `${part} ${o.reference || o.page?.recordId}`
            for (const banned of RECORD_MESSY) expect(content, label).not.toContain(banned)
            for (const pattern of RECORD_PERSONAL)
              expect(content, `${label} ${pattern}`).not.toMatch(pattern)
            const rest = JSON.stringify(withoutWho(JSON.parse(content)))
            for (const name of staff) expect(rest, `${label} ${name}`).not.toContain(name)
          }
        }
      }
      expect(runs).toBe(5 * options.length * parts.length)
      // The scan saw real records: the reschedule's cleaned Why? is there for the owner.
      const owner = await w.ctxOf(w.org.owner)
      const seen = await runTool(
        { ...owner, today: TODAY, now: new Date(), links: new LinkBook(), page: null },
        'record_lookup',
        {
          parts: ['sale_history'],
          reference: options[0]?.reference ?? '',
          project: '',
          from: '',
          to: '',
        },
      )
      expect(seen.content).toContain('someone')
    }))
})
