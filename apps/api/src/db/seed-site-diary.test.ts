import { addDays, isEntryDateAllowed, isSunday, lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { seedDefaultRules } from '@/modules/approval-rules/approval-rules.service'
import { createMemoryStorage } from '@/storage/memory-driver'
import { withRollback } from '@/test/db'
import { createEntity, createMember, createOrganization } from '@/test/factories'
import { clientAs } from '@/test/router-client'
import type { DbOrTx } from './client'
import { diaryEntries, memberProjectLimits } from './schema'
import { seedLand } from './seed-land'
import { seedProjects } from './seed-projects'
import { seedSiteDiary, seedTimesOf } from './seed-site-diary'
import { diarySeeds } from './seed-site-diary-data'

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  const company = async (name: string) => {
    const e = await createEntity(tx, org, { name })
    return { id: e.id, name: e.name }
  }
  const companies = {
    victoria: await company('Victoria Gardens Dev. Ltd'),
    parkview: await company('Parkview Residences SPV Ltd'),
    lekki: await company('Lekki Pearl Estates Ltd'),
  }
  const ngozi = await createMember(tx, org, { role: 'land_legal', name: 'Ngozi Adeyemi' })
  const aisha = await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
  const kunle = await createMember(tx, org, { role: 'project_manager', name: 'Kunle Ojo' })
  const halima = await createMember(tx, org, { role: 'project_manager', name: 'Halima Yusuf' })
  await seedDefaultRules(tx, org.id, org.ownerMemberId)
  const storage = createMemoryStorage()
  await seedLand(tx, {
    organizationId: org.id,
    companies,
    officer: ngozi.user,
    approvers: { finance: aisha.user, owner: org.owner },
    storage,
  })
  const seeded = await seedProjects(tx, {
    organizationId: org.id,
    companies,
    manager: kunle.user,
    storage,
  })
  const vg = seeded.find((p) => p.name === 'Victoria Gardens Phase 2')?.id ?? ''
  await tx
    .insert(memberProjectLimits)
    .values({ organizationId: org.id, memberId: halima.member.id, projectId: vg })
  const input = { organizationId: org.id, halima: halima.user, kunle: kunle.user, storage }
  return { org, kunle, halima, storage, input }
}

// Each test builds the land, projects and diary seeds: well under a second alone, but slower
// when the whole suite runs beside the web and shared tests.
describe('seedSiteDiary', { timeout: 20_000 }, () => {
  it('shows Halima only Victoria Gardens Phase 2, in Projects, the diary and Home', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedSiteDiary(tx, w.input)
      const { client } = clientAs(tx, w.halima.user, { storage: w.storage })
      const names = ['Victoria Gardens Phase 2']
      expect((await client.projects.list({})).items.map((p) => p.name)).toEqual(names)
      expect((await client.projects.options({})).items.map((p) => p.name)).toEqual(names)
      const diary = await client.projects.diary.list({ pageSize: 30 })
      expect(new Set(diary.items.map((i) => i.project.name))).toEqual(new Set(names))
      expect(diary.items.filter((i) => i.queued)).toHaveLength(2)
      expect(diary.items.some((i) => i.entryOn < i.savedOnDeviceAt.slice(0, 10))).toBe(true)
      const home = await client.projects.home({ view: 'pm' })
      expect(JSON.stringify(home)).not.toMatch(/Parkview|Lekki/)
      expect(home.pm?.issues).toEqual({ open: 1, byType: { safety: 1, quality: 0, other: 0 } })
    }))

  it('gives Kunle’s Home the board’s numbers and queue items', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      await seedSiteDiary(tx, w.input)
      const { client } = clientAs(tx, w.kunle.user, { storage: w.storage })
      const home = await client.projects.home({ view: 'pm' })
      expect(home.pm?.onSite).toMatchObject({ workersToday: 28, entriesToday: 2 })
      expect(home.pm?.todayOnSite?.map((t) => t.project.name)).toEqual([
        'Parkview Residences',
        'Parkview Residences',
      ])
      const items = home.pm?.siteQueue?.items ?? []
      const missing = items.filter((i) => i.kind === 'diary_missing').map((i) => i.projectName)
      const yesterday = addDays(lagosTodayIso(), -1)
      expect(missing).toEqual(isSunday(yesterday) ? [] : ['Lekki Pearl'])
      expect(items.filter((i) => i.kind === 'issue_open')).toMatchObject([
        {
          issueType: 'safety',
          tone: 'rose',
          days: 3,
          description: 'Scaffold on Block B missing toe boards',
          areaName: 'Block B',
        },
      ])
      const issues = await client.projects.issues.list({ status: 'resolved' })
      expect(issues.items).toMatchObject([{ type: 'quality', resolvedBy: { name: 'Kunle Ojo' } }])
      const delays = await client.projects.diary.list({ filter: 'delays', pageSize: 30 })
      expect(
        delays.items
          .filter((i) => i.delay?.reason === 'materials')
          .map((i) => i.delay?.minutesLost),
      ).toEqual([480, 480])
    }))

  it('runs again without a second entry', () =>
    withRollback(async (tx) => {
      const w = await world(tx)
      const first = await seedSiteDiary(tx, w.input)
      expect(await seedSiteDiary(tx, w.input)).toBe(0)
      const rows = await tx
        .select()
        .from(diaryEntries)
        .where(eq(diaryEntries.organizationId, w.org.id))
      expect(rows).toHaveLength(first)
    }))
})

// Lagos is UTC+1 all year. 00:05 and 00:59 are the hour the fixed "midnight plus a minute" broke.
describe('seedTimesOf', () => {
  it.each(['00:05', '00:59', '12:00', '23:59'])(
    'keeps every entry saved and received in its window at %s Lagos',
    (time) => {
      const now = new Date(`2026-12-01T${time}:00+01:00`)
      const today = lagosTodayIso(now)
      for (const [index, spec] of diarySeeds(today).entries()) {
        const { savedAt, receivedAt } = seedTimesOf(spec, now, index % 3)
        const entryOn = addDays(today, -spec.daysAgo)
        expect(savedAt.getTime()).toBeLessThanOrEqual(receivedAt.getTime())
        expect(receivedAt.getTime()).toBeLessThanOrEqual(now.getTime())
        expect(isEntryDateAllowed(entryOn, savedAt)).toBe(true)
        if (spec.daysAgo === 0) {
          expect([lagosTodayIso(savedAt), lagosTodayIso(receivedAt)]).toEqual([today, today])
        }
      }
    },
  )

  it(
    'seeds through the real services five minutes after Lagos midnight',
    () =>
      withRollback(async (tx) => {
        const w = await world(tx)
        const now = new Date(`${lagosTodayIso()}T00:05:00+01:00`)
        const made = await seedSiteDiary(tx, { ...w.input, now })
        expect(made).toBe(diarySeeds(lagosTodayIso(now)).length)
      }),
    20_000,
  )
})
