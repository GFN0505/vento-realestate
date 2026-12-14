import { createHash } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import {
  applicationFormOptions,
  files,
  salesApplicationDetails,
  salesApplications,
} from '@/db/schema'
import { type GuardName, isCheckViolation, isGuardViolation } from '@/lib/errors'
import {
  heldReviewFiles,
  recordReviewCopies,
  releaseReviewFiles,
  storeGenerated,
} from '@/modules/files/files.records'
import { sweepFiles } from '@/modules/files/sweep'
import { publicWorld } from '@/public/application.test-world'
import { keptKey, reviewKey } from '@/storage'
import { createMemoryStorage } from '@/storage/memory-driver'
import { truncateGuardedTables, withRollback } from '@/test/db'
import { createBuyer, createReadyFile } from '@/test/factories'
import { applicationsWorld, reviewFile, submitForTest } from './applications.test-world'
import { declineApplication } from './decline'
import { saveApplicationForm } from './form-options.service'

// Every trigger and check of 0065–0066 (plan §3 *Guards*, decision 0047): the services check
// first, so these prove a raw write or a forgotten path still can't break the rules. The details'
// birth check is deferred to commit; these tests never commit, so they fire it with SET
// CONSTRAINTS.

async function refusedBy(tx: DbOrTx, write: (inner: DbOrTx) => Promise<unknown>) {
  return tx.transaction(async (inner) => write(inner)).catch((e: unknown) => e)
}

async function sentApp(tx: DbOrTx) {
  const w = await applicationsWorld(tx)
  const sent = await w.send()
  const at = eq(salesApplications.id, sent.application.id)
  const app = { id: sent.application.id, organizationId: w.org.id, projectId: w.vg.id }
  return { w, at, app }
}

