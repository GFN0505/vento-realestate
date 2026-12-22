import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { importJobs } from '@/db/schema'
import { createMemoryTransport } from '@/email/transports/memory'
import { withRollback } from '@/test/db'
import { createOrganization, createProject } from '@/test/factories'
import { memoryIo } from './io'
import { runCommand } from './run'

// `pnpm imports sweep`: the daily tidy-up of staged imports (decision 0033).

async function run(db: DbOrTx, scheduled: boolean, now = new Date()) {
  const io = memoryIo([])
  const code = await runCommand('imports', ['sweep'], {
    db,
    io,
    operator: 'cron@api-1',
    mailer: createMemoryTransport(),
    now: () => now,
    scheduled,
  })
  return { code, io }
}

async function job(tx: DbOrTx, status: 'staged' | 'discarded', at: Date) {
  const org = await createOrganization(tx)
  const project = await createProject(tx, org)
  const [row] = await tx
    .insert(importJobs)
    .values({
      organizationId: org.id,
      kind: 'boq',
      projectId: project.id,
      fileName: 'VG2.xlsx',
      fileBytes: 1,
      fileSha256: 'c'.repeat(64),
      headerRow: 1,
      mapping: { description: 'A', amount: 'B' },
      rowCount: 1,
      createdByUserId: org.owner.id,
      updatedAt: at,
      ...(status === 'discarded' && { status, discardedAt: at }),
    })
    .returning()
  if (!row) throw new Error('job insert failed')
  return row
}

describe('imports sweep', () => {
  it('discards staged imports unused for 24 hours and deletes old discarded ones', () =>
    withRollback(async (tx) => {
      const now = new Date()
      const stale = await job(tx, 'staged', new Date(now.getTime() - 25 * 3_600_000))
      const fresh = await job(tx, 'staged', new Date(now.getTime() - 3_600_000))
      const old = await job(tx, 'discarded', new Date(now.getTime() - 8 * 86_400_000))
      const { code, io } = await run(tx, true, now)
      expect(code).toBe(0)
      expect(io.output.at(-1)).toMatch(
        /^Unused imports discarded: [1-9]\d*\. Old discarded imports deleted: [1-9]\d*\.$/,
      )
      const status = async (id: string) =>
        (await tx.select().from(importJobs).where(eq(importJobs.id, id)))[0]?.status
      expect(await status(stale.id)).toBe('discarded')
      expect(await status(fresh.id)).toBe('staged')
      expect(await status(old.id)).toBeUndefined()
    }))

  it('needs a super-admin by hand', () =>
    withRollback(async (tx) => {
      const stale = await job(tx, 'staged', new Date(Date.now() - 25 * 3_600_000))
      const { code } = await run(tx, false)
      expect(code).toBe(1)
      expect(
        (await tx.select().from(importJobs).where(eq(importJobs.id, stale.id)))[0]?.status,
      ).toBe('staged')
    }))
})
