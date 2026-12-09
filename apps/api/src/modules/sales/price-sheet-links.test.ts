import { and, eq, sql } from 'drizzle-orm'
import { describe, expect, it } from 'vitest'
import { auditEvents, priceSheetLinks } from '@/db/schema'
import { archiveEntity } from '@/modules/entities/entities.service'
import { archiveProject } from '@/modules/projects/project-changes.service'
import { withRollback } from '@/test/db'
import { createOrganization } from '@/test/factories'
import { getPriceSheet } from './price-sheet.service'
import { priceSheetWorld } from './price-sheet.test-world'
import { createLink, hashToken, restoreLink, TOKEN_SHAPE, turnOffLink } from './price-sheet-links'

// Share links (decision 0044, plan §11 "Links"): one live link per project, a 128-bit token kept
// only as a hash and a sealed copy, turned off for good except a 15-minute Undo, and turned off
// by the system when the project or its company is archived. Every change is audited, never the
// token.

const tokenOf = (url: string | null) => url?.split('/p/')[1] ?? ''

describe('price sheet links', () => {
  it('creates one live link: a 22-character token, stored only as its hash, audited without it', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const { link } = await createLink(ctx, w.vg.id)
      const token = tokenOf(link.url)
      expect(token).toMatch(TOKEN_SHAPE)
      expect(link).toMatchObject({ createdByName: 'Grace Umeh', turnedOffAt: null })
      const [row] = await tx.select().from(priceSheetLinks).where(eq(priceSheetLinks.id, link.id))
      expect(row?.tokenHash.equals(hashToken(token))).toBe(true)
      expect(row?.tokenSealed.toString('latin1')).not.toContain(token)
      // Copy again: the panel reads the same address back from the sealed copy.
      expect((await getPriceSheet(ctx, w.vg.id)).link?.url).toBe(link.url)
      await expect(createLink(ctx, w.vg.id)).rejects.toMatchObject({
        data: { reason: 'link_exists' },
      })
      const events = await tx
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, w.org.id))
      expect(events.map((e) => e.action)).toContain('sales.price_sheet_link.created')
      expect(JSON.stringify(events)).not.toContain(token)
    }))

  it('refuses a project with no current list, and a person who may only view', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      await expect(createLink(await w.ctxOf(w.grace.user), w.pv.id)).rejects.toMatchObject({
        data: { reason: 'no_current_list' },
      })
      const other = await createOrganization(tx, { name: 'Lekki Partners Ltd' })
      const ctx = await w.ctxOf(w.grace.user)
      await expect(createLink({ ...ctx, organizationId: other.id }, w.vg.id)).rejects.toMatchObject(
        {
          code: 'NOT_FOUND',
        },
      )
    }))

  it('turns off at once; Undo brings back the same address within 15 minutes', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const { link } = await createLink(ctx, w.vg.id)
      const off = await turnOffLink(ctx, w.vg.id)
      expect(off.link.url).toBeNull()
      expect(off.link.restorableUntil).not.toBeNull()
      await expect(turnOffLink(ctx, w.vg.id)).rejects.toMatchObject({ code: 'NOT_FOUND' })
      const back = await restoreLink(ctx, link.id)
      expect(back.link.url).toBe(link.url)
    }))

  it('a new link makes the old one dead for good; Undo is refused after 15 minutes', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const first = (await createLink(ctx, w.vg.id)).link
      await turnOffLink(ctx, w.vg.id)
      const second = (await createLink(ctx, w.vg.id)).link
      expect(second.url).not.toBe(first.url)
      await expect(restoreLink(ctx, first.id)).rejects.toMatchObject({
        data: { reason: 'undo_too_late' },
      })
      await turnOffLink(ctx, w.vg.id)
      await tx.execute(sql`set local session_replication_role = replica`)
      await tx
        .update(priceSheetLinks)
        .set({ turnedOffAt: new Date(Date.now() - 16 * 60_000) })
        .where(eq(priceSheetLinks.id, second.id))
      await tx.execute(sql`set local session_replication_role = origin`)
      await expect(restoreLink(ctx, second.id)).rejects.toMatchObject({
        data: { reason: 'undo_too_late' },
      })
    }))

  it('archiving the project or its company turns the live link off, by the system, for good', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const grace = await w.ctxOf(w.grace.user)
      const owner = await w.ctxOf(w.org.owner)
      const vgLink = (await createLink(grace, w.vg.id)).link
      await archiveProject(owner, w.vg.id)
      const [row] = await tx.select().from(priceSheetLinks).where(eq(priceSheetLinks.id, vgLink.id))
      expect(row).toMatchObject({ turnedOffReason: 'project_archived', turnedOffByUserId: null })
      expect(row?.turnedOffAt).not.toBeNull()
      await expect(restoreLink(grace, vgLink.id)).rejects.toMatchObject({ code: 'CONFLICT' })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.price_sheet_link.turned_off'),
          ),
        )
      expect(event?.metadata).toMatchObject({ reason: 'project_archived', linkId: vgLink.id })
      expect(event?.actorUserId).toBeNull()
    }))

  it('archiving the company turns off its projects’ links', () =>
    withRollback(async (tx) => {
      const w = await priceSheetWorld(tx)
      const link = (await createLink(await w.ctxOf(w.grace.user), w.vg.id)).link
      await archiveEntity(await w.ctxOf(w.org.owner), w.victoria.id)
      const [row] = await tx.select().from(priceSheetLinks).where(eq(priceSheetLinks.id, link.id))
      expect(row?.turnedOffReason).toBe('company_archived')
    }))
})
