import { describe, expect, it } from 'vitest'
import { approvalRequests } from '@/db/schema'
import { overdueWorld } from '@/modules/sales/overdue/overdue.test-world'
import { TODAY } from '@/modules/sales/sales.test-world'
import { withRollback } from '@/test/db'
import {
  createBuyer,
  createDiaryEntry,
  createEncumbrance,
  createIssue,
  createParcel,
  createPurchaseOrder,
  createVendor,
} from '@/test/factories'
import { ASK_TOOLS, runTool } from './index'
import { LinkBook, type ToolContext } from './parts'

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