describe('0066 application guards', () => {
  it('keeps an application: no delete, fixed link facts, moves in order, prefill only erased', () =>
    withRollback(async (tx) => {
      const { w, at } = await sentApp(tx)
      const tries: [GuardName, (inner: DbOrTx) => Promise<unknown>][] = [
        ['sales_applications_never_deleted', (i) => i.delete(salesApplications).where(at)],
        [
          'sales_applications_fixed',
          (i) => i.update(salesApplications).set({ number: 99 }).where(at),
        ],
        [
          'sales_applications_fixed',
          (i) =>
            i
              .update(salesApplications)
              .set({ tokenHash: createHash('sha256').update('x').digest() })
              .where(at),
        ],
        [
          'sales_applications_fixed',
          (i) =>
            i
              .update(salesApplications)
              .set({ expiresAt: sql`${salesApplications.expiresAt} + interval '1 minute'` })
              .where(at),
        ],
        [
          'sales_applications_fixed',
          (i) => i.update(salesApplications).set({ prefillName: 'Someone Else' }).where(at),
        ],
        [
          'sales_applications_status_moves',
          (i) =>
            i
              .update(salesApplications)
              .set({ status: 'accepted', decidedAt: sql`now()`, decidedByUserId: w.grace.user.id })
              .where(at),
        ],
        [
          'sales_applications_status_moves',
          (i) =>
            i.insert(salesApplications).values({
              organizationId: w.org.id,
              entityId: w.victoria.id,
              projectId: w.vg.id,
              number: 77,
              tokenHash: createHash('sha256').update('other').digest(),
              expiresAt: new Date(Date.now() + 86_400_000),
              sentByUserId: w.grace.user.id,
              status: 'expired',
            }),
        ],
      ]
      for (const [guard, write] of tries) {
        const error = await refusedBy(tx, write)
        expect(isGuardViolation(error, guard), guard).toBe(true)
      }
      expect(await truncateGuardedTables(tx)).toEqual(
        expect.arrayContaining([
          'application_form_options',
          'sales_application_details',
          'sales_applications',
        ]),
      )
    }))

  it('takes the snapshot once and never lets refusals count down', () =>
    withRollback(async (tx) => {
      const { at } = await sentApp(tx)
      await tx
        .update(salesApplications)
        .set({ openedAt: sql`now()`, formSnapshot: { version: 0 }, refusedSubmits: 2 })
        .where(at)
      for (const set of [{ formSnapshot: { version: 1 } }, { refusedSubmits: 1 }] as const) {
        const error = await refusedBy(tx, (i) => i.update(salesApplications).set(set).where(at))
        expect(isGuardViolation(error, 'sales_applications_fixed')).toBe(true)
      }
    }))

  it('checks: 14-day expiry, Other needs a note, erased clears the prefill', () =>
    withRollback(async (tx) => {
      const { w, at, app } = await sentApp(tx)
      const tooLong = await refusedBy(tx, (i) =>
        i.insert(salesApplications).values({
          organizationId: w.org.id,
          entityId: w.victoria.id,
          projectId: w.vg.id,
          number: 78,
          tokenHash: createHash('sha256').update('long').digest(),
          expiresAt: new Date(Date.now() + 15 * 86_400_000),
          sentByUserId: w.grace.user.id,
        }),
      )
      expect(isCheckViolation(tooLong, 'sales_applications_expiry')).toBe(true)
      await submitForTest(tx, app)
      const noNote = await refusedBy(tx, (i) =>
        i
          .update(salesApplications)
          .set({
            status: 'declined',
            decidedAt: sql`now()`,
            decidedByUserId: w.grace.user.id,
            declineReason: 'other',
          })
          .where(at),
      )
      expect(isCheckViolation(noNote, 'sales_applications_decline_note')).toBe(true)
    }))

  it('details: written only by the submit, never edited, deleted only when erased', () =>
    withRollback(async (tx) => {
      const { w, app } = await sentApp(tx)
      // A details row for a link still `sent`: refused at commit.
      const early = await refusedBy(tx, async (i) => {
        await i.insert(salesApplicationDetails).values({
          organizationId: w.org.id,
          applicationId: app.id,
          projectId: w.vg.id,
          kind: 'individual',
          name: 'Adaeze Okonkwo',
          phone: '+2348039876543',
          country: 'NG',
          address: 'Lekki',
          idType: 'nin',
          idNumberLast4: '3921',
          occupation: 'Architect',
          pep: false,
          answers: { v: 1 },
          declarationName: 'Adaeze Okonkwo',
          declaredAt: new Date(),
        })
        await i.execute(sql`set constraints all immediate`)
      })
      expect(isGuardViolation(early, 'sales_application_details_born')).toBe(true)
      await submitForTest(tx, app, { withFile: true })
      // Fire the deferred checks now, then defer them again: erasure relies on the deferral.
      await tx.execute(sql`set constraints all immediate`)
      await tx.execute(sql`set constraints all deferred`)
      const at = eq(salesApplicationDetails.applicationId, app.id)
      const tries: [GuardName, (inner: DbOrTx) => Promise<unknown>][] = [
        [
          'sales_application_details_fixed',
          (i) => i.update(salesApplicationDetails).set({ name: 'Somebody Else' }).where(at),
        ],
        [
          'sales_application_details_fixed',
          (i) =>
            i
              .update(salesApplicationDetails)
              .set({ answers: { v: 1, x: 1 } })
              .where(at),
        ],
        [
          'sales_application_details_erased_only',
          (i) => i.delete(salesApplicationDetails).where(at),
        ],
      ]
      for (const [guard, write] of tries) {
        const error = await refusedBy(tx, write)
        expect(isGuardViolation(error, guard), guard).toBe(true)
      }
      // Erasure through the service passes every guard.
      await declineApplication(w.graceCtx, {
        id: app.id,
        expectedVersion: 2,
        reason: 'asked_to_stop',
      })
      expect(await tx.select().from(salesApplicationDetails).where(at)).toEqual([])
    }))

  it('form options: kept, and every change moves the version by one', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      await saveApplicationForm(await w.ctxOf(w.olumide.user), {
        entityId: w.victoria.id,
        expectedVersion: 0,
        questions: {
          nextOfKin: true,
          employer: false,
          preferredContact: false,
          heardFrom: false,
          jointApplicant: false,
        },
        intro: null,
        declaration: 'I confirm the details in this application are true.',
      })
      const at = eq(applicationFormOptions.entityId, w.victoria.id)
      const kept = await refusedBy(tx, (i) => i.delete(applicationFormOptions).where(at))
      expect(isGuardViolation(kept, 'application_form_options_kept')).toBe(true)
      const same = await refusedBy(tx, (i) =>
        i.update(applicationFormOptions).set({ askEmployer: true }).where(at),
      )
      expect(isGuardViolation(same, 'application_form_options_fixed')).toBe(true)
    }))
})

