import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, diaryEntries, diaryPhotos, projectIssues } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createEntity, createOrganization, createProject, setOverride } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { diaryCalls, diaryFixture, diaryWorld } from './diary.test-world'

// projectScope on every diary and issue procedure: company limits (Funmi), project limits
// (Halima), and the feature gate.

async function diaryRowsOf(tx: DbOrTx, organizationId: string) {
  return {
    entries: await tx
      .select()
      .from(diaryEntries)
      .where(eq(diaryEntries.organizationId, organizationId)),
    photos: await tx
      .select()
      .from(diaryPhotos)
      .where(eq(diaryPhotos.organizationId, organizationId)),
    issues: await tx
      .select()
      .from(projectIssues)
      .where(eq(projectIssues.organizationId, organizationId)),
    audit: (
      await tx.select().from(auditEvents).where(eq(auditEvents.organizationId, organizationId))
    ).length,
  }
}

describe('site diary scope', () => {
  it('answers NOT_FOUND to Funmi (Parkview only) for Victoria Gardens’ diary, writing nothing', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const ids = { ...(await diaryFixture(tx, w.org, w.vg.id)), user: w.funmi.user.id }
      const before = await diaryRowsOf(tx, w.org.id)
      const funmi = w.as(w.funmi.user)
      for (const [name, call] of diaryCalls(ids)) {
        await expect(call(funmi), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      expect(await diaryRowsOf(tx, w.org.id)).toEqual(before)
    }))

  it('shows Halima only her project, and NOT_FOUND for the rest of her company and others', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const phase3 = await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Victoria Gardens Phase 3',
        status: 'in_construction',
      })
      const parkview = await createProject(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview',
        status: 'in_construction',
      })
      const mine = await diaryFixture(tx, w.org, w.vg.id)
      const targets = [
        await diaryFixture(tx, w.org, phase3.id),
        await diaryFixture(tx, w.org, parkview.id),
      ]
      const before = await diaryRowsOf(tx, w.org.id)
      for (const ids of targets) {
        for (const [name, call] of diaryCalls({ ...ids, user: w.halima.user.id })) {
          await expect(call(w.halimaClient), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
        }
      }
      expect(await diaryRowsOf(tx, w.org.id)).toEqual(before)
      const list = await w.halimaClient.projects.diary.list({})
      expect(list.items.map((i) => i.id)).toEqual([mine.entry])
      const issues = await w.halimaClient.projects.issues.list({})
      expect(issues.items.map((i) => i.id)).toEqual([mine.issue])
      const home = await w.halimaClient.projects.home({ view: 'pm' })
      expect(home.pm?.issues?.open).toBe(1)
      expect(JSON.stringify(home)).not.toMatch(/Phase 3|Parkview/)
    }))

  it('answers NOT_FOUND to every diary procedure, and leaves Home’s parts null, without the feature', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await setOverride(tx, org, { kind: 'release', key: 'projects.site_diary', enabled: false })
      const entity = await createEntity(tx, org)
      const project = await createProject(tx, org, {
        entityId: entity.id,
        status: 'in_construction',
      })
      const ids = await diaryFixture(tx, org, project.id)
      const { client } = clientAs(tx, org.owner)
      for (const [name, call] of [
        ...diaryCalls(ids),
        ['diary.setup', (c) => c.projects.diary.setup({})],
        ['diary.list', (c) => c.projects.diary.list({})],
        ['issues.list', (c) => c.projects.issues.list({})],
      ] as ReturnType<typeof diaryCalls>) {
        await expect(call(client), name).rejects.toMatchObject({ code: 'NOT_FOUND' })
      }
      const home = await client.projects.home({ view: 'pm' })
      expect(home.pm).toMatchObject({
        onSite: null,
        issues: null,
        todayOnSite: null,
        siteQueue: null,
      })
    }))
})
