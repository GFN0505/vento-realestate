import { listApplicationsInput } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { auditEvents, files, salesApplicationDetails, salesApplications } from '@/db/schema'
import { logger } from '@/lib/logger'
import { sweepFiles } from '@/modules/files/sweep'
import { NIN, type PublicWorld, publicWorld } from '@/public/application.test-world'
import { withRollback } from '@/test/db'
import { contextFor } from '@/test/factories'
import { salesHome } from '../sales-home.service'
import { sweepSales } from '../settle'
import { acceptApplication } from './accept'
import { applicationsWorld } from './applications.test-world'
import { declineApplication } from './decline'
import { eraseApplication, eraseDueApplications } from './erase'
import { getApplication, listApplications } from './review-read'
import { sendApplication, withdrawApplication } from './send.service'

// The 90-day erasure (owner, question 5 and 14 Dec 2026; plan §12 "Erase"): declined
// applications, submissions nobody reviewed (they stay `submitted`, "Not reviewed in time") and
// ended links' prefill lose their personal data; what happened stays. As System, idempotent.
// The erasure runs across every organization, and other files commit rows (the concurrency
// tests), so these check this world's rows, never the returned total.

const DAY = 24 * 60 * 60 * 1000
const days = (n: number, from = Date.now()) => new Date(from + n * DAY)

const graceOf = (w: PublicWorld) => contextFor(w.tx, w.grace.user, w.org, w.storage)

async function submitted(w: PublicWorld) {
  expect((await w.post()).status).toBe(303)
  const detail = await getApplication(await graceOf(w), w.sent.application.id)
  return { id: detail.id, expectedVersion: detail.version }
}

async function stored(w: PublicWorld) {
  const [row] = await w.tx
    .select()
    .from(salesApplications)
    .where(eq(salesApplications.id, w.sent.application.id))
  const details = await w.tx
    .select({ id: salesApplicationDetails.id })
    .from(salesApplicationDetails)
    .where(eq(salesApplicationDetails.applicationId, w.sent.application.id))
  const held = await w.tx
    .select({ key: files.objectKey, status: files.status })
    .from(files)
    .where(and(eq(files.organizationId, w.org.id), eq(files.purpose, 'application_document')))
  return { row, details: details.length, held }
}

async function erasedEvents(w: Pick<PublicWorld, 'tx' | 'org'>) {
  return w.tx
    .select({ actor: auditEvents.actorName, metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, w.org.id),
        eq(auditEvents.action, 'sales.application.erased'),
      ),
    )
}

describe('a declined application', () => {
  it('is kept 89 days, erased at 90 (files too, at the next files sweep), and only once', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const decidedAt = new Date()
      await declineApplication(
        await graceOf(w),
        { ...app, reason: 'other', note: 'Wants a plot, not a house' },
        decidedAt,
      )
      await eraseDueApplications(tx, days(89, decidedAt.getTime()))
      expect((await stored(w)).details).toBe(1)
      await eraseDueApplications(tx, days(90, decidedAt.getTime()))
      const after = await stored(w)
      expect(after.details).toBe(0)
      expect(after.row).toMatchObject({
        status: 'declined',
        declineReason: 'other',
        declineNote: null,
        decidedByUserId: w.grace.user.id,
        prefillName: null,
        prefillPhone: null,
        erasedReason: 'declined',
      })
      expect(after.row?.decidedAt).toEqual(decidedAt)
      expect(after.row?.submittedAt).not.toBeNull()
      expect(after.held.map((f) => f.status)).toEqual(['deleting'])
      const key = after.held[0]?.key ?? ''
      expect(w.storage.hasObject(key)).toBe(true)
      await sweepFiles(tx, w.storage, new Date())
      expect(w.storage.hasObject(key)).toBe(false)
      expect((await stored(w)).held).toEqual([])
      // Again: nothing more to do, one audit event with counts only, as System.
      await eraseDueApplications(tx, days(91, decidedAt.getTime()))
      const events = await erasedEvents(w)
      expect(events).toEqual([
        {
          actor: 'System',
          metadata: expect.objectContaining({
            reason: 'declined',
            hadDetails: true,
            filesReleased: 1,
          }),
        },
      ])
      expect(JSON.stringify(events)).not.toMatch(/Adaeze|Okonkwo|plot|7911|6789/)
      expect(JSON.stringify(events)).not.toContain(NIN)
    }))
})

