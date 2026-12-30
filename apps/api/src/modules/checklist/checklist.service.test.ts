import { eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { members } from '@/db/schema'
import { answerSingleCompany } from '@/modules/organization/organization.service'
import { withRollback } from '@/test/db'
import {
  contextFor,
  createEntity,
  createInvitation,
  createMember,
  createOrganization,
  createProject,
  createUnits,
  startBooks,
} from '@/test/factories'
import { getChecklist, hideChecklist, showChecklist } from './checklist.service'
import { CHECKLIST_ITEMS, type ChecklistEntry, evaluateChecklist } from './items'

const DAY = 24 * 3600_000
const alwaysOpen: ChecklistEntry = {
  key: 'invite_team',
  feature: null,
  check: () => ({ done: false, detail: null }),
}

describe('setup checklist', () => {
  it('starts a new owner at 2 of 6, from data alone', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const checklist = await getChecklist(await contextFor(tx, org.owner, org))
      expect(checklist).toEqual({
        shown: true,
        hidden: false,
        allDone: false,
        items: [
          { key: 'organization', done: true, detail: 'Vento Homes Ltd' },
          { key: 'first_entity', done: false, detail: null },
          { key: 'other_companies', done: false, detail: null },
          { key: 'two_step', done: true, detail: 'On for you' },
          { key: 'invite_team', done: false, detail: null },
          { key: 'first_project', done: false, detail: null },
        ],
      })
    }))

  it('ticks the entity and the team from what exists', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await createEntity(tx, org)
      await createInvitation(tx, org, { role: 'sales' })
      const ctx = await contextFor(tx, org.owner, org)
      const invited = await getChecklist(ctx)
      expect(invited.items.slice(1, 2)).toEqual([
        { key: 'first_entity', done: true, detail: 'Parkview Residences SPV Ltd' },
      ])
      const team = (c: typeof invited) => c.items.find((i) => i.key === 'invite_team')
      expect(team(invited)).toEqual({
        key: 'invite_team',
        done: true,
        detail: '1 person invited',
      })
      await createMember(tx, org, { role: 'finance', name: 'Aisha Bello' })
      expect(team(await getChecklist(ctx))?.detail).toBe('Aisha Bello joined')
    }))

  it("names only an entity within a limited admin's access, and none when there is none", () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await createEntity(tx, org)
      const lekki = await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
      const archived = await createEntity(tx, org, {
        name: 'Old SPV Ltd',
        status: 'archived',
        archivedAt: new Date(),
      })
      const lekkiAdmin = await createMember(tx, org, { role: 'admin', entityIds: [lekki.id] })
      const oldAdmin = await createMember(tx, org, { role: 'admin', entityIds: [archived.id] })
      const firstEntity = async (user: typeof lekkiAdmin.user) =>
        (await getChecklist(await contextFor(tx, user, org))).items[1]
      expect(await firstEntity(lekkiAdmin.user)).toEqual({
        key: 'first_entity',
        done: true,
        detail: 'Lekki Pearl Estates Ltd',
      })
      expect(await firstEntity(oldAdmin.user)).toEqual({
        key: 'first_entity',
        done: true,
        detail: null,
      })
    }))

  it("doesn't count hiding or completing as a change to the member", () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const ctx = await contextFor(tx, org.owner, org)
      const updatedAt = async () =>
        (await tx.select().from(members).where(eq(members.id, ctx.member.id)))[0]?.updatedAt
      const before = await updatedAt()
      await hideChecklist(ctx)
      await getChecklist(ctx)
      expect(await updatedAt()).toEqual(before)
    }))

  it('hides for this person and comes back from ⌘K', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const admin = await createMember(tx, org, { role: 'admin' })
      const ctx = await contextFor(tx, org.owner, org)
      expect(await hideChecklist(ctx)).toEqual({ notice: 'Checklist hidden' })
      expect(await getChecklist(ctx)).toMatchObject({ shown: false, hidden: true })
      expect(await getChecklist(await contextFor(tx, admin.user, org))).toMatchObject({
        shown: true,
      })
      await showChecklist(ctx)
      expect(await getChecklist(ctx)).toMatchObject({ shown: true, hidden: false })
    }))

  it('shows "all done" for the rest of the day, then goes the next Lagos day', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      const first = await createEntity(tx, org)
      const project = await createProject(tx, org, { entityId: first.id })
      // Sales slice 1's "Add units" item is done too.
      await createUnits(tx, org, project)
      const lekki = await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
      await createMember(tx, org, { role: 'sales' })
      // Finance slice 3's "Start your books" too, for both companies.
      await startBooks(tx, org, first.id, { startOn: '2026-10-31' })
      await startBooks(tx, org, lekki.id, { startOn: '2026-10-31' })
      const ctx = await contextFor(tx, org.owner, org)
      // 10:00 Lagos; 23:30 UTC the same evening is already the next day in Lagos.
      const morning = new Date('2026-11-26T09:00:00Z')
      expect(await getChecklist(ctx, morning)).toMatchObject({ shown: true, allDone: true })
      expect(await getChecklist(ctx, new Date('2026-11-26T22:30:00Z'))).toMatchObject({
        shown: true,
      })
      expect(await getChecklist(ctx, new Date('2026-11-26T23:30:00Z'))).toMatchObject({
        shown: false,
        allDone: true,
      })
    }))

  it('brings the card back when a new item opens, unless the person hid it', () =>
    withRollback(async (tx) => {
      const org = await createOrganization(tx)
      await createEntity(tx, org)
      await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
      await createMember(tx, org, { role: 'sales' })
      const ctx = await contextFor(tx, org.owner, org)
      await getChecklist(ctx, new Date(Date.now() - 2 * DAY))
      const later = [...CHECKLIST_ITEMS, alwaysOpen]
      expect(await getChecklist(ctx, new Date(), later)).toMatchObject({ shown: true })
      const [row] = await tx.select().from(members).where(eq(members.id, ctx.member.id))
      expect(row?.checklistCompletedAt).toBeNull()
      await hideChecklist(ctx)
      expect(await getChecklist(ctx, new Date(), later)).toMatchObject({ shown: false })
    }))

  it('leaves out items whose feature the organization does not have', () => {
    const gated: ChecklistEntry = { ...alwaysOpen, feature: 'sales' }
    const facts = {
      organizationName: 'Vento Homes Ltd',
      hasEntity: false,
      firstEntityName: null,
      entityCount: 0,
      singleCompanyConfirmed: false,
      viewerTwoStepOn: true,
      otherMembers: 0,
      firstOtherName: null,
      invitedPeople: 0,
      hasProject: false,
      firstProjectName: null,
      unitCount: 0,
      unitProjectCount: 0,
      firstUnitsProject: null,
      booksCompanies: 0,
      booksStarted: 0,
      firstUnstartedCompany: null,
      paystackCompanies: 0,
      paystackConnected: 0,
      firstUnconnectedCompany: null,
    }
    const viewer = {
      allEntities: true,
      setsUpProjects: true,
      addsUnits: true,
      startsBooks: true,
      connectsPaystack: true,
    }
    expect(evaluateChecklist([gated], () => false, facts, viewer)).toEqual([])
    expect(evaluateChecklist([gated], () => true, facts, viewer)).toHaveLength(1)
  })

  describe('other companies (SPVs)', () => {
    const otherCompanies = async (ctx: Awaited<ReturnType<typeof contextFor>>) =>
      (await getChecklist(ctx)).items.find((i) => i.key === 'other_companies')

    it('opens with one company, then ticks itself when a second exists, archived ones too', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd', type: 'holding' })
        const ctx = await contextFor(tx, org.owner, org)
        expect(await otherCompanies(ctx)).toEqual({
          key: 'other_companies',
          done: false,
          detail: null,
        })
        await createEntity(tx, org, { status: 'archived', archivedAt: new Date() })
        expect(await otherCompanies(ctx)).toEqual({
          key: 'other_companies',
          done: true,
          detail: '2 companies',
        })
      }))

    it('is done by the one-company answer, and the count wins once a second company exists', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd', type: 'holding' })
        const ctx = await contextFor(tx, org.owner, org)
        await answerSingleCompany(ctx, true)
        expect((await otherCompanies(ctx))?.detail).toBe('Just Victoria Gardens Dev. Ltd')
        await createEntity(tx, org)
        await createEntity(tx, org, { name: 'Lekki Pearl Estates Ltd' })
        expect((await otherCompanies(ctx))?.detail).toBe('3 companies')
      }))

    it('is hidden from an admin limited to some companies', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const parkview = await createEntity(tx, org)
        const admin = await createMember(tx, org, { role: 'admin', entityIds: [parkview.id] })
        expect(await otherCompanies(await contextFor(tx, admin.user, org))).toBeUndefined()
      }))

    it("doesn't count another organization's companies", () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        await createEntity(tx, org)
        const theirs = await createOrganization(tx, { name: 'Other Developer Ltd' })
        await createEntity(tx, theirs, { name: 'Their SPV Ltd' })
        expect((await otherCompanies(await contextFor(tx, org.owner, org)))?.done).toBe(false)
      }))
  })

  describe('first project', () => {
    const firstProject = async (ctx: Awaited<ReturnType<typeof contextFor>>) =>
      (await getChecklist(ctx)).items.find((i) => i.key === 'first_project')

    it('ticks itself from the first project within the viewer’s companies, naming only those', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
        const parkview = await createEntity(tx, org)
        const owner = await contextFor(tx, org.owner, org)
        expect(await firstProject(owner)).toEqual({
          key: 'first_project',
          done: false,
          detail: null,
        })
        await createProject(tx, org, { entityId: victoria.id })
        expect((await firstProject(owner))?.detail).toBe('Victoria Gardens Phase 2')
        const admin = await createMember(tx, org, { role: 'admin', entityIds: [parkview.id] })
        expect(await firstProject(await contextFor(tx, admin.user, org))).toEqual({
          key: 'first_project',
          done: false,
          detail: null,
        })
      }))

    it('shows only to owners and admins, and only with Projects available', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const pm = await createMember(tx, org, { role: 'project_manager' })
        expect(await firstProject(await contextFor(tx, pm.user, org))).toBeUndefined()
        const starter = await createOrganization(tx, { planKey: 'starter' })
        expect(await firstProject(await contextFor(tx, starter.owner, starter))).toBeUndefined()
      }))
  })

  describe('add units (Sales slice 1)', () => {
    const units = async (ctx: Awaited<ReturnType<typeof contextFor>>) =>
      (await getChecklist(ctx)).items.find((i) => i.key === 'first_units')

    it('waits for a project, then names it, and ticks itself from the units in scope', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
        const owner = await contextFor(tx, org.owner, org)
        expect(await units(owner)).toBeUndefined()
        const project = await createProject(tx, org, { entityId: victoria.id })
        expect(await units(owner)).toEqual({
          key: 'first_units',
          done: false,
          detail: null,
          project: { id: project.id, name: 'Victoria Gardens Phase 2' },
        })
        await createUnits(tx, org, project, { count: 60 })
        expect(await units(owner)).toMatchObject({
          done: true,
          detail: '60 units in Victoria Gardens Phase 2',
        })
      }))

    it('shows only to people who can add units, with Sales available', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        await createProject(tx, org)
        const finance = await createMember(tx, org, { role: 'finance' })
        expect(await units(await contextFor(tx, finance.user, org))).toBeUndefined()
        const sales = await createMember(tx, org, { role: 'sales' })
        expect(await units(await contextFor(tx, sales.user, org))).toMatchObject({ done: false })
        const starter = await createOrganization(tx, { planKey: 'starter' })
        await createProject(tx, starter)
        expect(await units(await contextFor(tx, starter.owner, starter))).toBeUndefined()
      }))

    it('never names a project outside a limited viewer’s companies', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
        const parkview = await createEntity(tx, org)
        await createUnits(tx, org, await createProject(tx, org, { entityId: victoria.id }))
        const funmi = await createMember(tx, org, { role: 'sales', entityIds: [parkview.id] })
        expect(await units(await contextFor(tx, funmi.user, org))).toBeUndefined()
      }))
  })

  describe('start your books (Finance slice 3)', () => {
    const books = async (ctx: Awaited<ReturnType<typeof contextFor>>) =>
      (await getChecklist(ctx)).items.find((i) => i.key === 'start_books')

    it('is on the checklist, after the units step, with Accounting available', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        await createEntity(tx, org)
        const keys = (await getChecklist(await contextFor(tx, org.owner, org))).items.map(
          (i) => i.key,
        )
        expect(keys.at(-1)).toBe('start_books')
        const starter = await createOrganization(tx, { planKey: 'starter' })
        await createEntity(tx, starter)
        expect(await books(await contextFor(tx, starter.owner, starter))).toBeUndefined()
      }))

    it('names the first company still to start, and ticks itself once every one has', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
        const owner = await contextFor(tx, org.owner, org)
        expect(await books(owner)).toEqual({
          key: 'start_books',
          done: false,
          detail: null,
          entity: { id: victoria.id, name: 'Victoria Gardens Dev. Ltd' },
        })
        await startBooks(tx, org, victoria.id, { startOn: '2026-10-31' })
        expect(await books(owner)).toEqual({
          key: 'start_books',
          done: true,
          detail: 'Started for 1 company',
        })
      }))

    it('counts only the viewer’s companies, and shows only to Accounting edit at company level', () =>
      withRollback(async (tx) => {
        const org = await createOrganization(tx)
        const victoria = await createEntity(tx, org, { name: 'Victoria Gardens Dev. Ltd' })
        const parkview = await createEntity(tx, org)
        await startBooks(tx, org, parkview.id, { startOn: '2026-10-31' })
        const kemi = await createMember(tx, org, { role: 'finance', entityIds: [parkview.id] })
        expect(await books(await contextFor(tx, kemi.user, org))).toMatchObject({ done: true })
        const owner = await contextFor(tx, org.owner, org)
        expect(await books(owner)).toMatchObject({
          done: false,
          entity: { id: victoria.id, name: 'Victoria Gardens Dev. Ltd' },
        })
        const sales = await createMember(tx, org, { role: 'sales' })
        expect(await books(await contextFor(tx, sales.user, org))).toBeUndefined()
        const project = await createProject(tx, org, { entityId: victoria.id })
        const halima = await createMember(tx, org, { role: 'finance', projectIds: [project.id] })
        expect(await books(await contextFor(tx, halima.user, org))).toBeUndefined()
      }))
  })
})
