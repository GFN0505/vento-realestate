import { createHash } from 'node:crypto'
import { addDays, createDiaryEntryInput, lagosTodayIso } from '@vento/shared'
import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import { loadMembership, type ServiceContext } from '@/access/context'
import { env } from '@/env'
import { assertLocalOnly } from '@/lib/local-only'
import { createDiaryEntry } from '@/modules/projects/diary-create.service'
import { resolveIssue } from '@/modules/projects/issues.service'
import { availabilityForOrganization } from '@/platform/snapshot'
import { incomingKey, type Storage } from '@/storage'
import type { DbOrTx } from './client'
import { sampleJpeg } from './sample-files'
import { diaryEntries, files, projectAreas, projects } from './schema'
import { type DiarySeed, diarySeeds } from './seed-site-diary-data'

// The golden thread's site diary (plan §10), written through the real services as Halima and
// Kunle, so the audit trail, photos and issues are exactly what the app writes. Run after the
// projects and project limits. Safe to run again: an entry whose phone id is stored is skipped
// (the service would replay it anyway, but its photos would be uploaded for nothing).

type Person = { id: string; name: string; email: string }

export type SiteDiarySeedInput = {
  organizationId: string
  halima: Person
  kunle: Person
  storage: Storage
}

const HOUR = 3_600_000
const PHOTO_COLOURS: [number, number, number][] = [
  [176, 160, 140],
  [120, 130, 150],
  [150, 120, 90],
]

async function contextOf(tx: DbOrTx, input: SiteDiarySeedInput, person: Person) {
  const membership = await loadMembership(tx, person.id, input.organizationId)
  if (membership?.organizationId !== input.organizationId) {
    throw new Error(`${person.name} is not a member of the seed organization`)
  }
  return {
    db: tx,
    organizationId: input.organizationId,
    organizationName: membership.organizationName,
    user: person,
    member: membership.member,
    sessionId: null,
    features: await availabilityForOrganization(tx, input.organizationId),
    storage: input.storage,
  } satisfies ServiceContext
}

/** A small solid-colour JPEG (no metadata, as the phone makes them) and its thumbnail. */
async function samplePhoto(tx: DbOrTx, input: SiteDiarySeedInput, by: Person, n: number) {
  const make = async (bytes: Uint8Array, name: string) => {
    const [idRow] = (await tx.execute<{ id: string }>(sql`select uuidv7() as id`)).rows
    if (!idRow) throw new Error('uuidv7() returned nothing')
    const key = incomingKey(input.organizationId, idRow.id)
    await input.storage.putObject(key, bytes, 'image/jpeg')
    await tx.insert(files).values({
      id: idRow.id,
      organizationId: input.organizationId,
      purpose: 'site_photo',
      status: 'ready',
      objectKey: key,
      originalName: name,
      declaredType: 'image/jpeg',
      contentType: 'image/jpeg',
      sizeBytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
      uploadedByUserId: by.id,
      completedAt: new Date(),
    })
    return idRow.id
  }
  const colour = PHOTO_COLOURS[n % PHOTO_COLOURS.length] ?? [128, 128, 128]
  return {
    fileId: await make(sampleJpeg(colour, 160, 120), 'site-photo.jpg'),
    thumbFileId: await make(sampleJpeg(colour, 40, 32), 'site-photo-thumb.jpg'),
  }
}

/**
 * When the entry reached Vento: 17:00 in Lagos on the day it was saved (16:00 UTC), or, for
 * today, a few minutes ago (never before Lagos midnight).
 */
function receivedAtOf(spec: DiarySeed, today: string, now: Date, index: number): Date {
  const savedDay = addDays(today, -spec.daysAgo + (spec.loggedLate ?? 0))
  if (savedDay !== today) return new Date(`${savedDay}T16:00:00Z`)
  const midnight = Date.parse(`${today}T00:00:00+01:00`)
  return new Date(
    Math.max(now.getTime() - (60 - index * 10) * 60_000, midnight + 60_000 * (index + 1)),
  )
}

export async function seedSiteDiary(db: DbOrTx, input: SiteDiarySeedInput): Promise<number> {
  assertLocalOnly({ ...env, CI: process.env.CI })
  const today = lagosTodayIso()
  const now = new Date()
  const specs = diarySeeds(today)
  return db.transaction(async (tx) => {
    const stored = new Set(
      (
        await tx
          .select({ clientId: diaryEntries.clientId })
          .from(diaryEntries)
          .where(
            and(
              eq(diaryEntries.organizationId, input.organizationId),
              inArray(
                diaryEntries.clientId,
                specs.map((s) => s.clientId),
              ),
            ),
          )
      ).map((r) => r.clientId),
    )
    const projectRows = await tx
      .select({ id: projects.id, name: projects.name })
      .from(projects)
      .where(and(eq(projects.organizationId, input.organizationId), isNull(projects.archivedAt)))
    const projectId = new Map(projectRows.map((p) => [p.name, p.id]))
    const areaRows = await tx
      .select({ id: projectAreas.id, projectId: projectAreas.projectId, name: projectAreas.name })
      .from(projectAreas)
      .where(eq(projectAreas.organizationId, input.organizationId))
    const contexts = {
      halima: await contextOf(tx, input, input.halima),
      kunle: await contextOf(tx, input, input.kunle),
    }
    let made = 0
    let photoCount = 0
    for (const [index, spec] of specs.entries()) {
      if (stored.has(spec.clientId)) continue
      const project = projectId.get(spec.project)
      if (!project) throw new Error(`Seed project missing: ${spec.project}`)
      const ctx = contexts[spec.author]
      const area = spec.area
        ? (areaRows.find((a) => a.projectId === project && a.name === spec.area)?.id ?? null)
        : null
      const receivedAt = receivedAtOf(spec, today, now, index % 3)
      const savedAt = new Date(receivedAt.getTime() - (spec.queuedHours ?? 0.05) * HOUR)
      const photos = []
      for (let position = 0; position < (spec.photos ?? 0); position++) {
        photos.push({
          position,
          ...(await samplePhoto(tx, input, ctx.user, photoCount++)),
          takenAt: savedAt.toISOString(),
          timeSource: 'device' as const,
          location: null,
          locationSource: 'none' as const,
        })
      }
      const out = await createDiaryEntry(
        ctx,
        createDiaryEntryInput.parse({
          clientId: spec.clientId,
          expectedUserId: ctx.user.id,
          projectId: project,
          areaId: area,
          entryOn: addDays(today, -spec.daysAgo),
          workDone: spec.workDone,
          phraseKeys: spec.phraseKeys,
          workers: spec.workers,
          delay: spec.delay ?? null,
          location: null,
          savedOnDeviceAt: savedAt.toISOString(),
          queued: spec.queuedHours !== undefined,
          photos,
          issue: spec.issue
            ? {
                type: spec.issue.type,
                description: spec.issue.description,
                photoPosition: spec.issue.withPhoto ? 0 : null,
              }
            : null,
        }),
        receivedAt,
      )
      if (spec.issue?.resolvedByKunle && out.entry.issue) {
        await resolveIssue(
          contexts.kunle,
          out.entry.issue.id,
          new Date(receivedAt.getTime() + 20 * HOUR),
        )
      }
      made += 1
    }
    return made
  })
}
