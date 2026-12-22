import { type CreateDiaryEntryInput, lagosTodayIso } from '@vento/shared'
import type { DbOrTx } from '@/db/client'
import { projectAreas } from '@/db/schema'
import {
  createDiaryEntry,
  createIssue,
  createMember,
  createPhotoFiles,
  createProject,
  type TestUser,
} from '@/test/factories'
import { type ProjectsClient, projectsWorld } from './projects.test-world'

// The site diary tests' world: projectsWorld (Kunle, Funmi, three companies, one bucket) plus
// Victoria Gardens Phase 2 in construction with Blocks A–C, and Halima Yusuf, a project manager
// limited to it. `photos(user, n)` uploads n site-photo pairs by that person into the shared
// bucket (not attached), as the outbox would before saving.

export async function diaryWorld(tx: DbOrTx) {
  const w = await projectsWorld(tx)
  const vg = await createProject(tx, w.org, {
    entityId: w.victoria.id,
    name: 'Victoria Gardens Phase 2',
    status: 'in_construction',
  })
  const areas = await tx
    .insert(projectAreas)
    .values(
      ['Block A', 'Block B', 'Block C'].map((name, i) => ({
        organizationId: w.org.id,
        projectId: vg.id,
        name,
        sortOrder: i,
      })),
    )
    .returning()
  const area = (name: string): string => areas.find((a) => a.name === name)?.id ?? ''
  const halima = await createMember(tx, w.org, {
    role: 'project_manager',
    name: 'Halima Yusuf',
    projectIds: [vg.id],
  })
  const photos = async (user: TestUser, n: number) => {
    const out = []
    for (let position = 0; position < n; position++) {
      const files = await createPhotoFiles(tx, w.org, { uploadedBy: user, storage: w.storage })
      out.push({
        position,
        ...files,
        takenAt: null,
        timeSource: null,
        location: null,
        locationSource: 'none' as const,
      })
    }
    return out
  }
  return { ...w, vg, area, halima, photos, halimaClient: w.as(halima.user) }
}

export type DiaryWorld = Awaited<ReturnType<typeof diaryWorld>>

/** A new entry by `user` on `projectId`, saved now, with any field replaced. */
export function entryInput(
  user: { id: string },
  projectId: string,
  overrides: Partial<CreateDiaryEntryInput> = {},
): CreateDiaryEntryInput {
  return {
    clientId: crypto.randomUUID(),
    expectedUserId: user.id,
    projectId,
    areaId: null,
    entryOn: lagosTodayIso(),
    workDone: 'Concrete pour on the first-floor slab',
    phraseKeys: ['concrete_pour'],
    workers: 42,
    delay: null,
    location: null,
    savedOnDeviceAt: new Date().toISOString(),
    queued: false,
    photos: [],
    issue: null,
    ...overrides,
  }
}

/** Every diary and issue procedure, aimed at one entry, its photo and its issue. */
export function diaryCalls(ids: {
  project: string
  entry: string
  photo: string
  issue: string
  user: string
}): [string, (c: ProjectsClient) => Promise<unknown>][] {
  return [
    ['diary.get', (c) => c.projects.diary.get({ id: ids.entry })],
    [
      'diary.create',
      (c) =>
        c.projects.diary.create({
          clientId: crypto.randomUUID(),
          expectedUserId: ids.user,
          projectId: ids.project,
          areaId: null,
          entryOn: lagosTodayIso(),
          workDone: 'Blockwork',
          workers: 3,
          delay: null,
          location: null,
          savedOnDeviceAt: new Date().toISOString(),
          queued: false,
        }),
    ],
    [
      'diary.update',
      (c) => c.projects.diary.update({ id: ids.entry, expectedVersion: 1, workers: 9 }),
    ],
    ['diary.archive', (c) => c.projects.diary.archive({ id: ids.entry })],
    ['diary.restore', (c) => c.projects.diary.restore({ id: ids.entry })],
    [
      'diary.photoLink',
      (c) => c.projects.diary.photoLink({ photoId: ids.photo, disposition: 'inline' }),
    ],
    [
      'diary.hidePhoto',
      (c) => c.projects.diary.hidePhoto({ photoId: ids.photo, reason: 'A face is visible' }),
    ],
    ['diary.restorePhoto', (c) => c.projects.diary.restorePhoto({ photoId: ids.photo })],
    ['issues.get', (c) => c.projects.issues.get({ id: ids.issue })],
    ['issues.resolve', (c) => c.projects.issues.resolve({ id: ids.issue })],
    ['issues.reopen', (c) => c.projects.issues.reopen({ id: ids.issue })],
  ]
}

/** An entry on the project with one photo and an open issue on it, by the owner. */
export async function diaryFixture(
  tx: DbOrTx,
  org: Parameters<typeof createDiaryEntry>[1],
  projectId: string,
) {
  const entry = await createDiaryEntry(tx, org, { id: projectId }, { photos: 1 })
  const photo = entry.photos[0]?.id ?? ''
  const issue = await createIssue(tx, org, entry, { photoId: photo })
  return { project: projectId, entry: entry.id, photo, issue: issue.id, user: org.owner.id }
}
