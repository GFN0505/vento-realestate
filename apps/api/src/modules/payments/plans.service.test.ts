import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import type { DbOrTx } from '@/db/client'
import { auditEvents, paymentPlanTemplateProjects, paymentPlanTemplates } from '@/db/schema'
import { createOrganization as onboard } from '@/modules/onboarding/onboarding.service'
import { withRollback } from '@/test/db'
import {
  createEntity,
  createMember,
  createOrganization,
  createPlanTemplate,
  createProject,
  createUser,
  type TestOrg,
} from '@/test/factories'
import { clientAs } from '@/test/router-client'
import { ensureStarterTemplates } from './plans.service'

// Payment plan templates through the real router (spec acceptance, slice 1; plan §10).

const fields = { name: '36 months', depositMinPercent: '25', maxMonths: 36 }

async function world(tx: DbOrTx) {
  const org = await createOrganization(tx)
  await ensureStarterTemplates(tx, org.id)
  const { client } = clientAs(tx, org.owner)
  const live = await client.sales.planTemplates.list({})
  const byName = Object.fromEntries(live.items.map((t) => [t.name, t]))
  return { org, client, byName }
}

async function auditOf(tx: DbOrTx, org: TestOrg, action: string) {
  return tx
    .select()
    .from(auditEvents)
    .where(and(eq(auditEvents.organizationId, org.id), eq(auditEvents.action, action as never)))
}

