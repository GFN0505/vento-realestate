import { listApplicationsInput } from '@vento/shared'
import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { actorOf } from '@/access/context'
import { auditEvents, files, salesApplicationDetails, salesApplications, units } from '@/db/schema'
import { archiveProject } from '@/modules/projects/project-changes.service'
import { withRollback } from '@/test/db'
import { createCustomRole, createMember, createPlanTemplate } from '@/test/factories'
import { hashToken } from '../price-sheet-links'
import { salesHome } from '../sales-home.service'
import { sweepSales } from '../settle'
import { applicationsWorld, submitForTest } from './applications.test-world'
import { declineApplication } from './decline'
import { eraseApplication } from './erase'
import { applicationsToReviewCount, getApplication, listApplications } from './review-read'
import { resendApplication, sendApplication, withdrawApplication } from './send.service'

// Send, Send again, Withdraw, list, get, decline and expiry (plan §12, PR 1). Real Postgres,
// rolled back. The submit is PR 2's, so `submitForTest` stands in for it.

const DAY = 86_400_000
const list = (input: Partial<Parameters<typeof listApplicationsInput.parse>[0]> = {}) =>
  listApplicationsInput.parse(input)
const tokenOf = (url: string) => url.split('/apply/')[1] ?? ''

describe('send', () => {
  it('makes a numbered 14-day link, stored only as its hash, audited without the prefill', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const now = new Date()
      const sent = await w.send({ at: now })
      expect(sent.application).toMatchObject({
        number: 'APP-0001',
        status: 'sent',
        applicantName: 'Tolu Adebayo',
        project: { id: w.vg.id, name: 'Victoria Gardens Phase 2' },
        sentByName: 'Grace Umeh',
      })
      const token = tokenOf(sent.url)
      expect(token).toMatch(/^[A-Za-z0-9_-]{22}$/)
      const [row] = await tx
        .select()
        .from(salesApplications)
        .where(eq(salesApplications.id, sent.application.id))
      expect(row?.tokenHash.equals(hashToken(token))).toBe(true)
      expect(row?.expiresAt.getTime()).toBe(now.getTime() + 14 * DAY)
      expect(row?.entityId).toBe(w.victoria.id)
      const events = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.application.sent'),
          ),
        )
      expect(events).toHaveLength(1)
      const text = JSON.stringify(events)
      expect(text).not.toContain(token)
      expect(text).not.toContain('Tolu')
      expect(text).not.toContain('2348031234567')
      expect((await w.send()).application.number).toBe('APP-0002')
    }))

  it('takes a sellable unit or type of the project; refuses a sold unit and another project’s', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const a01 = await w.unitId('A-01')
      const ok = await w.send({ unitId: a01 })
      expect(ok.application.interest).toBe('A-01')
      const typed = await sendApplication(w.graceCtx, {
        projectId: w.vg.id,
        interest: { unitTypeId: w.t3.id },
      })
      expect(typed.application.interest).toBe('3-bed terrace')
      await expect(w.send({ unitId: await w.unitId('A-04') })).rejects.toMatchObject({
        data: { reason: 'interest_invalid' },
      })
      const [pvUnit] = await tx
        .select({ id: units.id })
        .from(units)
        .where(eq(units.projectId, w.pv.id))
      await expect(w.send({ unitId: pvUnit?.id })).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(
        sendApplication(w.graceCtx, {
          projectId: w.vg.id,
          planTemplateId: '01900000-0000-7000-8000-000000000000',
        }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses the 501st open link in the organization', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      // 500 open links, written directly (only the count matters), by someone else, so
      // Grace's own cap of 100 isn't what refuses her.
      await tx.execute(sql`
        insert into sales_applications
          (organization_id, entity_id, project_id, number, token_hash, expires_at, sent_by_user_id)
        select ${w.org.id}, ${w.victoria.id}, ${w.vg.id}, 1000 + g,
          sha256(convert_to('cap-' || g, 'UTF8')), now() + interval '13 days', ${w.olumide.user.id}
        from generate_series(1, 500) g`)
      await expect(w.send()).rejects.toMatchObject({ data: { reason: 'too_many_open_links' } })
      // An expired one doesn't count.
      await tx.execute(sql`
        update sales_applications set status = 'withdrawn', withdrawn_at = now(),
          withdrawn_by_user_id = ${w.grace.user.id}, withdrawn_reason = 'person', version = 2
        where organization_id = ${w.org.id} and number = 1001`)
      expect((await w.send()).application.status).toBe('sent')
    }))

  it('refuses a sender’s 101st open link, while others can still send (review L5)', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      await tx.execute(sql`
        insert into sales_applications
          (organization_id, entity_id, project_id, number, token_hash, expires_at, sent_by_user_id)
        select ${w.org.id}, ${w.victoria.id}, ${w.vg.id}, 1000 + g,
          sha256(convert_to('mine-' || g, 'UTF8')), now() + interval '13 days', ${w.grace.user.id}
        from generate_series(1, 100) g`)
      await expect(w.send()).rejects.toMatchObject({
        data: { reason: 'too_many_open_links' },
        message: expect.stringMatching(/^You have 100 open/),
      })
      const owner = await w.ctxOf(w.olumide.user)
      expect((await sendApplication(owner, { projectId: w.vg.id })).application.status).toBe('sent')
    }))

  it('treats a plan that isn’t offered on this project as not found (no probing across companies)', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      // Offered only on Parkview (another company's project).
      const parkviewOnly = await createPlanTemplate(tx, w.org, {
        name: 'Parkview 12 months',
        projectIds: [w.pv.id],
      })
      const planId = parkviewOnly.id
      await expect(
        sendApplication(w.graceCtx, { projectId: w.vg.id, planTemplateId: planId }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
    }))

  it('refuses an archived project, and a project outside the member’s limits', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const funmi = await w.ctxOf(w.funmi.user)
      await expect(sendApplication(funmi, { projectId: w.vg.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      await archiveProject(await w.ctxOf(w.olumide.user), w.pv.id)
      await expect(sendApplication(funmi, { projectId: w.pv.id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'project_archived' },
      })
    }))
})

