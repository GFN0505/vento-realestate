import { MAX_OPEN_APPLICATION_LINKS } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { salesApplications } from '@/db/schema'
import { uniqueSuffix } from '@/test/db'
import { createEntity, createMember, createOrganization, createProject } from '@/test/factories'
import { clientAs } from '@/test/router-client'

// Real commits on separate pool connections (plan §12 "Concurrency"): the open-link cap is taken
// under the organization's lock, so two sends at 499 on different projects (no shared project
// lock) can't both pass 500.

const RACES = { timeout: 30_000 }

const outcome = (r: PromiseSettledResult<unknown>) =>
  r.status === 'fulfilled'
    ? 'ok'
    : `${(r.reason as { code?: string }).code}:${(r.reason as { data?: { reason?: string } }).data?.reason ?? ''}`

describe('application links under concurrent sends', RACES, () => {
  it('lets one of two sends at 499 open links through; the other hits the cap', async () => {
    const org = await createOrganization(db, { name: `Race links ${uniqueSuffix()}`.slice(0, 80) })
    const entity = await createEntity(db, org, { name: 'Victoria Gardens Dev. Ltd' })
    const one = await createProject(db, org, { entityId: entity.id, status: 'in_construction' })
    const two = await createProject(db, org, {
      entityId: entity.id,
      name: 'Parkview Residences',
      status: 'in_construction',
    })
    const grace = await createMember(db, org, { role: 'sales', name: 'Grace Umeh' })
    const tunde = await createMember(db, org, { role: 'sales', name: 'Tunde Bakare' })
    // 499 open links by the owner (so neither racer's own cap of 100 is what refuses).
    await db.execute(sql`
      insert into sales_applications
        (organization_id, entity_id, project_id, number, token_hash, expires_at, sent_by_user_id)
      select ${org.id}, ${entity.id}, ${one.id}, 1000 + g,
        sha256(convert_to(${org.id}::text || '-' || g, 'UTF8')), now() + interval '13 days',
        ${org.owner.id}
      from generate_series(1, ${MAX_OPEN_APPLICATION_LINKS - 1}) g`)
    const send = (user: typeof grace.user, projectId: string) =>
      clientAs(db, user, { activeOrganizationId: org.id }).client.sales.applications.send({
        projectId,
      })
    const results = await Promise.allSettled([send(grace.user, one.id), send(tunde.user, two.id)])
    expect(results.map(outcome).sort()).toEqual(['CONFLICT:too_many_open_links', 'ok'])
    const [open] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(salesApplications)
      .where(
        and(eq(salesApplications.organizationId, org.id), eq(salesApplications.status, 'sent')),
      )
    expect(open?.n).toBe(MAX_OPEN_APPLICATION_LINKS)
  })
})