describe('a submission nobody reviewed', () => {
  it('is erased 90 days after it was submitted and stays submitted: "Not reviewed in time"', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      const app = await submitted(w)
      const grace = await graceOf(w)
      await eraseDueApplications(tx, days(89))
      expect((await stored(w)).details).toBe(1)
      // The sales sweep runs the erasure after expiry.
      const swept = await sweepSales(tx, days(90, Date.now() + 60_000))
      expect(swept.applicationsErased).toBeGreaterThanOrEqual(1)
      const after = await stored(w)
      expect(after.details).toBe(0)
      expect(after.row).toMatchObject({
        status: 'submitted',
        erasedReason: 'not_reviewed',
        decidedAt: null,
        contactId: null,
        prefillName: null,
      })
      expect(after.held.map((f) => f.status)).toEqual(['deleting'])
      const review = await getApplication(grace, app.id)
      expect(review).toMatchObject({
        status: 'submitted',
        erasedReason: 'not_reviewed',
        applicant: null,
        files: [],
        matches: [],
        can: { accept: false, decline: false, scan: false },
      })
      const list = await listApplications(grace, listApplicationsInput.parse({}))
      expect(list.toReview).toBe(0)
      expect(list.items[0]).toMatchObject({ erasedReason: 'not_reviewed', applicantName: null })
      const waiting = await listApplications(
        grace,
        listApplicationsInput.parse({ chip: 'to_review' }),
      )
      expect(waiting.total).toBe(0)
      const home = await salesHome(grace, { entityId: undefined, projectId: undefined })
      expect(home.queue.applications).toEqual([])
      // Not accepted or declined by the timer, and no longer by anyone.
      const refusal = {
        code: 'CONFLICT',
        message:
          'Nobody reviewed this application within 90 days, so its details were erased. Send them a new form.',
        data: { reason: 'not_submitted' },
      }
      await expect(acceptApplication(grace, { ...app, as: { mode: 'new' } })).rejects.toMatchObject(
        refusal,
      )
      await expect(
        declineApplication(grace, {
          ...app,
          expectedVersion: app.expectedVersion + 1,
          reason: 'incomplete',
        }),
      ).rejects.toMatchObject(refusal)
      expect((await erasedEvents(w))[0]?.metadata).toMatchObject({ reason: 'not_reviewed' })
    }))
})

describe('an ended link', () => {
  it('loses the name and phone it was sent with 90 days after it expired or was withdrawn', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const sentAt = new Date()
      const expired = await w.send({ at: sentAt })
      const withdrawn = await w.send({ at: sentAt })
      await withdrawApplication(w.graceCtx, withdrawn.application.id, sentAt)
      const blank = await sendBlank(w, sentAt)
      // 14 days to expire, then 90.
      await sweepSales(tx, days(15, sentAt.getTime()))
      await eraseDueApplications(tx, days(89, sentAt.getTime()))
      const [kept] = await tx
        .select({ prefillName: salesApplications.prefillName })
        .from(salesApplications)
        .where(eq(salesApplications.id, withdrawn.application.id))
      expect(kept?.prefillName).not.toBeNull()
      await eraseDueApplications(tx, days(104, sentAt.getTime()))
      const rows = await tx
        .select({
          id: salesApplications.id,
          status: salesApplications.status,
          prefillName: salesApplications.prefillName,
          prefillPhone: salesApplications.prefillPhone,
          erasedReason: salesApplications.erasedReason,
        })
        .from(salesApplications)
        .where(eq(salesApplications.organizationId, w.org.id))
      expect(rows).toEqual(
        expect.arrayContaining([
          {
            id: expired.application.id,
            status: 'expired',
            prefillName: null,
            prefillPhone: null,
            erasedReason: 'link_ended',
          },
          {
            id: withdrawn.application.id,
            status: 'withdrawn',
            prefillName: null,
            prefillPhone: null,
            erasedReason: 'link_ended',
          },
          // Nothing personal on it: nothing to erase, and it isn't marked.
          {
            id: blank,
            status: 'expired',
            prefillName: null,
            prefillPhone: null,
            erasedReason: null,
          },
        ]),
      )
    }))
})

describe('the erasure sweep', () => {
  it('pages past its batch size, and one row that fails is logged and skipped', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const sentAt = new Date()
      const ids: string[] = []
      for (let n = 0; n < 5; n++) {
        const sent = await w.send({ at: sentAt })
        await withdrawApplication(w.graceCtx, sent.application.id, sentAt)
        ids.push(sent.application.id)
      }
      const failing = ids[2]
      const warn = vi.spyOn(logger, 'warn')
      await eraseDueApplications(tx, days(91, sentAt.getTime()), {
        batchSize: 2,
        eraseRow: async (row, app, ...rest) => {
          if (app.id === failing) throw Object.assign(new Error('boom'), { code: '40P01' })
          return eraseApplication(row, app, ...rest)
        },
      })
      const rows = await tx
        .select({ id: salesApplications.id, erasedReason: salesApplications.erasedReason })
        .from(salesApplications)
        .where(eq(salesApplications.organizationId, w.org.id))
      expect(new Map(rows.map((r) => [r.id, r.erasedReason]))).toEqual(
        new Map(ids.map((id) => [id, id === failing ? null : 'link_ended'])),
      )
      expect(warn).toHaveBeenCalledWith('application_erase_failed', {
        applicationId: failing,
        organizationId: w.org.id,
        code: '40P01',
      })
      // The next run gets it.
      await eraseDueApplications(tx, days(91, sentAt.getTime()), { batchSize: 2 })
      const [late] = await tx
        .select({ erasedReason: salesApplications.erasedReason })
        .from(salesApplications)
        .where(eq(salesApplications.id, failing ?? ''))
      expect(late?.erasedReason).toBe('link_ended')
    }))
})

/** A link sent with no name or phone. */
async function sendBlank(w: Awaited<ReturnType<typeof applicationsWorld>>, at: Date) {
  const sent = await sendApplication(w.graceCtx, { projectId: w.vg.id }, at)
  return sent.application.id
}
