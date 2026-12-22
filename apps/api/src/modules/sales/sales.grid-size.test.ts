import { gunzipSync } from 'node:zlib'
import { lagosTodayIso } from '@vento/shared'
import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { db } from '@/db/client'
import { members, organizationPlans, users } from '@/db/schema'
import { env } from '@/env'
import { browser, testApp } from '@/test/auth-client'
import { uniqueEmail, uniqueSuffix } from '@/test/db'
import {
  createArea,
  createPriceList,
  createProject,
  createUnits,
  createUnitType,
} from '@/test/factories'
import { onboard, setUpTwoStep, signUpVerified } from '@/test/flows'

// The grid's budget (plan §7, §13): one page of 300 units, through the real app with compression
// on, stays at or under 50 KB on the wire. Real commits: a signed-in owner over HTTP.

const BUDGET = 50 * 1024

describe('sales.units.grid on the wire', { timeout: 60_000 }, () => {
  it('sends 300 units in at most 50 KB gzipped', async () => {
    const { app, mailer } = testApp()
    const b = browser(app)
    const email = uniqueEmail('grid')
    await signUpVerified(b, mailer, email)
    await onboard(b, `Grid Homes ${uniqueSuffix()}`.slice(0, 60))
    await setUpTwoStep(b)
    const [owner] = await db
      .select({ user: users, organizationId: members.organizationId, memberId: members.id })
      .from(users)
      .innerJoin(members, eq(members.userId, users.id))
      .where(eq(users.email, email))
    if (!owner) throw new Error('no owner')
    // Sales is still internal.
    await db
      .update(organizationPlans)
      .set({ releaseGroup: 'internal' })
      .where(eq(organizationPlans.organizationId, owner.organizationId))
    const org = { id: owner.organizationId, owner: owner.user, ownerMemberId: owner.memberId }
    const project = await createProject(db, org, { status: 'in_construction' })
    const types = [
      await createUnitType(db, org, project),
      await createUnitType(db, org, project, { name: '4-bed terrace', sizeSqm: '220.00' }),
    ]
    let n = 0
    for (const block of ['Block A', 'Block B', 'Block C']) {
      const area = await createArea(db, org, project, block)
      for (const type of types) {
        const numbers = Array.from(
          { length: 50 },
          () => `${block.slice(-1)}-${String(++n).padStart(3, '0')}`,
        )
        await createUnits(db, org, project, { type, numbers, areaId: area.id })
      }
    }
    // In a transaction: the factory's `set local` needs one.
    await db.transaction((tx) =>
      createPriceList(tx, org, project, {
        status: 'approved',
        effectiveFrom: lagosTodayIso(),
        prices: types.map((t) => ({ typeId: t.id, price: '85000000.00' })),
      }),
    )
    const cookie = [...b.jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await app.request('/rpc/sales/units/grid', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept-encoding': 'gzip',
        origin: env.WEB_ORIGIN,
        cookie,
      },
      body: JSON.stringify({ json: { projectId: project.id } }),
    })
    expect(res.status).toBe(200)
    expect(res.headers.get('content-encoding')).toBe('gzip')
    const body = Buffer.from(await res.arrayBuffer())
    const page = JSON.parse(gunzipSync(body).toString('utf8')) as {
      json: { items: { listPrice: string | null }[] }
    }
    expect(page.json.items).toHaveLength(300)
    expect(page.json.items.every((u) => u.listPrice === '85000000.00')).toBe(true)
    expect(body.byteLength).toBeLessThanOrEqual(BUDGET)
  })
})