describe('0065–0066 files held for review (decision 0047)', () => {
  it('a review file lives under review/, may go deleting once attached, and then be deleted', () =>
    withRollback(async (tx) => {
      const { w } = await sentApp(tx)
      const id = await reviewFile(tx, w.org.id)
      const at = and(eq(files.organizationId, w.org.id), eq(files.id, id))
      const readyDelete = await refusedBy(tx, (i) => i.delete(files).where(at))
      expect(isGuardViolation(readyDelete, 'files_attached_kept')).toBe(true)
      const moved = await refusedBy(tx, (i) =>
        i
          .update(files)
          .set({ objectKey: keptKey(w.org.id, id) })
          .where(at),
      )
      expect(moved).toBeInstanceOf(Error)
      await tx.update(files).set({ status: 'deleting' }).where(at)
      await tx.delete(files).where(at)
      expect(await tx.select().from(files).where(at)).toEqual([])
    }))

  it('a kept file still can’t be released or deleted; no uploader only for application files', () =>
    withRollback(async (tx) => {
      const { w } = await sentApp(tx)
      const kept = await createReadyFile(tx, w.org, { uploadedBy: w.grace.user, attached: true })
      const release = await refusedBy(tx, (i) =>
        i.update(files).set({ status: 'deleting' }).where(eq(files.id, kept.id)),
      )
      expect(release).toBeInstanceOf(Error)
      const del = await refusedBy(tx, (i) => i.delete(files).where(eq(files.id, kept.id)))
      expect(isGuardViolation(del, 'files_attached_kept')).toBe(true)
      // Only an application's file may have no uploader.
      const anonymous = await refusedBy(tx, (i) =>
        i.update(files).set({ uploadedByUserId: null }).where(eq(files.id, kept.id)),
      )
      expect(anonymous).toBeInstanceOf(Error)
      // An application file under kept/ breaks the layout.
      const wrong = await refusedBy(tx, async (i) => {
        const id = await reviewFile(i, w.org.id)
        await i
          .update(files)
          .set({ objectKey: keptKey(w.org.id, id) })
          .where(eq(files.id, id))
      })
      expect(wrong).toBeInstanceOf(Error)
      expect(reviewKey('o', 'f')).toBe('review/org/o/f')
    }))

  it('the files sweep removes a released review file, object then row, and leaves the rest', () =>
    withRollback(async (tx) => {
      const { w } = await sentApp(tx)
      const storage = createMemoryStorage()
      const released = await reviewFile(tx, w.org.id)
      const waiting = await reviewFile(tx, w.org.id)
      for (const id of [released, waiting]) {
        await storage.putObject(reviewKey(w.org.id, id), new Uint8Array(4), 'image/jpeg')
      }
      expect(await releaseReviewFiles(tx, w.org.id, [released])).toBe(1)
      const result = await sweepFiles(tx, storage, new Date())
      expect(result.reviewRemoved).toBe(1)
      expect(storage.hasObject(reviewKey(w.org.id, released))).toBe(false)
      expect(storage.hasObject(reviewKey(w.org.id, waiting))).toBe(true)
      const left = await tx
        .select({ id: files.id })
        .from(files)
        .where(eq(files.organizationId, w.org.id))
      expect(left.map((f) => f.id)).toContain(waiting)
      expect(left.map((f) => f.id)).not.toContain(released)
    }))

  it('a review file still named by an application’s details can’t be released (review L2)', () =>
    withRollback(async (tx) => {
      const { w, app } = await sentApp(tx)
      const { fileId } = await submitForTest(tx, app, { withFile: true })
      const at = and(eq(files.organizationId, w.org.id), eq(files.id, fileId ?? ''))
      const early = await refusedBy(tx, (i) =>
        i.update(files).set({ status: 'deleting' }).where(at),
      )
      expect(isGuardViolation(early, 'files_ready_fixed')).toBe(true)
    }))

  it('no submit on a link past its expiry, and the decline note is fixed once decided (L3, L4)', () =>
    withRollback(async (tx) => {
      const { w, app } = await sentApp(tx)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update sales_applications
        set created_at = now() - interval '15 days', expires_at = now() - interval '1 day'
        where id = ${app.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const late = await refusedBy(tx, (i) => submitForTest(i, app))
      expect(isGuardViolation(late, 'sales_applications_status_moves')).toBe(true)

      const fresh = await w.send()
      const freshApp = { id: fresh.application.id, organizationId: w.org.id, projectId: w.vg.id }
      await submitForTest(tx, freshApp)
      await declineApplication(w.graceCtx, {
        id: fresh.application.id,
        expectedVersion: 2,
        reason: 'other',
        note: 'Wanted a 4-bed we don’t build',
      })
      const freshAt = eq(salesApplications.id, fresh.application.id)
      for (const declineNote of ['Something kinder', null]) {
        const edited = await refusedBy(tx, (i) =>
          i
            .update(salesApplications)
            .set({ declineNote, version: sql`${salesApplications.version} + 1` })
            .where(freshAt),
        )
        expect(isGuardViolation(edited, 'sales_applications_fixed'), String(declineNote)).toBe(true)
      }
    }))

  it('the server never writes a file held for review as its own', () =>
    withRollback(async (tx) => {
      const { w } = await sentApp(tx)
      await expect(
        storeGenerated(
          tx,
          { ...w.graceCtx, storage: createMemoryStorage() },
          {
            purpose: 'application_document',
            bytes: new Uint8Array(4),
            contentType: 'image/jpeg',
            name: 'id.jpg',
          },
        ),
      ).rejects.toThrow(/from outside/)
    }))
})

describe('0067–0068: review, Accept and erasure', () => {
  it('an erased submission stays submitted, never moves, and only then loses its details', () =>
    withRollback(async (tx) => {
      const { w, at, app } = await sentApp(tx)
      await submitForTest(tx, app)
      // Fire the deferred checks now, then defer them again: erasure relies on the deferral.
      await tx.execute(sql`set constraints all immediate`)
      await tx.execute(sql`set constraints all deferred`)
      const details = eq(salesApplicationDetails.applicationId, app.id)
      // `not_reviewed` belongs to a submission; a submission is erased for nothing else.
      const wrongReason = await refusedBy(tx, (i) =>
        i
          .update(salesApplications)
          .set({
            erasedAt: sql`now()`,
            erasedReason: 'declined',
            prefillName: null,
            prefillPhone: null,
          })
          .where(at),
      )
      expect(isCheckViolation(wrongReason, 'sales_applications_erased_reason')).toBe(true)
      const noReason = await refusedBy(tx, (i) =>
        i
          .update(salesApplications)
          .set({ erasedAt: sql`now()`, prefillName: null, prefillPhone: null })
          .where(at),
      )
      expect(isCheckViolation(noReason, 'sales_applications_erased_reason')).toBe(true)
      await tx
        .update(salesApplications)
        .set({
          erasedAt: sql`now()`,
          erasedReason: 'not_reviewed',
          prefillName: null,
          prefillPhone: null,
        })
        .where(at)
      const tries: [GuardName, (inner: DbOrTx) => Promise<unknown>][] = [
        [
          'sales_applications_status_moves',
          (i) =>
            i
              .update(salesApplications)
              .set({
                status: 'declined',
                decidedAt: sql`now()`,
                decidedByUserId: w.grace.user.id,
                declineReason: 'incomplete',
              })
              .where(at),
        ],
        [
          'sales_applications_fixed',
          (i) => i.update(salesApplications).set({ erasedReason: 'asked_to_stop' }).where(at),
        ],
      ]
      for (const [guard, write] of tries) {
        const error = await refusedBy(tx, write)
        expect(isGuardViolation(error, guard), guard).toBe(true)
      }
      await tx.delete(salesApplicationDetails).where(details)
      expect(await tx.select().from(salesApplicationDetails).where(details)).toEqual([])
    }))

  it('the sealed number is cleared only on Accept, not while waiting or once declined', () =>
    withRollback(async (tx) => {
      const w = await publicWorld(tx)
      expect((await w.post()).status).toBe(303)
      const at = eq(salesApplicationDetails.applicationId, w.sent.application.id)
      const clear = (i: DbOrTx) =>
        i
          .update(salesApplicationDetails)
          .set({ idNumberCiphertext: null, idNumberKeyId: null, idNumberHash: null })
          .where(at)
      expect(isGuardViolation(await refusedBy(tx, clear), 'sales_application_details_fixed')).toBe(
        true,
      )
      const [row] = await tx
        .select({ version: salesApplications.version })
        .from(salesApplications)
        .where(eq(salesApplications.id, w.sent.application.id))
      await declineApplication(w.graceCtx, {
        id: w.sent.application.id,
        expectedVersion: row?.version ?? 0,
        reason: 'not_a_fit',
      })
      expect(isGuardViolation(await refusedBy(tx, clear), 'sales_application_details_fixed')).toBe(
        true,
      )
    }))
})

describe('0069–0070: kept copies and what Accept clears', () => {
  async function waiting(tx: DbOrTx) {
    const w = await publicWorld(tx)
    expect((await w.post()).status).toBe(303)
    const at = eq(salesApplicationDetails.applicationId, w.sent.application.id)
    const [d] = await tx.select().from(salesApplicationDetails).where(at)
    return { w, at, scanId: d?.idScanFileId ?? '' }
  }

  it('a waiting application keeps its scans and its number whole', () =>
    withRollback(async (tx) => {
      const { at } = await waiting(tx)
      const scanGone = await refusedBy(tx, (i) =>
        i.update(salesApplicationDetails).set({ idScanFileId: null }).where(at),
      )
      expect(isGuardViolation(scanGone, 'sales_application_details_fixed')).toBe(true)
      const half = await refusedBy(tx, (i) =>
        i.update(salesApplicationDetails).set({ idNumberCiphertext: null }).where(at),
      )
      expect(
        isGuardViolation(half, 'sales_application_details_fixed') ||
          isCheckViolation(half, 'sales_application_details_id_number_together'),
      ).toBe(true)
    }))

  it('an erased application keeps none of its details, checked at commit', () =>
    withRollback(async (tx) => {
      const { w } = await waiting(tx)
      const kept = await refusedBy(tx, async (i) => {
        await i
          .update(salesApplications)
          .set({
            erasedAt: sql`now()`,
            erasedReason: 'not_reviewed',
            prefillName: null,
            prefillPhone: null,
          })
          .where(eq(salesApplications.id, w.sent.application.id))
        await i.execute(sql`set constraints sales_applications_erased_clean immediate`)
      })
      expect(isGuardViolation(kept, 'sales_applications_erased_clean')).toBe(true)
    }))

  it('a kept copy names a held file, settles only to ready, and holds its file until then', () =>
    withRollback(async (tx) => {
      const { w, scanId } = await waiting(tx)
      const [held] = await heldReviewFiles(tx, w.org.id, [scanId])
      if (!held) throw new Error('no held scan')
      const grace = { organizationId: w.org.id, user: w.grace.user }
      const buyer = await createBuyer(tx, w.org, { name: 'Chidi Eze' })
      // A copy of something that isn't held for review.
      const plain = await createReadyFile(tx, w.org, { uploadedBy: w.grace.user })
      const wrong = await refusedBy(tx, (i) =>
        recordReviewCopies(i, grace, [{ ...held, id: plain.id }], 'kyc_document'),
      )
      expect(isGuardViolation(wrong, 'files_copy_source')).toBe(true)
      const [copy] = await recordReviewCopies(tx, grace, [held], 'kyc_document')
      const copyAt = eq(files.id, copy?.keptId ?? '')
      const tries: [GuardName, (inner: DbOrTx) => Promise<unknown>][] = [
        ['files_copy_settles', (i) => i.update(files).set({ status: 'deleting' }).where(copyAt)],
        ['files_copy_settles', (i) => i.update(files).set({ sizeBytes: 1 }).where(copyAt)],
        [
          'files_copy_settles',
          (i) => i.update(files).set({ copiedFromFileId: plain.id }).where(copyAt),
        ],
        // The scan stays held while its copy is unsettled (cleared from the details first).
        [
          'files_copy_settles',
          async (i) => {
            await i
              .update(salesApplications)
              .set({
                status: 'accepted',
                decidedAt: sql`now()`,
                decidedByUserId: w.grace.user.id,
                contactId: buyer.id,
              })
              .where(eq(salesApplications.id, w.sent.application.id))
            await i
              .update(salesApplicationDetails)
              .set({
                idScanFileId: null,
                idNumberCiphertext: null,
                idNumberKeyId: null,
                idNumberHash: null,
              })
              .where(eq(salesApplicationDetails.applicationId, w.sent.application.id))
            await releaseReviewFiles(i, w.org.id, [scanId])
          },
        ],
      ]
      for (const [guard, write] of tries) {
        const error = await refusedBy(tx, write)
        expect(isGuardViolation(error, guard), `${guard}: ${String(error)}`).toBe(true)
      }
      await tx.update(files).set({ status: 'ready' }).where(copyAt)
      const settledAgain = await refusedBy(tx, (i) =>
        i.update(files).set({ status: 'copying' }).where(copyAt),
      )
      expect(isGuardViolation(settledAgain, 'files_copy_settles')).toBe(true)
    }))
})