describe('starter templates', () => {
  it('gives a new organization Outright, 6, 12 (default) and 24 months at sign-up', () =>
    withRollback(async (tx) => {
      const user = await createUser(tx, { twoFactorEnabled: true })
      const org = await onboard(
        tx,
        { user, sessionId: null },
        { name: 'Vento Homes Ltd', headOfficeState: 'Lagos', financialYearStartMonth: 1 },
      )
      // A self-signed-up organization doesn't have `sales` yet (it's internal), so read the rows:
      // they wait, invisible, until it's available.
      const rows = await tx
        .select()
        .from(paymentPlanTemplates)
        .where(eq(paymentPlanTemplates.organizationId, org.id))
        .orderBy(paymentPlanTemplates.name)
      expect(rows.map((t) => [t.name, t.depositMinPercent, t.maxMonths, t.isDefault])).toEqual([
        ['12 months', '30.00', 12, true],
        ['24 months', '30.00', 24, false],
        ['6 months', '40.00', 6, false],
        ['Outright', '100.00', 0, false],
      ])
      expect(
        rows.every(
          (t) => t.priceChangePercent === '0.00' && t.allProjects && t.createdByUserId === null,
        ),
      ).toBe(true)
      await expect(clientAs(tx, user).client.sales.planTemplates.list({})).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('adds them once, and never to an organization that has a template', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      expect(await ensureStarterTemplates(tx, org.id)).toBe(4)
      expect(await ensureStarterTemplates(tx, org.id)).toBe(0)
      const other = await createOrganization(tx)
      await createPlanTemplate(tx, other, { name: 'Ours', isDefault: true })
      expect(await ensureStarterTemplates(tx, other.id)).toBe(0)
    }))
})

describe('creating a template', () => {
  it('saves it with an audit event and offers it on every project', () =>
    withRollback(async (tx) => {
      const { org, client } = await world(tx)
      const created = await client.sales.planTemplates.create({
        ...fields,
        priceChangePercent: '12',
      })
      expect(created).toMatchObject({
        name: '36 months',
        depositMinPercent: '25.00',
        maxMonths: 36,
        priceChangePercent: '12.00',
        allProjects: true,
        projects: [],
        isDefault: false,
        inUse: 0,
        version: 1,
        retiredAt: null,
      })
      const [event] = await auditOf(tx, org, 'sales.plan_template.created')
      expect(event).toMatchObject({
        targetType: 'plan_template',
        targetId: created.id,
        targetLabel: '36 months',
        after: {
          name: '36 months',
          depositMinPercent: '25%',
          maxMonths: 36,
          priceChangePercent: '12%',
          projects: 'All projects',
          isDefault: false,
        },
      })
    }))

  it('makes the first live template the default, and moves the default when asked', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const { client } = clientAs(tx, org.owner)
      const first = await client.sales.planTemplates.create(fields)
      expect(first.isDefault).toBe(true)
      const second = await client.sales.planTemplates.create({
        ...fields,
        name: '12 months',
        isDefault: true,
      })
      expect(second.isDefault).toBe(true)
      const list = await client.sales.planTemplates.list({})
      expect(list.items.filter((t) => t.isDefault).map((t) => t.name)).toEqual(['12 months'])
      // The old default's version moved, so a sheet open on it is told it changed.
      expect(list.items.find((t) => t.id === first.id)?.version).toBe(2)
      const [event] = await auditOf(tx, org, 'sales.plan_template.created').then((e) =>
        e.filter((x) => x.targetId === second.id),
      )
      expect(event?.metadata).toEqual({
        previousDefaultId: first.id,
        previousDefaultName: fields.name,
      })
    }))

  it('refuses a live name in any case, but takes a retired one', () =>
    withRollback(async (tx) => {
      const { client, byName } = await world(tx)
      await expect(
        client.sales.planTemplates.create({ ...fields, name: '24 MONTHS' }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'name_taken' },
        message: '24 MONTHS is already a payment plan.',
      })
      await client.sales.planTemplates.retire({ id: byName['24 months']?.id ?? '' })
      await expect(
        client.sales.planTemplates.create({ ...fields, name: '24 months' }),
      ).resolves.toMatchObject({ name: '24 months' })
    }))

  it('keeps up to 20 live templates', () =>
    withRollback(async (tx) => {
      const { org, client } = await world(tx)
      for (let i = 0; i < 16; i++) await createPlanTemplate(tx, org, { name: `Plan ${i}` })
      await expect(client.sales.planTemplates.create(fields)).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'too_many_templates' },
        message: 'Keep up to 20 live payment plans. Retire one first.',
      })
    }))

  it('refuses 0 months without a 100% deposit, in the form’s words', () =>
    withRollback(async (tx) => {
      const { client } = await world(tx)
      await expect(
        client.sales.planTemplates.create({ ...fields, maxMonths: 0 }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    }))

  it('offers it on chosen projects only, and refuses a project of another organization', () =>
    withRollback(async (tx) => {
      const { org, client } = await world(tx)
      const victoria = await createProject(tx, org, { name: 'Victoria Gardens Phase 2' })
      const lekki = await createProject(tx, org, { name: 'Lekki Pearl' })
      const created = await client.sales.planTemplates.create({
        ...fields,
        projectIds: [victoria.id, lekki.id],
      })
      expect(created.projects.map((p) => p.name)).toEqual([
        'Lekki Pearl',
        'Victoria Gardens Phase 2',
      ])
      const foreign = await createProject(tx, await createOrganization(tx))
      await expect(
        client.sales.planTemplates.create({ ...fields, name: 'Other', projectIds: [foreign.id] }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('changing a template', () => {
  it('saves the changed fields only, before and after, and bumps the version', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const t = byName['24 months']
      if (!t) throw new Error('24 months missing')
      const updated = await client.sales.planTemplates.update({
        id: t.id,
        expectedVersion: 1,
        name: '24 months',
        depositMinPercent: '30',
        maxMonths: 24,
        priceChangePercent: '12',
      })
      expect(updated).toMatchObject({ priceChangePercent: '12.00', version: 2 })
      const [event] = await auditOf(tx, org, 'sales.plan_template.updated')
      expect(event).toMatchObject({
        before: { priceChangePercent: '0%' },
        after: { priceChangePercent: '12%' },
      })
    }))

  it('changes nothing when nothing changed', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const t = byName['6 months']
      const same = await client.sales.planTemplates.update({
        id: t?.id ?? '',
        expectedVersion: 1,
        name: '6 months',
        depositMinPercent: '40',
        maxMonths: 6,
      })
      expect(same.version).toBe(1)
      expect(await auditOf(tx, org, 'sales.plan_template.updated')).toEqual([])
    }))

  it('tells a stale sheet who changed it', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const aisha = await createMember(tx, org, { role: 'admin', name: 'Aisha Bello' })
      const t = byName['6 months']
      const edit = { id: t?.id ?? '', name: '6 months', depositMinPercent: '45', maxMonths: 6 }
      await clientAs(tx, aisha.user).client.sales.planTemplates.update({
        ...edit,
        expectedVersion: 1,
      })
      await expect(
        client.sales.planTemplates.update({ ...edit, expectedVersion: 1 }),
      ).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'stale', changedByName: 'Aisha Bello' },
      })
    }))

  it('replaces the chosen projects, and goes back to all projects', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const victoria = await createProject(tx, org, { name: 'Victoria Gardens Phase 2' })
      const t = byName['24 months']
      const base = { id: t?.id ?? '', name: '24 months', depositMinPercent: '30', maxMonths: 24 }
      const chosen = await client.sales.planTemplates.update({
        ...base,
        expectedVersion: 1,
        projectIds: [victoria.id],
      })
      expect(chosen).toMatchObject({ allProjects: false, projects: [{ name: victoria.name }] })
      const all = await client.sales.planTemplates.update({ ...base, expectedVersion: 2 })
      expect(all).toMatchObject({ allProjects: true, projects: [] })
      const left = await tx
        .select()
        .from(paymentPlanTemplateProjects)
        .where(eq(paymentPlanTemplateProjects.templateId, base.id))
      expect(left).toEqual([])
    }))

  it('refuses to unset the default, or to change a retired template', () =>
    withRollback(async (tx) => {
      const { client, byName } = await world(tx)
      const twelve = byName['12 months']
      await expect(
        client.sales.planTemplates.update({
          id: twelve?.id ?? '',
          expectedVersion: 1,
          name: '12 months',
          depositMinPercent: '30',
          maxMonths: 12,
          isDefault: false,
        }),
      ).rejects.toMatchObject({
        data: { reason: 'default_retire' },
        message: '12 months is the default. Pick another default first.',
      })
      const six = byName['6 months']
      await client.sales.planTemplates.retire({ id: six?.id ?? '' })
      await expect(
        client.sales.planTemplates.update({
          id: six?.id ?? '',
          expectedVersion: 2,
          name: '6 months',
          depositMinPercent: '30',
          maxMonths: 6,
        }),
      ).rejects.toMatchObject({
        data: { reason: 'template_retired' },
        message: 'Restore 6 months first.',
      })
    }))
})