describe('send again and withdraw', () => {
  it('Send again withdraws the live link (replaced) and makes a new number with the same prefill', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const first = await w.send({ unitId: await w.unitId('A-02') })
      const again = await resendApplication(w.graceCtx, first.application.id)
      expect(again.application).toMatchObject({
        number: 'APP-0002',
        applicantName: 'Tolu Adebayo',
        interest: 'A-02',
      })
      expect(again.url).not.toBe(first.url)
      const old = await getApplication(w.graceCtx, first.application.id)
      expect(old).toMatchObject({
        status: 'withdrawn',
        withdrawn: { reason: 'replaced', byName: 'Grace Umeh' },
        replacedBy: { id: again.application.id, number: 'APP-0002' },
        can: { resend: false, withdraw: false },
      })
      expect((await getApplication(w.graceCtx, again.application.id)).replaces?.number).toBe(
        'APP-0001',
      )
      await expect(resendApplication(w.graceCtx, first.application.id)).rejects.toMatchObject({
        data: { reason: 'not_sent' },
      })
    }))

  it('Send again on an expired link stores it expired and leaves off a unit sold since', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const a03 = await w.unitId('A-03')
      const old = await w.send({ unitId: a03 })
      // 20 days ago (the price list starts today, so it can't be sent back then).
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update sales_applications
        set created_at = now() - interval '20 days', expires_at = now() - interval '6 days'
        where id = ${old.application.id}`)
      // …and A-03 sold since (straight to subscribed: only the status matters here).
      await tx.update(units).set({ status: 'subscribed' }).where(eq(units.id, a03))
      await tx.execute(sql`set local session_replication_role = origin`)
      expect((await getApplication(w.graceCtx, old.application.id)).status).toBe('expired')
      const again = await resendApplication(w.graceCtx, old.application.id)
      expect(again.application.interest).toBeNull()
      const [row] = await tx
        .select({ status: salesApplications.status })
        .from(salesApplications)
        .where(eq(salesApplications.id, old.application.id))
      expect(row?.status).toBe('expired')
    }))

  it('Withdraw stops the link at once; twice is refused', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const sent = await w.send()
      const row = await withdrawApplication(w.graceCtx, sent.application.id)
      expect(row).toMatchObject({ status: 'withdrawn', withdrawnReason: 'person' })
      await expect(withdrawApplication(w.graceCtx, sent.application.id)).rejects.toMatchObject({
        data: { reason: 'not_sent' },
      })
    }))

  it('Send again on a link a person withdrew makes a new one with the same prefill, once', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const first = await w.send({ unitId: await w.unitId('A-02') })
      await withdrawApplication(w.graceCtx, first.application.id)
      expect((await getApplication(w.graceCtx, first.application.id)).can.resend).toBe(true)
      const again = await resendApplication(w.graceCtx, first.application.id)
      expect(again.application).toMatchObject({
        number: 'APP-0002',
        status: 'sent',
        applicantName: 'Tolu Adebayo',
        interest: 'A-02',
      })
      expect(await getApplication(w.graceCtx, first.application.id)).toMatchObject({
        status: 'withdrawn',
        withdrawn: { reason: 'person' },
        replacedBy: { id: again.application.id },
        can: { resend: false },
      })
      await expect(resendApplication(w.graceCtx, first.application.id)).rejects.toMatchObject({
        data: { reason: 'not_sent' },
      })
    }))

  it('refuses Send again on a link locked after 10 refused submits, or once erased', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const locked = await w.send()
      await tx.execute(sql`update sales_applications set status = 'withdrawn',
          withdrawn_at = now(), withdrawn_reason = 'locked', version = 2
        where id = ${locked.application.id}`)
      const erased = await w.send()
      await withdrawApplication(w.graceCtx, erased.application.id)
      await tx.execute(sql`update sales_applications set erased_at = now(),
          erased_reason = 'link_ended', prefill_name = null, prefill_phone = null
        where id = ${erased.application.id}`)
      for (const id of [locked.application.id, erased.application.id]) {
        expect((await getApplication(w.graceCtx, id)).can.resend).toBe(false)
        await expect(resendApplication(w.graceCtx, id)).rejects.toMatchObject({
          data: { reason: 'not_sent' },
        })
      }
    }))

  it('counts Send again on a withdrawn link against the sender’s open links', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const first = await w.send()
      await withdrawApplication(w.graceCtx, first.application.id)
      await tx.execute(sql`
        insert into sales_applications
          (organization_id, entity_id, project_id, number, token_hash, expires_at, sent_by_user_id)
        select ${w.org.id}, ${w.victoria.id}, ${w.vg.id}, 1000 + g,
          sha256(convert_to('again-' || g, 'UTF8')), now() + interval '13 days', ${w.grace.user.id}
        from generate_series(1, 100) g`)
      await expect(resendApplication(w.graceCtx, first.application.id)).rejects.toMatchObject({
        data: { reason: 'too_many_open_links' },
      })
    }))
})

describe('list and review', () => {
  it('lists with chips, a to-review count and search by number or name, within scope', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const a = await w.send({ name: 'Tolu Adebayo' })
      const b = await w.send({ name: 'Emeka Obi' })
      await w.send({ name: 'Old Prospect', at: new Date(Date.now() - 20 * DAY) })
      await submitForTest(tx, { ...b.application, organizationId: w.org.id, projectId: w.vg.id })
      const all = await listApplications(w.graceCtx, list())
      expect(all.total).toBe(3)
      expect(all.toReview).toBe(1)
      const review = await listApplications(w.graceCtx, list({ chip: 'to_review' }))
      expect(review.items.map((i) => i.applicantName)).toEqual(['Adaeze Okonkwo'])
      expect((await listApplications(w.graceCtx, list({ chip: 'expired' }))).total).toBe(1)
      expect((await listApplications(w.graceCtx, list({ chip: 'sent' }))).items[0]?.id).toBe(
        a.application.id,
      )
      expect((await listApplications(w.graceCtx, list({ q: 'APP-0001' }))).total).toBe(1)
      expect((await listApplications(w.graceCtx, list({ q: 'adaeze' }))).total).toBe(1)
      const sorted = await listApplications(w.graceCtx, list({ sort: 'applicant', dir: 'asc' }))
      expect(sorted.items.map((i) => i.applicantName)).toEqual([
        'Adaeze Okonkwo',
        'Old Prospect',
        'Tolu Adebayo',
      ])
      // Funmi reaches Parkview only.
      const funmi = await w.ctxOf(w.funmi.user)
      expect((await listApplications(funmi, list())).total).toBe(0)
      await expect(getApplication(funmi, a.application.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('shows the KYC part only with Compliance view, never the number', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const sent = await w.send()
      await submitForTest(
        tx,
        { ...sent.application, organizationId: w.org.id, projectId: w.vg.id },
        {
          withFile: true,
        },
      )
      const owner = await getApplication(await w.ctxOf(w.olumide.user), sent.application.id)
      expect(owner).toMatchObject({
        status: 'submitted',
        applicant: { name: 'Adaeze Okonkwo', kind: 'individual' },
        kyc: { idType: 'nin', idMasked: expect.stringContaining('3921') },
        kycHidden: false,
        files: [{ kind: 'id_scan' }],
        form: { version: 0, isDefaultDeclaration: true },
        can: { decline: true, resend: false, withdraw: false },
      })
      // Facility has Sales view but no Compliance.
      const bayo = await createMember(tx, w.org, { role: 'facility', name: 'Bayo Lawal' })
      const facility = await getApplication(await w.ctxOf(bayo.user), sent.application.id)
      expect(facility.kyc).toBeNull()
      expect(facility.kycHidden).toBe(true)
      expect(facility.applicant?.name).toBe('Adaeze Okonkwo')
    }))
})

describe('the To review count', () => {
  it('counts what the To review chip lists, by project and company, within scope', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const a = await w.send()
      const b = await w.send()
      const c = await w.send()
      for (const sent of [a, b, c]) {
        await submitForTest(tx, {
          ...sent.application,
          organizationId: w.org.id,
          projectId: w.vg.id,
        })
      }
      await declineApplication(w.graceCtx, {
        id: c.application.id,
        expectedVersion: 2,
        reason: 'incomplete',
      })
      // One unreviewed past 90 days: erased, it waits for nothing.
      await tx.execute(sql`update sales_applications set erased_at = now(),
          erased_reason = 'not_reviewed', prefill_name = null, prefill_phone = null
        where id = ${b.application.id}`)
      await w.send()
      const chip = await listApplications(w.graceCtx, list({ chip: 'to_review' }))
      const count = await applicationsToReviewCount(w.graceCtx, {})
      expect(count).toEqual({ count: 1 })
      expect(count.count).toBe(chip.total)
      expect(await applicationsToReviewCount(w.graceCtx, { projectId: w.vg.id })).toEqual({
        count: 1,
      })
      expect(await applicationsToReviewCount(w.graceCtx, { projectId: w.pv.id })).toEqual({
        count: 0,
      })
      expect(await applicationsToReviewCount(w.graceCtx, { entityId: w.parkview.id })).toEqual({
        count: 0,
      })
      // Funmi reaches Parkview only; asking for Victoria's company or project changes nothing.
      const funmi = await w.ctxOf(w.funmi.user)
      expect(await applicationsToReviewCount(funmi, {})).toEqual({ count: 0 })
      expect(await applicationsToReviewCount(funmi, { entityId: w.victoria.id })).toEqual({
        count: 0,
      })
      expect(await applicationsToReviewCount(funmi, { projectId: w.vg.id })).toEqual({ count: 0 })
    }))
})

describe('decline', () => {
  it('declines with a reason and a note, audits the reason only, and refuses a stale or sent one', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const sent = await w.send()
      await expect(
        declineApplication(w.graceCtx, {
          id: sent.application.id,
          expectedVersion: 1,
          reason: 'incomplete',
        }),
      ).rejects.toMatchObject({ data: { reason: 'not_submitted' } })
      await submitForTest(tx, { ...sent.application, organizationId: w.org.id, projectId: w.vg.id })
      await expect(
        declineApplication(w.graceCtx, {
          id: sent.application.id,
          expectedVersion: 1,
          reason: 'incomplete',
        }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
      const done = await declineApplication(w.graceCtx, {
        id: sent.application.id,
        expectedVersion: 2,
        reason: 'other',
        note: 'Wants a unit in Ikoyi only',
      })
      expect(done).toMatchObject({
        status: 'declined',
        decision: { reason: 'other', note: 'Wants a unit in Ikoyi only', byName: 'Grace Umeh' },
        erasedAt: null,
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.application.declined'),
          ),
        )
      expect(event?.metadata).toMatchObject({ reason: 'other', hasNote: true })
      expect(JSON.stringify(event)).not.toContain('Ikoyi')
    }))

  it('*Asked us to stop* erases at once: details gone, files released, prefill cleared', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const sent = await w.send()
      const { fileId } = await submitForTest(
        tx,
        { ...sent.application, organizationId: w.org.id, projectId: w.vg.id },
        { withFile: true },
      )
      const done = await declineApplication(w.graceCtx, {
        id: sent.application.id,
        expectedVersion: 2,
        reason: 'asked_to_stop',
        note: 'Called to say stop',
      })
      expect(done).toMatchObject({
        status: 'declined',
        applicant: null,
        prospect: null,
        files: [],
        decision: { reason: 'asked_to_stop', note: null },
      })
      expect(done.erasedAt).not.toBeNull()
      expect(
        await tx
          .select()
          .from(salesApplicationDetails)
          .where(eq(salesApplicationDetails.applicationId, sent.application.id)),
      ).toEqual([])
      const [file] = await tx
        .select({ status: files.status })
        .from(files)
        .where(eq(files.id, fileId ?? ''))
      expect(file?.status).toBe('deleting')
      const actions = (
        await tx
          .select({ action: auditEvents.action })
          .from(auditEvents)
          .where(eq(auditEvents.organizationId, w.org.id))
      ).map((e) => e.action)
      expect(actions).toEqual(
        expect.arrayContaining(['sales.application.declined', 'sales.application.erased']),
      )
      // The applicant's name is gone from the list too, and the file's name with the file.
      const [row] = (await listApplications(w.graceCtx, list())).items
      expect(row?.applicantName).toBeNull()
      const [named] = await tx
        .select({ originalName: files.originalName })
        .from(files)
        .where(eq(files.id, fileId ?? ''))
      expect(named?.originalName).toBe('released')
    }))

  it('*Asked us to stop* erases every earlier link it replaced, in the same decline', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const first = await w.send({ name: 'Ngozi Eze' })
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx.execute(sql`update sales_applications
        set created_at = now() - interval '20 days', expires_at = now() - interval '6 days'
        where id = ${first.application.id}`)
      await tx.execute(sql`set local session_replication_role = origin`)
      const second = await resendApplication(w.graceCtx, first.application.id)
      const third = await resendApplication(w.graceCtx, second.application.id)
      await submitForTest(
        tx,
        { ...third.application, organizationId: w.org.id, projectId: w.vg.id },
        {
          name: 'Ngozi Eze',
        },
      )
      await declineApplication(w.graceCtx, {
        id: third.application.id,
        expectedVersion: 2,
        reason: 'asked_to_stop',
      })
      const rows = await tx
        .select({
          status: salesApplications.status,
          erasedAt: salesApplications.erasedAt,
          prefillName: salesApplications.prefillName,
          prefillPhone: salesApplications.prefillPhone,
        })
        .from(salesApplications)
        .where(eq(salesApplications.organizationId, w.org.id))
      expect(rows.map((r) => r.status).sort()).toEqual(['declined', 'expired', 'withdrawn'])
      for (const r of rows) {
        expect(r.erasedAt).not.toBeNull()
        expect(r.prefillName).toBeNull()
        expect(r.prefillPhone).toBeNull()
      }
      expect((await listApplications(w.graceCtx, list({ q: 'Ngozi' }))).total).toBe(0)
    }))

  it('*Asked us to stop* also reaches a withdrawn link it was sent again from', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const first = await w.send({ name: 'Ngozi Eze' })
      await withdrawApplication(w.graceCtx, first.application.id)
      const second = await resendApplication(w.graceCtx, first.application.id)
      await submitForTest(tx, {
        ...second.application,
        organizationId: w.org.id,
        projectId: w.vg.id,
      })
      await declineApplication(w.graceCtx, {
        id: second.application.id,
        expectedVersion: 2,
        reason: 'asked_to_stop',
      })
      const [old] = await tx
        .select({
          status: salesApplications.status,
          erasedAt: salesApplications.erasedAt,
          prefillName: salesApplications.prefillName,
        })
        .from(salesApplications)
        .where(eq(salesApplications.id, first.application.id))
      expect(old).toMatchObject({ status: 'withdrawn', prefillName: null })
      expect(old?.erasedAt).not.toBeNull()
    }))

  it('needs Compliance edit to erase at once someone who declared public office (security M2)', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const role = await createCustomRole(tx, w.org, {
        permissions: { sales: ['view', 'create', 'edit'], compliance: ['view'] },
      })
      const ada = await createMember(tx, w.org, { role: 'sales', roleId: role.id, name: 'Ada Obi' })
      const sent = await w.send()
      await submitForTest(
        tx,
        { ...sent.application, organizationId: w.org.id, projectId: w.vg.id },
        {
          pep: true,
        },
      )
      const decline = {
        id: sent.application.id,
        expectedVersion: 2,
        reason: 'asked_to_stop' as const,
      }
      await expect(declineApplication(await w.ctxOf(ada.user), decline)).rejects.toMatchObject({
        code: 'FORBIDDEN',
        data: { reason: 'compliance_needed' },
      })
      // Another reason is still hers to give; erasing at once is Grace's (Compliance edit).
      const done = await declineApplication(w.graceCtx, decline)
      expect(done.erasedAt).not.toBeNull()
    }))
})

describe('expiry and the Home queue', () => {
  it('the sales sweep stores expired links as System, once', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const old = await w.send({ at: new Date(Date.now() - 15 * DAY) })
      const live = await w.send()
      const first = await sweepSales(tx, new Date())
      expect(first.applications).toBeGreaterThanOrEqual(1)
      const rows = await tx
        .select({ id: salesApplications.id, status: salesApplications.status })
        .from(salesApplications)
        .where(eq(salesApplications.organizationId, w.org.id))
      expect(rows).toEqual(
        expect.arrayContaining([
          { id: old.application.id, status: 'expired' },
          { id: live.application.id, status: 'sent' },
        ]),
      )
      const expired = await tx
        .select({ actor: auditEvents.actorName })
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.application.expired'),
          ),
        )
      expect(expired).toEqual([{ actor: 'System' }])
      await sweepSales(tx, new Date())
      expect(
        await tx
          .select()
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.organizationId, w.org.id),
              eq(auditEvents.action, 'sales.application.expired'),
            ),
          ),
      ).toHaveLength(1)
    }))

  it('Home lists applications to review, oldest first, within scope', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const a = await w.send()
      await submitForTest(tx, { ...a.application, organizationId: w.org.id, projectId: w.vg.id })
      const home = await salesHome(w.graceCtx, { entityId: undefined, projectId: undefined })
      expect(home.queue).toMatchObject({
        applications: [
          expect.objectContaining({
            id: a.application.id,
            number: 'APP-0001',
            applicantName: 'Adaeze Okonkwo',
            projectName: 'Victoria Gardens Phase 2',
          }),
        ],
        more: 0,
      })
      const funmi = await salesHome(await w.ctxOf(w.funmi.user), {
        entityId: undefined,
        projectId: undefined,
      })
      expect(funmi.queue.applications).toEqual([])
    }))

  it('Home lists them only for someone who can accept or decline, and never an erased one', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const a = await w.send()
      await submitForTest(tx, { ...a.application, organizationId: w.org.id, projectId: w.vg.id })
      const all = { entityId: undefined, projectId: undefined }
      const roleOf = async (permissions: Record<string, string[]>, name: string) => {
        const role = await createCustomRole(tx, w.org, { name: `${name} role`, permissions })
        const m = await createMember(tx, w.org, { role: 'sales', roleId: role.id, name })
        return (await salesHome(await w.ctxOf(m.user), all)).queue.applications
      }
      expect(await roleOf({ sales: ['view'] }, 'Kemi Adebayo')).toEqual([])
      expect(await roleOf({ sales: ['view', 'create'] }, 'Tobi Ade')).toEqual([])
      expect(
        await roleOf({ sales: ['view', 'create'], compliance: ['view', 'edit'] }, 'Ngozi Obi'),
      ).toHaveLength(1)
      expect(await roleOf({ sales: ['view', 'edit'] }, 'Sade Bello')).toHaveLength(1)
      const [row] = await tx
        .select()
        .from(salesApplications)
        .where(eq(salesApplications.id, a.application.id))
      if (!row) throw new Error('no application')
      await eraseApplication(tx, row, w.vg.name, actorOf(w.graceCtx), new Date(), 'not_reviewed')
      expect((await salesHome(w.graceCtx, all)).queue).toMatchObject({ applications: [], more: 0 })
    }))
})
