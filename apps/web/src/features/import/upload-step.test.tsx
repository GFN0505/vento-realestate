import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import { draftFor } from './import-draft'
import { testFields as fields, testFile } from './import-fields.fixture'
import { UploadStep, type UploadWords } from './upload-step'

const words: UploadWords = {
  uploadTitle: (project) => `Sales register for ${project}`,
  promise: 'One row per unit.',
  drop: 'Drop a file',
  choose: 'Choose a file',
  replace: 'Drop another.',
  dropHint: 'Up to 3 rows.',
  chooseFile: 'Choose file',
  chooseAnother: 'Pick a different file',
  template: 'Download template',
  reading: 'Reading…',
}
const rows = (n: number) => [['Description'], ...Array.from({ length: n }, (_, i) => [`r${i}`])]

function renderUpload(draft = draftFor(fields, testFile(rows(2)))) {
  const onDraft = vi.fn()
  render(
    <UploadStep
      projectName="Parkview"
      fields={fields}
      words={words}
      draft={draft}
      onDraft={onDraft}
      notice={null}
    />,
  )
  return onDraft
}

describe('the shared Upload step', () => {
  it("speaks in the kind's words", () => {
    renderUpload()
    expect(screen.getByRole('heading', { name: 'Sales register for Parkview' })).toBeVisible()
    expect(screen.getByText('One row per unit.')).toBeVisible()
    expect(screen.getByText('Pick a different file')).toBeInTheDocument()
  })

  it("refuses a file over the kind's row limit", () => {
    renderUpload(draftFor(fields, testFile(rows(4))))
    expect(screen.getByText('This file has 4 rows. Import up to 3 at a time.')).toBeVisible()
  })

  it('matches the columns again when the heading row changes', async () => {
    const onDraft = renderUpload()
    await userEvent.click(screen.getByRole('button', { name: 'Change' }))
    await userEvent.click(screen.getByRole('radio', { name: /Row 2/ }))
    expect(onDraft).toHaveBeenCalledWith(expect.objectContaining({ headingRow: 2, mapping: {} }))
  })

  it('says a file with nothing under its headings can’t go on, with Change in reach', () => {
    renderUpload(draftFor(fields, testFile(rows(0))))
    expect(
      screen.getByText(
        'This file has no rows under its headings. Check the heading row or choose another file.',
      ),
    ).toBeVisible()
    expect(screen.getByRole('button', { name: 'Change' })).toBeVisible()
  })
})
