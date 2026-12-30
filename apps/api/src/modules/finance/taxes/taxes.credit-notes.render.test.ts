import { sql } from 'drizzle-orm'
import { describe, expect, it, vi } from 'vitest'
import { createMemoryTransport } from '@/email/transports/memory'
import { withRollback } from '@/test/db'
import { drainOrganization, emailCreditNotes } from './credit-note-send'
import { remitAs, remitIn, taxesWorld } from './taxes.test-world'

// A credit note PDF that fails to render (Finance slice 10 PR 2): the renderer itself is made to
// throw, for one vendor or for all.

const broken = vi.hoisted(() => ({ for: null as string | null }))

vi.mock('@/documents/pdf/render', async (original) => {
  const real = await original<typeof import('@/documents/pdf/render')>()
  return {
    ...real,
    renderPdf: (element: Parameters<typeof real.renderPdf>[0]) => {
      const name = (element.props as { snapshot?: { number: string } }).snapshot?.number
      if (broken.for && (broken.for === '*' || name === broken.for)) {
        return Promise.reject(new Error('layout exploded'))
      }
      return real.renderPdf(element)
    },
  }
})

const T = { timeout: 120_000 }

describe('a PDF that cannot be rendered', () => {
  it('download is pdf_failed, stores and audits nothing, and works next time', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      await remitAs(tx, w, remitIn(w))
      const r = await tx.execute<{ id: string }>(sql`select id from wht_credit_notes
        where organization_id = ${w.org.id} order by number`)
      const id = r.rows[0]?.id ?? ''
      broken.for = '*'
      await expect(w.client().finance.taxes.creditNoteDownload({ id })).rejects.toMatchObject({
        code: 'CONFLICT',
        data: { reason: 'pdf_failed' },
      })
      const after = await tx.execute<{ files: number; audits: number }>(sql`select
        (select count(*)::int from files where organization_id = ${w.org.id}
          and purpose = 'wht_credit_note_pdf') as files,
        (select count(*)::int from audit_events where organization_id = ${w.org.id}
          and action = 'finance.wht_credit_note.link_issued') as audits`)
      expect(after.rows[0]).toEqual({ files: 0, audits: 0 })
      broken.for = null
      await expect(w.client().finance.taxes.creditNoteDownload({ id })).resolves.toMatchObject({
        fileName: 'WHT-CN-0001.pdf',
      })
    }),
  )

  it('one vendor’s broken note backs off; the other vendor is still emailed', T, () =>
    withRollback(async (tx) => {
      const w = await taxesWorld(tx)
      const out = await remitAs(tx, w, remitIn(w))
      await tx.execute(sql`update contacts set email = 'x-' || id || '@render.example'
        where organization_id = ${w.org.id} and id in (${w.bua.id}, ${w.roofing.id})`)
      await emailCreditNotes(await w.ctx(), { remittanceId: out.remittanceId })
      broken.for = 'WHT-CN-0001'
      const mailer = createMemoryTransport()
      const t = await drainOrganization({ db: tx, storage: w.storage, mailer }, w.org.id)
      broken.for = null
      expect(t).toMatchObject({ sent: 1, emails: 1, failed: 1 })
      const n = await tx.execute<{ s: string; a: number }>(sql`
        select email_status::text as s, email_attempts as a from wht_credit_notes
        where organization_id = ${w.org.id} order by number`)
      expect(n.rows).toEqual([
        { s: 'failed', a: 1 },
        { s: 'sent', a: 0 },
      ])
    }),
  )
})
