import { releaseFlags } from '../support/fixtures'
import { api, expect, test } from '../support/sales'

// Settings → Application form (Sales slice 4 PR 4, J-SAL-11's last step): Grace, who edits
// documents, turns on Next of kin and replaces the default declaration, sees both in the preview
// and the PDF, saves, and a new link asks it. Kemi (the auditor) reads it without changing it.

test.setTimeout(120_000)

const VG = 'Victoria Gardens Phase 2'
const WORDING =
  'I confirm that everything in this application is true. Victoria Gardens Dev. Ltd may check it with the authorities before any sale.'

test('Grace turns on Next of kin, replaces the declaration, previews and saves it', async ({
  fixture,
  signIn,
  playwright,
  baseURL,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const grace = await signIn('sales')
  await grace.goto(`/settings/application-form?company=${fixture.entities.victoria.id}`)
  await expect(grace.getByRole('heading', { name: 'Application form', level: 1 })).toBeVisible()
  await expect(grace.getByLabel('Company')).toHaveValue(fixture.entities.victoria.id)
  await expect(grace.getByText('Default wording', { exact: true })).toBeVisible()
  const save = grace.getByRole('button', { name: 'Save form' })
  await expect(save).toBeDisabled()

  const nextOfKin = grace.getByRole('switch', { name: /^Next of kin/ })
  await expect(nextOfKin).not.toBeChecked()
  await nextOfKin.click()
  await expect(nextOfKin).toBeChecked()

  const declaration = grace.getByRole('textbox', { name: 'Declaration' })
  await declaration.fill('Too short')
  await declaration.blur()
  await expect(grace.getByText(/Write the declaration, at least 20 characters/)).toBeVisible()
  await declaration.fill(WORDING)
  await expect(grace.getByText('Default wording', { exact: true })).toHaveCount(0)
  // The neutral wording can come back in one press, and goes again.
  await grace.getByRole('button', { name: 'Use default wording' }).click()
  await expect(grace.getByText('Default wording', { exact: true })).toBeVisible()
  await declaration.fill(WORDING)

  // The preview is the prospect's page, drawn by the server in a sandbox.
  const preview = grace.frameLocator('iframe[title="Preview: application form"]')
  await expect(preview.getByText('Next of kin').first()).toBeVisible()
  await expect(preview.getByText(/may check it with the authorities/).first()).toBeVisible()

  const [pdf] = await Promise.all([
    grace.waitForEvent('download'),
    grace.getByRole('button', { name: 'Download PDF' }).click(),
  ])
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/)

  await save.click()
  await expect(grace.getByText('Application form saved')).toBeVisible()
  await expect(save).toBeDisabled()
  await grace.reload()
  await expect(grace.getByRole('switch', { name: /^Next of kin/ })).toBeChecked()
  await expect(grace.getByRole('textbox', { name: 'Declaration' })).toHaveValue(WORDING)

  // A new link for that company's project asks it.
  const sent = await api<{ url: string }>(grace, 'sales/applications/send', {
    projectId: fixture.projects[VG],
  })
  const stranger = await playwright.request.newContext({ baseURL })
  const html = await (await stranger.get(new URL(sent.url).pathname)).text()
  expect(html).toContain('Next of kin')
  expect(html).toContain('may check it with the authorities')
  await stranger.dispose()
})

test('Kemi, without Documents edit, reads the form and its preview, and changes nothing', async ({
  fixture,
  signIn,
}) => {
  releaseFlags(fixture.organizationId, ['sales.applications'])
  const kemi = await signIn('auditor')
  await kemi.goto(`/settings/application-form?company=${fixture.entities.victoria.id}`)
  await expect(
    kemi.getByText(/Only people who edit documents for .+ can change this form\./),
  ).toBeVisible()
  await expect(kemi.getByRole('switch', { name: /^Next of kin/ })).toBeDisabled()
  await expect(kemi.getByRole('textbox', { name: 'Declaration' })).toHaveAttribute('readonly', '')
  await expect(kemi.getByRole('button', { name: 'Save form' })).toHaveCount(0)
  // The saved form's preview and its PDF (PR 5): what buyers get, never a draft.
  await expect(kemi.getByTitle('Preview: application form')).toBeVisible()
  const [pdf] = await Promise.all([
    kemi.waitForEvent('download'),
    kemi.getByRole('button', { name: 'Download PDF' }).click(),
  ])
  expect(pdf.suggestedFilename()).toMatch(/\.pdf$/)
  // Nothing to count or fix: the words alone, and None for a blank intro.
  await expect(kemi.getByText(/\/ 3,000/)).toHaveCount(0)
  await expect(kemi.getByText('None', { exact: true })).toBeVisible()
})
