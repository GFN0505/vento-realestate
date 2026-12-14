import { APPLICATION_FIELD_MESSAGES, MAX_REFUSED_SUBMITS } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { members, salesApplications } from '@/db/schema'
import { withRollback } from '@/test/db'
import { applicationsWorld } from './applications.test-world'
import { countRefusal } from './refusals'
import { withdrawApplication } from './send.service'
import { countsAsRefusal } from './submit'

// Refused submits (plan §4 `refusals.ts`): one per refusal, the 10th locks the link and emails
// whoever sent it while they're still a member, else the owners covering its company.

async function linkOf(tx: Parameters<Parameters<typeof withRollback>[0]>[0]) {
  const w = await applicationsWorld(tx)
  const sent = await w.send()
  const [stored] = await tx
    .select({ number: salesApplications.number })
    .from(salesApplications)
    .where(eq(salesApplications.id, sent.application.id))
  const link = {
    id: sent.application.id,
    organizationId: w.org.id,
    number: stored?.number ?? 0,
    projectId: w.vg.id,
    entityId: w.victoria.id,
    projectName: w.vg.name,
  }
  const row = async () => {
    const [r] = await tx
      .select({
        refused: salesApplications.refusedSubmits,
        status: salesApplications.status,
        reason: salesApplications.withdrawnReason,
      })
      .from(salesApplications)
      .where(eq(salesApplications.id, link.id))
    return r
  }
  return { w, link, row }
}

describe('countRefusal', () => {
  it('counts each refusal and locks the link on the 10th, emailing its sender', () =>
    withRollback(async (tx) => {
      const { w, link, row } = await linkOf(tx)
      for (let i = 1; i < MAX_REFUSED_SUBMITS; i++) {
        expect(await countRefusal(tx, link)).toEqual({ locked: false, emails: [] })
      }
      expect(await row()).toMatchObject({ refused: MAX_REFUSED_SUBMITS - 1, status: 'sent' })
      const tenth = await countRefusal(tx, link)
      expect(tenth.locked).toBe(true)
      expect(tenth.emails.map((e) => e.to)).toEqual([w.grace.user.email])
      expect(tenth.emails[0]?.text).toContain('you sent on')
      expect(await row()).toMatchObject({ refused: 10, status: 'withdrawn', reason: 'locked' })
      // Locked now: nothing more is counted and nobody is emailed again.
      expect(await countRefusal(tx, link)).toEqual({ locked: false, emails: [] })
      expect((await row())?.refused).toBe(10)
    }))

  it('tells the owners instead when the sender has left the organization', () =>
    withRollback(async (tx) => {
      const { w, link } = await linkOf(tx)
      await tx
        .update(members)
        .set({ status: 'removed', removedAt: new Date() })
        .where(and(eq(members.organizationId, w.org.id), eq(members.userId, w.grace.user.id)))
      let last = await countRefusal(tx, link)
      for (let i = 1; i < MAX_REFUSED_SUBMITS; i++) last = await countRefusal(tx, link)
      expect(last.locked).toBe(true)
      const to = last.emails.map((e) => e.to)
      expect(to).toContain(w.org.owner.email)
      expect(to).not.toContain(w.grace.user.email)
      expect(last.emails[0]?.text).toContain('no longer a member')
    }))

  it('doesn’t count a link that was used or withdrawn meanwhile', () =>
    withRollback(async (tx) => {
      const { w, link, row } = await linkOf(tx)
      await withdrawApplication(w.graceCtx, link.id)
      expect(await countRefusal(tx, link)).toEqual({ locked: false, emails: [] })
      expect((await row())?.refused).toBe(0)
    }))
})

describe('countsAsRefusal', () => {
  it('counts a field or file someone got wrong', () => {
    expect(countsAsRefusal({ name: 'Enter your full name' })).toBe(true)
    expect(countsAsRefusal({ idScanFile: 'That file isn’t a JPEG photo.' })).toBe(true)
  })

  it('doesn’t count a refusal that only asks for source of funds, or a choice gone meanwhile', () => {
    expect(countsAsRefusal({ sourceOfFunds: 'Choose where the money comes from' })).toBe(false)
    expect(countsAsRefusal({ sourceOfFunds: 'x', sourceOfFundsNote: 'y' })).toBe(false)
    expect(countsAsRefusal({ interest: APPLICATION_FIELD_MESSAGES.choose })).toBe(false)
    expect(countsAsRefusal({ planTemplateId: APPLICATION_FIELD_MESSAGES.choose })).toBe(false)
    expect(countsAsRefusal({ interest: APPLICATION_FIELD_MESSAGES.choose, pep: 'Answer' })).toBe(
      true,
    )
    expect(countsAsRefusal({})).toBe(false)
  })
})
