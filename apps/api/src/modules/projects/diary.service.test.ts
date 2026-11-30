import { addDays, lagosTodayIso } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, diaryPhotos } from '@/db/schema'
import { withRollback } from '@/test/db'
import { createDiaryEntry, createIssue, createProject } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { diaryWorld, entryInput } from './diary.test-world'

const linkEvents = (tx: Parameters<typeof diaryWorld>[0], organizationId: string) =>
  tx
    .select({ metadata: auditEvents.metadata })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.organizationId, organizationId),
        eq(auditEvents.action, 'projects.file.link_issued'),
      ),
    )

describe('projects.diary.setup', () => {
  it('offers open projects in scope, in construction first, with each area’s last count', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Abuja Heights' })
      await createProject(tx, w.org, {
        entityId: w.victoria.id,
        name: 'Old estate',
        status: 'handed_over',
      })
      await createProject(tx, w.org, { entityId: w.victoria.id, name: 'Gone', archived: true })
      const today = lagosTodayIso()
      const old = new Date(Date.now() - 2 * 86_400_000)
      await createDiaryEntry(tx, w.org, w.vg, {
        areaId: w.area('Block B'),
        workers: 30,
        savedOnDeviceAt: old,
        receivedAt: old,
      })
      await createDiaryEntry(tx, w.org, w.vg, { areaId: w.area('Block B'), workers: 38 })
      await createDiaryEntry(tx, w.org, w.vg, { workers: 4 })
      const setup = await w.client.projects.diary.setup({})
      expect(setup.projects.map((p) => p.name)).toEqual([
        'Victoria Gardens Phase 2',
        'Abuja Heights',
      ])
      const vg = setup.projects[0]
      expect(vg?.areas.map((a) => a.name)).toEqual(['Block A', 'Block B', 'Block C'])
      expect(vg?.lastWorkers).toEqual(
        expect.arrayContaining([
          { areaId: w.area('Block B'), workers: 38, on: today },
          { areaId: null, workers: 4, on: today },
        ]),
      )
      expect(setup).toMatchObject({ today, maxPhotos: 10, backDays: 7 })
      expect((await w.halimaClient.projects.diary.setup({})).projects.map((p) => p.name)).toEqual([
        'Victoria Gardens Phase 2',
      ])
    }))

  it('orders the phrases by this organization’s use, then the catalog', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      for (const keys of [['plastering'], ['plastering', 'blockwork'], ['diesel_delivered']]) {
        await w.client.projects.diary.create(
          entryInput(w.kunle.user, w.vg.id, {
            phraseKeys: keys as ['plastering'],
          }),
        )
      }
      const { phrases } = await w.client.projects.diary.setup({})
      expect(phrases.slice(0, 5)).toEqual([
        'plastering',
        'blockwork',
        'diesel_delivered',
        'concrete_pour',
        'materials_delivered',
      ])
    }))
})

