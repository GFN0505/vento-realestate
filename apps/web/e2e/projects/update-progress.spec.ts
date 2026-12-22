import {
  expect,
  openProgressSheet,
  openProject,
  PROJECT_NAMES,
  projectOf,
  SURVEY_PDF,
  test,
  toastOf,
} from '../support/projects'

// J-PRJ-05: keep a project's progress current. Victoria Gardens Phase 2 starts at 46% with
// superstructure at 75% and its roof slab 12 days late.

const ROOF_SLAB = 'Roof slab · Block C'

test('raising superstructure and marking the roof slab done with a PDF saves once, and Undo restores it', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await openProject(page, projectOf(fixture, PROJECT_NAMES.victoria), PROJECT_NAMES.victoria)
  await expect(page.getByText('46%', { exact: true })).toBeVisible()
  await expect(page.getByText(`${ROOF_SLAB}`).first()).toBeVisible()
  await expect(page.getByText('12 days late').first()).toBeVisible()

  const sheet = await openProgressSheet(page)
  await expect(
    sheet.getByText(`${PROJECT_NAMES.victoria} · each change is added to the project's history`),
  ).toBeVisible()
  await expect(sheet.getByText(/Superstructure · 75%/).first()).toBeVisible()
  await sheet.getByRole('button', { name: 'Raise Superstructure by 5%' }).click()
  await expect(sheet.getByText('80%', { exact: true })).toBeVisible()
  await sheet.getByRole('checkbox', { name: `Mark done: ${ROOF_SLAB}` }).check()
  await sheet.getByLabel(/^Choose files?$/).setInputFiles(SURVEY_PDF)
  await expect(sheet.getByRole('button', { name: 'Save progress' })).toBeEnabled()
  await sheet.getByRole('button', { name: 'Save progress' }).click()

  const saved = toastOf(page, 'Progress saved · Superstructure 80%')
  await expect(saved).toBeVisible()
  await expect(sheet).toBeHidden()
  // 30% of the project is superstructure: 5 points of it is 1.5 of the whole (47.5%), read as
  // a whole number.
  await expect(page.getByText('48%', { exact: true })).toBeVisible()
  await expect(page.getByText('12 days late')).toHaveCount(0)

  await page.getByRole('button', { name: 'Undo' }).click()

  await expect(toastOf(page, 'Change undone')).toBeVisible()
  await expect(page.getByText('46%', { exact: true })).toBeVisible()
  await expect(page.getByText('12 days late').first()).toBeVisible()
})

test('when someone saved first, the message names them, the input stays, and Check the latest lets the next save through', async ({
  fixture,
  signIn,
  secondSession,
}) => {
  const id = projectOf(fixture, PROJECT_NAMES.victoria)
  const page = await signIn('pm')
  await openProject(page, id, PROJECT_NAMES.victoria)
  const sheet = await openProgressSheet(page)
  const other = await secondSession(page)
  await openProject(other, id, PROJECT_NAMES.victoria)
  const otherSheet = await openProgressSheet(other)

  await otherSheet.getByRole('button', { name: 'Raise Roofing by 5%' }).click()
  await otherSheet.getByRole('button', { name: 'Save progress' }).click()
  await expect(toastOf(other, 'Progress saved · Roofing 25%')).toBeVisible()

  await sheet.getByRole('button', { name: 'Raise Superstructure by 5%' }).click()
  await sheet.getByRole('button', { name: 'Save progress' }).click()

  await expect(
    sheet.getByText(
      `${fixture.members.pm.name} updated progress a moment ago. Check the latest, then save again.`,
    ),
  ).toBeVisible()
  await expect(sheet.getByText('80%', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: 'Check the latest' }).click()
  // The other save shows, and this person's own change is kept on top of it.
  await expect(sheet.getByRole('group', { name: /^Roofing · 25%/ })).toBeVisible()
  await expect(sheet.getByText('80%', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: 'Save progress' }).click()
  await expect(toastOf(page, 'Progress saved · Superstructure 80%')).toBeVisible()
})

test('a done date in the future is refused and the ticked milestone stays ticked', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await openProject(page, projectOf(fixture, PROJECT_NAMES.victoria), PROJECT_NAMES.victoria)
  const sheet = await openProgressSheet(page)
  const box = sheet.getByRole('checkbox', { name: `Mark done: ${ROOF_SLAB}` })
  await box.check()
  const doneOn = sheet.getByLabel('Done on')

  // The date field stops at today, so a later date can only be typed past its limit.
  await expect(doneOn).toHaveAttribute('max', /^\d{4}-\d{2}-\d{2}$/)
  await doneOn.fill('2099-01-01')
  await sheet.getByRole('button', { name: 'Save progress' }).click()

  await expect(sheet.getByText('Enter a date on or before today.')).toBeVisible()
  await expect(box).toBeChecked()
})

test('offline, Save progress is off and the sheet says so', async ({ fixture, signIn }) => {
  const page = await signIn('pm')
  await openProject(page, projectOf(fixture, PROJECT_NAMES.victoria), PROJECT_NAMES.victoria)
  const sheet = await openProgressSheet(page)
  await sheet.getByRole('button', { name: 'Raise Superstructure by 5%' }).click()
  await expect(sheet.getByRole('button', { name: 'Save progress' })).toBeEnabled()

  await page.context().setOffline(true)

  await expect(sheet.getByRole('button', { name: 'Save progress' })).toBeDisabled()
  await expect(sheet.getByText(/^You're offline/)).toBeVisible()
  await page.context().setOffline(false)
  await expect(sheet.getByRole('button', { name: 'Save progress' })).toBeEnabled()
})

test('Land & legal reads progress but has no Update progress button', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('landLegal')
  await openProject(page, projectOf(fixture, PROJECT_NAMES.victoria), PROJECT_NAMES.victoria)

  await expect(page.getByText('46%', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Update progress' })).toHaveCount(0)
})