describe('retire, restore, delete and default', () => {
  it('retires and restores with Undo, idempotently, audited once each', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const id = byName['6 months']?.id ?? ''
      const retired = await client.sales.planTemplates.retire({ id })
      expect(retired.retiredAt).not.toBeNull()
      await client.sales.planTemplates.retire({ id })
      expect((await client.sales.planTemplates.list({ status: 'retired' })).items).toHaveLength(1)
      const restored = await client.sales.planTemplates.restore({ id })
      expect(restored).toMatchObject({ retiredAt: null, version: 3 })
      await client.sales.planTemplates.restore({ id })
      expect(await auditOf(tx, org, 'sales.plan_template.retired')).toHaveLength(1)
      expect(await auditOf(tx, org, 'sales.plan_template.restored')).toHaveLength(1)
    }))

  it('refuses to retire or delete the default', () =>
    withRollback(async (tx) => {
      const { client, byName } = await world(tx)
      const id = byName['12 months']?.id ?? ''
      const refusal = { code: 'CONFLICT', data: { reason: 'default_retire' } }
      await expect(client.sales.planTemplates.retire({ id })).rejects.toMatchObject(refusal)
      await expect(client.sales.planTemplates.remove({ id })).rejects.toMatchObject(refusal)
    }))

  it('restores only under the live limit and a free name', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const id = byName['6 months']?.id ?? ''
      await client.sales.planTemplates.retire({ id })
      await client.sales.planTemplates.create({ ...fields, name: '6 MONTHS' })
      await expect(client.sales.planTemplates.restore({ id })).rejects.toMatchObject({
        data: { reason: 'name_taken' },
      })
      await client.sales.planTemplates.retire({
        id:
          (await client.sales.planTemplates.list({})).items.find((t) => t.name === '6 MONTHS')
            ?.id ?? '',
      })
      for (let i = 0; i < 17; i++) await createPlanTemplate(tx, org, { name: `Plan ${i}` })
      await expect(client.sales.planTemplates.restore({ id })).rejects.toMatchObject({
        data: { reason: 'too_many_templates' },
      })
    }))

  it('deletes an unused template with its projects, audited with what it was', () =>
    withRollback(async (tx) => {
      const { org, client } = await world(tx)
      const project = await createProject(tx, org)
      const t = await createPlanTemplate(tx, org, {
        name: 'Phase 1 only',
        projectIds: [project.id],
      })
      await client.sales.planTemplates.remove({ id: t.id })
      expect(
        await tx.select().from(paymentPlanTemplates).where(eq(paymentPlanTemplates.id, t.id)),
      ).toEqual([])
      expect(
        await tx
          .select()
          .from(paymentPlanTemplateProjects)
          .where(eq(paymentPlanTemplateProjects.templateId, t.id)),
      ).toEqual([])
      const [event] = await auditOf(tx, org, 'sales.plan_template.deleted')
      expect(event).toMatchObject({
        targetLabel: 'Phase 1 only',
        before: { projects: project.name },
      })
    }))

  it('moves the default and records the previous one', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const twentyFour = byName['24 months']
      const twelve = byName['12 months']
      const moved = await client.sales.planTemplates.setDefault({ id: twentyFour?.id ?? '' })
      expect(moved).toMatchObject({ isDefault: true, version: 2 })
      const list = await client.sales.planTemplates.list({})
      expect(list.items.filter((t) => t.isDefault).map((t) => t.name)).toEqual(['24 months'])
      const [event] = await auditOf(tx, org, 'sales.plan_template.default_set')
      expect(event?.metadata).toEqual({
        previousDefaultId: twelve?.id,
        previousDefaultName: '12 months',
      })
      await client.sales.planTemplates.retire({ id: twelve?.id ?? '' })
      await expect(
        client.sales.planTemplates.setDefault({ id: twelve?.id ?? '' }),
      ).rejects.toMatchObject({ data: { reason: 'template_retired' } })
    }))
})

