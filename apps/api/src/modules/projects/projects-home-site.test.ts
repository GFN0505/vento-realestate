import { addDays, lagosTodayIso, weekStartOf, workersToday } from '@vento/shared'
import { describe, expect, it } from 'vitest'
import { withRollback } from '@/test/db'
import { createDiaryEntry, createIssue, createProject } from '@/test/factories'
import { diaryWorld } from './diary.test-world'
import { projectsHome } from './projects-home.service'

const today = lagosTodayIso()
/** The latest Tuesday up to today, so its Monday is within the 7-day entry window. */
const tuesday = addDays(weekStartOf(today), today === weekStartOf(today) ? -6 : 1)
const monday = addDays(tuesday, -1)

describe('projects.home: site diary parts', () => {
  it('sums each area’s latest count per project, with yesterday and this week’s delays', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const parkview = await createProject(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Residences',
        status: 'in_construction',
      })
      // Spread over the time since Lagos midnight (Lagos is UTC+1, no DST) so every entry is
      // today whatever the hour the suite runs; a fixed "5 hours ago" fell on yesterday before 05:00.
      const now = Date.now()
      const midnight = new Date(`${lagosTodayIso(new Date(now))}T00:00:00+01:00`).getTime()
      const at = (minutesAgo: number) => new Date(now - ((now - midnight) * minutesAgo) / 300)
      const entries = [
        { areaId: w.area('Block A'), workers: 30, savedAt: at(300) },
        { areaId: w.area('Block A'), workers: 42, savedAt: at(60) },
        { areaId: w.area('Block B'), workers: 12, savedAt: at(120) },
        { areaId: null, workers: 5, savedAt: at(30) },
      ]
      const made = []
      for (const e of entries) {
        made.push(
          await createDiaryEntry(tx, w.org, w.vg, {
            areaId: e.areaId,
            workers: e.workers,
            savedOnDeviceAt: e.savedAt,
            receivedAt: e.savedAt,
          }),
        )
      }
      await createDiaryEntry(tx, w.org, parkview, {
        workers: 25,
        delay: { reason: 'power', minutesLost: 120 },
      })
      const yesterday = new Date(Date.now() - 86_400_000)
      await createDiaryEntry(tx, w.org, w.vg, {
        workers: 79,
        savedOnDeviceAt: yesterday,
        receivedAt: yesterday,
        delay: { reason: 'materials', minutesLost: 480 },
      })
      const home = await projectsHome(await w.ctxOf(w.kunle.user), { view: 'pm' })
      const vgToday = workersToday(
        made.map((m) => ({
          id: m.id,
          areaId: m.areaId,
          workers: m.workers,
          savedAt: m.savedOnDeviceAt,
        })),
      )
      expect(vgToday).toBe(42 + 12 + 5)
      const delaysThisWeek = weekStartOf(today) <= lagosTodayIso(yesterday) ? 2 : 1
      expect(home.pm?.onSite).toEqual({
        workersToday: vgToday + 25,
        perProject: [
          { projectId: w.vg.id, name: 'Victoria Gardens Phase 2', workers: vgToday },
          { projectId: parkview.id, name: 'Parkview Residences', workers: 25 },
        ],
        yesterdayWorkers: 79,
        delaysThisWeek,
        entriesToday: 5,
      })
      expect(home.pm?.todayOnSite?.map((t) => t.workers)).toEqual([25, 5, 42, 12, 30])
      const one = await projectsHome(await w.ctxOf(w.kunle.user), {
        view: 'pm',
        projectId: parkview.id,
      })
      expect(one.pm?.onSite?.workersToday).toBe(25)
    }))

  it('gives each of today’s entries the time it was written on the phone', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const savedOnDeviceAt = new Date(Date.now() - 2 * 60_000)
      await createDiaryEntry(tx, w.org, w.vg, {
        workers: 18,
        savedOnDeviceAt,
        receivedAt: new Date(),
      })

      const home = await projectsHome(await w.ctxOf(w.kunle.user), { view: 'pm' })

      const entry = home.pm?.todayOnSite?.find((t) => t.workers === 18)
      expect(entry?.savedOnDeviceAt).toBe(savedOnDeviceAt.toISOString())
    }))

  it('owes a diary for yesterday only on projects in construction, and never for a Sunday', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      await createProject(tx, w.org, {
        entityId: w.lekki.id,
        name: 'Lekki Pearl',
        status: 'in_construction',
      })
      await createProject(tx, w.org, { entityId: w.lekki.id, name: 'Abuja Heights' })
      await createDiaryEntry(tx, w.org, w.vg, { entryOn: monday })
      const ctx = await w.ctxOf(w.kunle.user)
      const missing = async (on: string) =>
        (await projectsHome(ctx, { view: 'pm' }, on)).pm?.siteQueue?.items
          .filter((i) => i.kind === 'diary_missing')
          .map((i) => [i.projectName, i.due, i.tone])
      expect(await missing(tuesday)).toEqual([['Lekki Pearl', monday, 'amber']])
      // Monday's yesterday is a Sunday: nothing is owed.
      expect(await missing(monday)).toEqual([])
    }))

  it('queues open issues, rose for safety, and counts them by type', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000)
      const scaffold = await createDiaryEntry(tx, w.org, w.vg, {
        areaId: w.area('Block B'),
        savedOnDeviceAt: threeDaysAgo,
        receivedAt: threeDaysAgo,
      })
      await createIssue(tx, w.org, scaffold, { raisedAt: threeDaysAgo })
      await createIssue(tx, w.org, await createDiaryEntry(tx, w.org, w.vg), {
        type: 'quality',
        description: 'Honeycombing on column C4',
      })
      const home = await projectsHome(await w.ctxOf(w.kunle.user), { view: 'pm' })
      expect(home.pm?.issues).toEqual({ open: 2, byType: { safety: 1, quality: 1, other: 0 } })
      const issues = home.pm?.siteQueue?.items.filter((i) => i.kind === 'issue_open')
      expect(issues).toMatchObject([
        {
          issueType: 'safety',
          tone: 'rose',
          days: 3,
          areaName: 'Block B',
          description: 'Scaffold on Block B missing toe boards',
          due: lagosTodayIso(threeDaysAgo),
        },
        { issueType: 'quality', tone: 'amber', days: 0 },
      ])
    }))

  it('shows Halima and Funmi only their own scope', () =>
    withRollback(async (tx) => {
      const w = await diaryWorld(tx)
      const parkview = await createProject(tx, w.org, {
        entityId: w.parkview.id,
        name: 'Parkview Residences',
        status: 'in_construction',
      })
      await createDiaryEntry(tx, w.org, w.vg, { workers: 40 })
      await createDiaryEntry(tx, w.org, parkview, { workers: 25 })
      const halima = await projectsHome(await w.ctxOf(w.halima.user), { view: 'pm' })
      expect(halima.pm?.onSite?.workersToday).toBe(40)
      const funmi = await projectsHome(await w.ctxOf(w.funmi.user), { view: 'pm' })
      expect(funmi.pm?.onSite?.workersToday).toBe(25)
      expect(JSON.stringify(funmi.pm?.todayOnSite)).not.toContain('Victoria')
    }))
})
