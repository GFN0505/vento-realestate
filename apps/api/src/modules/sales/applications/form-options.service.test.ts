import { DEFAULT_APPLICATION_DECLARATION, NO_APPLICATION_QUESTIONS } from '@vento/shared'
import { and, eq } from 'drizzle-orm'
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'
import { applicationFormOptions, auditEvents } from '@/db/schema'
import { ApplicationFormDocument } from '@/documents/pdf/application-form'
import { withRollback } from '@/test/db'
import { pdfText } from '@/test/pdf-text'
import { applicationsWorld } from './applications.test-world'
import { blankCompanyPdf, blankProjectPdf } from './blank-pdf'
import {
  DEFAULT_FORM_OPTIONS,
  formChanges,
  getApplicationForm,
  saveApplicationForm,
  snapshotOf,
} from './form-options.service'
import { previewApplicationForm } from './preview'

// Each company's form options (plan §12 *Options*) and the blank PDF (plan §9).

const DECLARATION = 'I confirm that everything in this application to Victoria Gardens is true.'
const asked = { ...NO_APPLICATION_QUESTIONS, nextOfKin: true, heardFrom: true }

describe('application form options', () => {
  it('reads the defaults, saves a version, audits markers only, and refuses a stale save', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const before = await getApplicationForm(ctx, w.victoria.id)
      expect(before).toMatchObject({
        companyName: 'Victoria Gardens Dev. Ltd',
        questions: NO_APPLICATION_QUESTIONS,
        declaration: DEFAULT_APPLICATION_DECLARATION,
        isDefaultDeclaration: true,
        version: 0,
        can: { edit: true },
      })
      const saved = await saveApplicationForm(ctx, {
        entityId: w.victoria.id,
        expectedVersion: 0,
        questions: asked,
        intro: 'Welcome to Victoria Gardens.',
        declaration: DECLARATION,
      })
      expect(saved).toMatchObject({
        version: 1,
        isDefaultDeclaration: false,
        updatedByName: 'Grace Umeh',
        questions: asked,
      })
      const [event] = await tx
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.organizationId, w.org.id),
            eq(auditEvents.action, 'sales.application_form.updated'),
          ),
        )
      expect(event?.metadata).toMatchObject({
        changes: [
          'Now asks: Next of kin',
          'Now asks: How did you hear about us?',
          'Intro changed',
          'Declaration changed',
        ],
      })
      expect(JSON.stringify(event)).not.toContain('Welcome')
      await expect(
        saveApplicationForm(ctx, {
          entityId: w.victoria.id,
          expectedVersion: 0,
          questions: asked,
          intro: null,
          declaration: DECLARATION,
        }),
      ).rejects.toMatchObject({ data: { reason: 'stale' } })
      // Parkview keeps its defaults.
      expect((await getApplicationForm(ctx, w.parkview.id)).version).toBe(0)
    }))

  it('a first save equal to the defaults writes and audits nothing', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const same = await saveApplicationForm(ctx, {
        entityId: w.victoria.id,
        expectedVersion: 0,
        questions: NO_APPLICATION_QUESTIONS,
        intro: null,
        declaration: DEFAULT_APPLICATION_DECLARATION,
      })
      expect(same.version).toBe(0)
      expect(
        await tx
          .select({ id: applicationFormOptions.id })
          .from(applicationFormOptions)
          .where(eq(applicationFormOptions.organizationId, w.org.id)),
      ).toEqual([])
      const events = await tx
        .select({ action: auditEvents.action })
        .from(auditEvents)
        .where(eq(auditEvents.organizationId, w.org.id))
      expect(events.map((e) => e.action)).not.toContain('sales.application_form.updated')
    }))

  it('needs Documents edit with the whole company; outside it is not found', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const input = {
        entityId: w.victoria.id,
        expectedVersion: 0,
        questions: asked,
        intro: null,
        declaration: DECLARATION,
      }
      // Funmi (admin) reaches Parkview only.
      await expect(saveApplicationForm(await w.ctxOf(w.funmi.user), input)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
      // Halima is limited to a project: a project isn't a company.
      const halima = await w.ctxOf(w.halima.user)
      expect((await getApplicationForm(halima, w.victoria.id)).can.edit).toBe(false)
      await expect(saveApplicationForm(halima, input)).rejects.toMatchObject({ code: 'FORBIDDEN' })
      // Kunle (project manager) has Documents view only.
      await expect(saveApplicationForm(await w.ctxOf(w.kunle.user), input)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      })
    }))

  it('names each change, and the snapshot marks the default wording', () => {
    expect(
      formChanges(DEFAULT_FORM_OPTIONS, {
        questions: { ...NO_APPLICATION_QUESTIONS, employer: true },
        intro: null,
        declaration: DEFAULT_APPLICATION_DECLARATION,
      }),
    ).toEqual(['Now asks: Employer'])
    expect(snapshotOf(DEFAULT_FORM_OPTIONS)).toMatchObject({
      version: 0,
      isDefaultDeclaration: true,
    })
  })

  it('previews a draft as escaped HTML', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const { html } = await previewApplicationForm(await w.ctxOf(w.grace.user), {
        entityId: w.victoria.id,
        draft: { questions: asked, intro: '<script>x</script>', declaration: DECLARATION },
      })
      expect(html).toContain('Next of kin: full name')
      expect(html).toContain('&lt;script&gt;')
      expect(html).not.toContain('<script>')
    }))

  it('lets anyone who sees the form preview and print the saved one, but not a draft', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      await saveApplicationForm(await w.ctxOf(w.grace.user), {
        entityId: w.victoria.id,
        expectedVersion: 0,
        questions: asked,
        intro: null,
        declaration: DECLARATION,
      })
      // Halima (limited to a project) sees Victoria's form but can't change it.
      const halima = await w.ctxOf(w.halima.user)
      const { html } = await previewApplicationForm(halima, { entityId: w.victoria.id })
      expect(html).toContain('Next of kin: full name')
      expect(html).toContain('everything in this application to Victoria Gardens')
      const pdf = await blankCompanyPdf(halima, { entityId: w.victoria.id })
      expect(pdf.type).toBe('application/pdf')
      const draft = { questions: asked, intro: null, declaration: DECLARATION }
      await expect(
        previewApplicationForm(halima, { entityId: w.victoria.id, draft }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      await expect(
        blankCompanyPdf(halima, { entityId: w.victoria.id, draft }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' })
      // Funmi reaches Parkview only: Victoria's saved form is not found.
      const funmi = await w.ctxOf(w.funmi.user)
      await expect(
        previewApplicationForm(funmi, { entityId: w.victoria.id }),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' })
      await expect(blankCompanyPdf(funmi, { entityId: w.victoria.id })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))
})

describe('blank application form PDF', () => {
  it('draws a PDF of the project’s company form, and a draft from Settings', () =>
    withRollback(async (tx) => {
      const w = await applicationsWorld(tx)
      const ctx = await w.ctxOf(w.grace.user)
      const file = await blankProjectPdf(ctx, w.vg.id)
      expect(file.type).toBe('application/pdf')
      expect(file.name).toBe('Victoria Gardens Phase 2 application form.pdf')
      const bytes = new Uint8Array(await file.arrayBuffer())
      expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-')
      const draft = await blankCompanyPdf(ctx, {
        entityId: w.victoria.id,
        draft: { questions: asked, intro: null, declaration: DECLARATION },
      })
      expect(draft.size).toBeGreaterThan(1000)
      await expect(blankProjectPdf(await w.ctxOf(w.funmi.user), w.vg.id)).rejects.toMatchObject({
        code: 'NOT_FOUND',
      })
    }))

  it('lays out every field the form asks, the declaration and the privacy notice, and nothing personal', () => {
    const text = pdfText(
      createElement(ApplicationFormDocument, {
        company: { name: 'Victoria Gardens Dev. Ltd', rcNumber: 'RC 1234567' },
        colours: {
          primary: '#121A3F',
          onPrimary: '#FFFFFF',
          accent: '#2F6FED',
          accentText: '#1F4FB8',
          tint1: '#F0F1F5',
          tint2: '#E1E3EB',
          tint3: '#C9CCD9',
        } as never,
        contact: { address: null, phone: '+234 803 000 0000', email: 'sales@victoriagardens.ng' },
        logo: null,
        projectName: 'Victoria Gardens Phase 2',
        form: snapshotOf({
          questions: asked,
          intro: 'Welcome.',
          declaration: DECLARATION,
          version: 1,
        }),
      }),
    )
    for (const words of [
      'Application to buy',
      'Victoria Gardens Phase 2',
      'Welcome.',
      'Passport or driver',
      'DD / MM / YYYY',
      'Attached',
      'Victoria Gardens Dev. Ltd · RC 1234567',
      'Next of kin: full name',
      'How did you hear about us?',
      DECLARATION,
      'Signature',
      'sales@victoriagardens.ng',
    ]) {
      expect(text, words).toContain(words)
    }
    expect(text).not.toContain('Employer')
    // Paper never names file types, the organization or Vento (design note §6).
    for (const never of ['JPEG', 'JPG', 'PDF', 'Vento']) expect(text, never).not.toContain(never)
  })
})