describe('templates offered on a project', () => {
  it('lists live templates for all projects and those chosen for it, default first pick', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const vg = await createProject(tx, org, { name: 'Victoria Gardens Phase 2' })
      const lekki = await createProject(tx, org, { name: 'Lekki Pearl' })
      await createPlanTemplate(tx, org, { name: '18 months VG', projectIds: [vg.id] })
      await createPlanTemplate(tx, org, { name: 'Retired', retired: true })
      const offered = await client.sales.planTemplates.forProject({ projectId: vg.id })
      expect(offered.templates.map((t) => t.name)).toEqual([
        '12 months',
        '18 months VG',
        '24 months',
        '6 months',
        'Outright',
      ])
      expect(offered.defaultId).toBe(byName['12 months']?.id)
      const atLekki = await client.sales.planTemplates.forProject({ projectId: lekki.id })
      expect(atLekki.templates.map((t) => t.name)).not.toContain('18 months VG')
    }))

  it('picks the first by name when the default isn’t offered, and none when nothing is', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const vg = await createProject(tx, org)
      const other = await createProject(tx, org, { name: 'Elsewhere' })
      await createPlanTemplate(tx, org, { name: 'B plan', projectIds: [vg.id] })
      await createPlanTemplate(tx, org, { name: 'A plan', projectIds: [vg.id] })
      await createPlanTemplate(tx, org, {
        name: 'Z default',
        isDefault: true,
        projectIds: [other.id],
      })
      const { client } = clientAs(tx, org.owner)
      const offered = await client.sales.planTemplates.forProject({ projectId: vg.id })
      expect(offered.templates.map((t) => t.name)).toEqual(['A plan', 'B plan'])
      expect(offered.defaultId).toBe(offered.templates[0]?.id)
      const bare = await createProject(tx, org, { name: 'Bare' })
      expect(await client.sales.planTemplates.forProject({ projectId: bare.id })).toEqual({
        templates: [],
        defaultId: null,
      })
    }))

  it('answers not found for a project outside the viewer’s companies', () =>
    withRollback(async (tx) => {
      const { org } = await world(tx)
      const parkview = await createEntity(tx, org)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const theirs = await createProject(tx, org, { entityId: victoria.id })
      const grace = await createMember(tx, org, { role: 'sales', entityIds: [parkview.id] })
      await expect(
        clientAs(tx, grace.user).client.sales.planTemplates.forProject({ projectId: theirs.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))
})

describe('who may change plans', () => {
  it('lets Sales read them but not change them', () =>
    withRollback(async (tx) => {
      const { org, byName } = await world(tx)
      const grace = await createMember(tx, org, { role: 'sales', name: 'Grace Umeh' })
      const { client } = clientAs(tx, grace.user)
      const list = await client.sales.planTemplates.list({})
      expect(list).toMatchObject({ total: 4, can: { edit: false } })
      await expect(client.sales.planTemplates.create(fields)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'permission' },
      })
      await expect(
        client.sales.planTemplates.retire({ id: byName['6 months']?.id ?? '' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
    }))

  it('refuses an admin limited to one company', () =>
    withRollback(async (tx) => {
      const { org } = await world(tx)
      const parkview = await createEntity(tx, org)
      const funmi = await createMember(tx, org, { role: 'admin', entityIds: [parkview.id] })
      const { client } = clientAs(tx, funmi.user)
      expect((await client.sales.planTemplates.list({})).can.edit).toBe(false)
      await expect(client.sales.planTemplates.create(fields)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'all_entities_required' },
        message: expect.stringContaining('Only owners and admins change payment plans.'),
      })
    }))
})

describe('review fixes', () => {
  it('records default_cleared on the old default, so a sheet open on it names who moved it', () =>
    withRollback(async (tx) => {
      const { org, client, byName } = await world(tx)
      const aisha = await createMember(tx, org, { role: 'admin', name: 'Aisha Bello' })
      const twelve = byName['12 months']
      await clientAs(tx, aisha.user).client.sales.planTemplates.setDefault({
        id: byName['24 months']?.id ?? '',
      })
      const [cleared] = await auditOf(tx, org, 'sales.plan_template.default_cleared')
      expect(cleared).toMatchObject({
        targetId: twelve?.id,
        actorName: 'Aisha Bello',
        metadata: { newDefaultId: byName['24 months']?.id, newDefaultName: '24 months' },
      })
      await expect(
        client.sales.planTemplates.update({
          id: twelve?.id ?? '',
          expectedVersion: 1,
          name: '12 months',
          depositMinPercent: '35',
          maxMonths: 12,
        }),
      ).rejects.toMatchObject({ data: { reason: 'stale', changedByName: 'Aisha Bello' } })
    }))

  it('gives an organization with no template the starter plans on its first list, once', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const { client } = clientAs(tx, org.owner)
      const project = await createProject(tx, org)
      expect(
        (await client.sales.planTemplates.forProject({ projectId: project.id })).templates,
      ).toHaveLength(4)
      expect((await client.sales.planTemplates.list({})).total).toBe(4)
      expect((await client.sales.planTemplates.list({})).total).toBe(4)
    }))

  it('names only the chosen projects a limited member may see, and counts the rest', () =>
    withRollback(async (tx) => {
      const { org } = await world(tx)
      const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
      const hers = await createProject(tx, org, {
        entityId: victoria.id,
        name: 'Victoria Gardens Phase 2',
      })
      const a = await createProject(tx, org, { entityId: victoria.id, name: 'Secret A' })
      const b = await createProject(tx, org, { name: 'Secret B' })
      await createPlanTemplate(tx, org, {
        name: 'Three projects',
        projectIds: [hers.id, a.id, b.id],
      })
      const halima = await createMember(tx, org, { role: 'project_manager', projectIds: [hers.id] })
      const list = await clientAs(tx, halima.user).client.sales.planTemplates.list({})
      const row = list.items.find((t) => t.name === 'Three projects')
      expect(row).toMatchObject({
        projects: [{ id: hers.id, name: 'Victoria Gardens Phase 2' }],
        hiddenProjects: 2,
      })
      expect(JSON.stringify(list)).not.toContain('Secret')
      const owner = await clientAs(tx, org.owner).client.sales.planTemplates.list({})
      expect(owner.items.find((t) => t.name === 'Three projects')?.hiddenProjects).toBe(0)
    }))
})
