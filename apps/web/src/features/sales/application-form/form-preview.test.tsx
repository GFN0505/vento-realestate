import { screen } from '@testing-library/react'
import { DEFAULT_APPLICATION_DECLARATION, NO_APPLICATION_QUESTIONS } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { describe, expect, it } from 'vitest'
import { orpc } from '@/lib/orpc'
import { renderWithMe } from '@/test/render-with-me'
import { draftOf, type FormValues } from './application-form-values'
import { FormPreview } from './form-preview'

const ENTITY = '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a61'
const values: FormValues = {
  questions: NO_APPLICATION_QUESTIONS,
  intro: '',
  declaration: DEFAULT_APPLICATION_DECLARATION,
}
const HTML = '<p>Application to buy</p><script>alert(1)</script>'

describe('the application form preview', () => {
  it('draws the server page in an iframe with every sandbox restriction on', async () => {
    renderWithMe(
      <FormPreview values={values} entityId={ENTITY} company="Victoria Gardens Dev. Ltd" />,
      testMe('owner'),
      [],
      (qc) =>
        qc.setQueryData(
          orpc.sales.applicationForm.preview.queryKey({
            input: { entityId: ENTITY, draft: JSON.parse(JSON.stringify(draftOf(values))) },
          }),
          { html: HTML },
        ),
    )
    const frame = await screen.findByTitle('Preview: application form')
    // Empty, not missing: no scripts, forms, popups or same-origin access.
    expect(frame.getAttribute('sandbox')).toBe('')
    expect(frame.getAttribute('srcdoc')).toBe(HTML)
    // Only ever inside the frame, never in this page.
    expect(document.querySelector('script')).toBeNull()
  })
})

describe('the saved form preview', () => {
  it('asks for the saved form, with no draft, for people who can only read it', async () => {
    renderWithMe(
      <FormPreview values={null} entityId={ENTITY} company="Victoria Gardens Dev. Ltd" />,
      testMe('viewer'),
      [],
      (qc) =>
        qc.setQueryData(
          orpc.sales.applicationForm.preview.queryKey({ input: { entityId: ENTITY } }),
          { html: HTML },
        ),
    )
    const frame = await screen.findByTitle('Preview: application form')
    expect(frame.getAttribute('srcdoc')).toBe(HTML)
    expect(screen.getByRole('button', { name: 'Download PDF' })).toBeEnabled()
  })
})