describe('projects.diary.list', () => {
  it('filters delays, issues and mine, newest day first, and leaves archived entries out', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const today = lagosTodayIso()
      const yesterday = new Date(Date.now() - 86_400_000)
      const delayed = await createDiaryEntry(tx, w.org, w.vg, {
        author: w.halima.user,
        delay: { reason: 'materials', minutesLost: 480 },
        savedOnDeviceAt: yesterday,
        receivedAt: yesterday,
      })
      const withIssue = await createDiaryEntry(tx, w.org, w.vg, { author: w.kunle.user })
      await createIssue(tx, w.org, withIssue)
      await createDiaryEntry(tx, w.org, w.vg, { author: w.kunle.user, archived: true })
      const ids = async (filter: 'all' | 'delays' | 'issues' | 'mine') =>
        (await w.halimaClient.projects.diary.list({ filter })).items.map((i) => i.id)
      expect(await ids('all')).toEqual([withIssue.id, delayed.id])
      expect(await ids('delays')).toEqual([delayed.id])
      expect(await ids('issues')).toEqual([withIssue.id])
      expect(await ids('mine')).toEqual([delayed.id])
      const page = await w.client.projects.diary.list({ from: today, to: today })
      expect(page).toMatchObject({
        total: 1,
        items: [{ issue: { type: 'safety', status: 'open' } }],
      })
      expect(addDays(today, -1)).toBe(delayed.entryOn)
    }))

  it('intersects the project and company filters with scope: outside it is an empty list', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const parkview = await createProject(tx, w.org, { entityId: w.parkview.id, name: 'Parkview' })
      await createDiaryEntry(tx, w.org, parkview)
      await createDiaryEntry(tx, w.org, w.vg)
      expect((await w.halimaClient.projects.diary.list({ projectId: parkview.id })).total).toBe(0)
      expect((await w.halimaClient.projects.diary.list({ entityId: w.parkview.id })).total).toBe(0)
      expect((await w.halimaClient.projects.diary.list({})).total).toBe(1)
      const funmi = w.as(w.funmi.user)
      expect((await funmi.projects.diary.list({})).items.map((i) => i.project.name)).toEqual([
        'Parkview',
      ])
    }))

  it('keeps 30 rows with thumbnails under 50 KB, signing them in one audited batch', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      for (let i = 0; i < 30; i++) {
        await createDiaryEntry(tx, w.org, w.vg, {
          photos: i < 5 ? 3 : 0,
          workDone: 'Blockwork on the ground floor, '.repeat(20),
        })
      }
      const before = (await linkEvents(tx, w.org.id)).length
      const page = await w.client.projects.diary.list({ pageSize: 30 })
      expect(page.items).toHaveLength(30)
      expect(page.items[0]?.workDone.length).toBeLessThanOrEqual(280)
      expect(new TextEncoder().encode(JSON.stringify(page)).length).toBeLessThan(50 * 1024)
      const events = await linkEvents(tx, w.org.id)
      expect(events.length - before).toBe(1)
      expect(events.at(-1)?.metadata).toMatchObject({ purpose: 'site_photo', count: 15 })
    }))
})

describe('projects.diary.get and photoLink', () => {
  it('shows a hidden photo without a link, and refuses a link to it', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const entry = await createDiaryEntry(tx, w.org, w.vg, { photos: 2 })
      const [first, second] = entry.photos
      await tx
        .update(diaryPhotos)
        .set({ hiddenAt: new Date(), hiddenByUserId: w.org.owner.id, hiddenReason: 'Face visible' })
        .where(eq(diaryPhotos.id, first?.id ?? ''))
      const detail = await w.client.projects.diary.get({ id: entry.id })
      expect(detail.photoCount).toBe(1)
      expect(detail.photos.map((p) => [p.hidden?.reason ?? null, Boolean(p.thumbUrl)])).toEqual([
        ['Face visible', false],
        [null, true],
      ])
      await expect(
        w.client.projects.diary.photoLink({ photoId: first?.id ?? '', disposition: 'inline' }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const link = await w.client.projects.diary.photoLink({
        photoId: second?.id ?? '',
        disposition: 'attachment',
      })
      expect(Date.parse(link.expiresAt) - Date.now()).toBeLessThanOrEqual(300_000)
      expect((await linkEvents(tx, w.org.id)).at(-1)?.metadata).toMatchObject({
        purpose: 'site_photo',
        disposition: 'attachment',
        count: 1,
      })
    }))

  it('limits photo links like Land’s: 60 in 10 minutes, then TOO_MANY_REQUESTS', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const entry = await createDiaryEntry(tx, w.org, w.vg, { photos: 1 })
      const { client } = clientAs(tx, w.kunle.user, { storage: w.storage, rateLimit: true })
      const photoId = entry.photos[0]?.id ?? ''
      for (let i = 0; i < 60; i++) {
        await client.projects.diary.photoLink({ photoId, disposition: 'inline' })
      }
      await expect(
        client.projects.diary.photoLink({ photoId, disposition: 'inline' }),
      ).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' })
    }))
})
