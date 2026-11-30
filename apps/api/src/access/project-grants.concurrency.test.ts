import { eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { type DbOrTx, db } from '@/db/client'
import { projects } from '@/db/schema'
import { createInvitation, createMember } from '@/test/factories'
import { assertGrantableProjects } from './grants'
import { copyInvitationLimits } from './limit-writes'
import { projectLimitsWorld } from './project-limits.test-world'

// Real commits on separate pool connections: the only way to prove a grant holds its projects
// FOR SHARE, so an archive can't commit between the check and the insert (decision 0030). The
// world commits; each organization is new, so runs never collide.

class Rollback extends Error {}

/** Archives the project from another connection, giving up after 300 ms on a lock. */
async function tryArchive(projectId: string): Promise<'archived' | 'waited'> {
  try {
    await db.transaction(async (t) => {
      await t.execute(sql`set local lock_timeout = '300ms'`)
      await t.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, projectId))
      throw new Rollback()
    })
  } catch (error) {
    if (error instanceof Rollback) return 'archived'
    const code = (error as { code?: string; cause?: { code?: string } }).cause?.code
    if (code === '55P03' || (error as { code?: string }).code === '55P03') return 'waited'
    throw error
  }
  return 'archived'
}

/** Runs `work` in a transaction, tries the archive while it's still open, then rolls back. */
async function archiveDuring(
  work: (tx: DbOrTx) => Promise<void>,
  projectId: string,
): Promise<'archived' | 'waited'> {
  let outcome: 'archived' | 'waited' = 'archived'
  try {
    await db.transaction(async (tx) => {
      await work(tx)
      outcome = await tryArchive(projectId)
      throw new Rollback()
    })
  } catch (error) {
    if (!(error instanceof Rollback)) throw error
  }
  return outcome
}

describe('project grants under concurrency', () => {
  it('makes an archive wait while a member’s projects are being granted', async () => {
    const w = await projectLimitsWorld(db)
    const owner = await w.ctxOf(w.org.owner)
    expect(await archiveDuring(async () => {}, w.vg3.id)).toBe('archived')
    expect(
      await archiveDuring(async (tx) => {
        await assertGrantableProjects(tx, owner, [w.vg3.id])
      }, w.vg3.id),
    ).toBe('waited')
  })

  it('makes an archive wait while an invitation’s projects are copied on joining', async () => {
    const w = await projectLimitsWorld(db)
    const { invitation } = await createInvitation(db, w.org, {
      role: 'project_manager',
      projectIds: [w.vg3.id],
    })
    const joiner = await createMember(db, w.org, { role: 'project_manager' })
    expect(
      await archiveDuring(async (tx) => {
        await copyInvitationLimits(tx, invitation, joiner.member.id)
      }, w.vg3.id),
    ).toBe('waited')
  })
})
