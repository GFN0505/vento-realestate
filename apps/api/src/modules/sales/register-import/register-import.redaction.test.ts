import { and, eq, like } from 'drizzle-orm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { auditEvents, importJobRows, subscriptions } from '@/db/schema'
import { logger } from '@/lib/logger'
import { withRollback } from '@/test/db'
import { createBuyer } from '@/test/factories'
import { registerWorld, soldRow, stage } from './register-import.test-world'

// NDPA (plan §2, §8 Redaction): the import's own audit events, every log line, the history, every
// error it returns and the rows it keeps after Import carry counts and ids, never a name, phone
// or email from the file. (Each new buyer's own `sales.buyer.created` event names them, as Add
// buyer's does, with phone and email shown only as "Added".)

const NAME = 'Ifeoma Nwachukwu'
const PHONE_DIGITS = '8055559876'
const EMAIL = 'ifeoma.n@example.com'
const NEEDLES = [NAME, 'Nwachukwu', PHONE_DIGITS, '0805 555 9876', EMAIL]

const leaks = (texts: readonly string[]) =>
  texts.flatMap((t, i) => NEEDLES.filter((n) => t.includes(n)).map((n) => `#${i}: ${n}`))

afterEach(() => vi.restoreAllMocks())

describe('a sales register import keeps personal data out of its trail', () => {
  it('logs, audits, lists and refuses without a name, phone or email from the file', () =>
    withRollback(async (tx) => {
      const logs: string[] = []
      for (const level of ['debug', 'info', 'warn', 'error'] as const) {
        vi.spyOn(logger, level).mockImplementation((message, fields) => {
          logs.push(JSON.stringify({ message, fields }))
        })
      }
      const w = await registerWorld(tx)
      const c = w.client()
      const texts: string[] = []
      const refused = async (p: Promise<unknown>) => {
        const e = await p.then(
          () => null,
          (error: unknown) => error,
        )
        expect(e).not.toBeNull()
        texts.push(JSON.stringify(e), (e as Error).message)
      }
      const row = soldRow(1, { buyerName: NAME, phone: '0805 555 9876', email: EMAIL })
      const jobId = await stage(c, w.vg.id, [row, soldRow(2, { contractPrice: '' })])
      await c.sales.registerImport.check({ jobId })
      await refused(c.sales.registerImport.commit({ jobId }))
      const [second] = (
        await c.sales.registerImport.rows({ jobId, page: 1, pageSize: 10, filter: 'needs_fix' })
      ).items
      await c.sales.registerImport.fixRow({
        jobId,
        rowNumber: 3,
        version: second?.version ?? 0,
        fix: { kind: 'skip' },
      })
      // A contact with the file's phone appears after the check: refused without naming them.
      await createBuyer(tx, w.org, { name: 'Someone Else', phone: '+2348055559876' })
      await refused(c.sales.registerImport.commit({ jobId }))
      await c.sales.registerImport.check({ jobId })
      const out = await c.sales.registerImport.commit({ jobId })
      texts.push(JSON.stringify(out))
      texts.push(
        JSON.stringify(
          await c.sales.registerImport.list({ projectId: w.vg.id, page: 1, pageSize: 10 }),
        ),
      )
      const [sub] = await tx
        .select({ id: subscriptions.id })
        .from(subscriptions)
        .where(eq(subscriptions.importJobId, jobId))
      // A changed sale makes Undo refuse; its message names the SUB, never the buyer.
      await tx
        .update(subscriptions)
        .set({ version: 99 })
        .where(eq(subscriptions.id, sub?.id ?? ''))
      await refused(c.sales.registerImport.undo({ jobId }))
      const kept = await tx
        .select({ cells: importJobRows.cells, values: importJobRows.values })
        .from(importJobRows)
        .where(eq(importJobRows.jobId, jobId))
      texts.push(JSON.stringify(kept))
      const events = await tx
        .select({ metadata: auditEvents.metadata, targetLabel: auditEvents.targetLabel })
        .from(auditEvents)
        .where(
          and(eq(auditEvents.organizationId, w.org.id), like(auditEvents.action, 'sales.import.%')),
        )
      expect(events.length).toBeGreaterThan(0)
      texts.push(JSON.stringify(events))
      expect(leaks(texts)).toEqual([])
      expect(leaks(logs)).toEqual([])
    }))
})
