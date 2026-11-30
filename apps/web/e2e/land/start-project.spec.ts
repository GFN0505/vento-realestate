import type { Page } from '@playwright/test'
import { PARCELS, parcelOf } from '../support/land'
import { expect, PROJECT_NAMES, projectOf, test, toastOf } from '../support/projects'

// Projects slice 1 on the parcel page (J-PRJ-01's entry from Land): "In development · {project}"
// from the parcel's project links, and ⋯ Start a project on this parcel with the parcel and its
// location filled in. Desktop and phone (the `mobile` project is a Pixel 7).

const TRACT = 'Victoria Gardens tract'

async function openTract(page: Page, id: string) {
  await page.goto(`/land/${id}`)
  await expect(page.getByRole('heading', { name: TRACT, level: 1 })).toBeVisible()
}

test('the In development line links to the project built on the parcel', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  await openTract(page, parcelOf(fixture, PARCELS.victoriaTract).id)

  await expect(page.getByText('In development ·')).toBeVisible()
  // The stored status stays what Land set.
  await expect(page.getByText('Titled', { exact: true }).first()).toBeVisible()
  await page.getByRole('link', { name: PROJECT_NAMES.victoria }).click()

  await expect(page).toHaveURL(
    new RegExp(`/projects/${projectOf(fixture, PROJECT_NAMES.victoria)}`),
  )
  await expect(page.getByRole('heading', { name: PROJECT_NAMES.victoria, level: 1 })).toBeVisible()
})

test('Start a project fills in the parcel and its location, and creates the project on it', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const tract = parcelOf(fixture, PARCELS.victoriaTract)
  await openTract(page, tract.id)

  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Start a project on this parcel' }).click()

  const sheet = page.getByRole('dialog', { name: 'New project' })
  await expect(sheet).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`/projects\\?.*sheet=new.*parcel=${tract.id}`))
  await expect(sheet.getByRole('list', { name: 'Chosen parcels' })).toContainText(TRACT)
  await expect(sheet.getByLabel('Company')).toHaveValue(fixture.entities.victoria.id)
  await expect(sheet.getByLabel('State')).toHaveValue('Lagos')
  await expect(sheet.getByLabel('LGA')).toHaveValue('Eti-Osa')
  await expect(sheet.getByLabel('Area or town')).toHaveValue('Ajah')

  await sheet.getByLabel('Project name').fill('Victoria Gardens Phase 3')
  await sheet.getByLabel('Planned start').fill('2027-03-01')
  await sheet.getByLabel('Planned handover').fill('2028-09-30')
  await sheet.getByRole('button', { name: 'Next' }).click()
  await sheet.getByRole('button', { name: 'Create project' }).click()

  await expect(toastOf(page, 'Victoria Gardens Phase 3 created')).toBeVisible()
  await expect(
    page.getByRole('heading', { name: 'Victoria Gardens Phase 3', level: 1 }),
  ).toBeVisible()

  // Back on the parcel, both projects show beside its status.
  await openTract(page, tract.id)
  await expect(page.getByRole('link', { name: 'Victoria Gardens Phase 3' })).toBeVisible()
  await expect(page.getByRole('link', { name: PROJECT_NAMES.victoria })).toBeVisible()
})

test('closing New project started from a parcel goes back to the parcel', async ({
  fixture,
  signIn,
}) => {
  const page = await signIn('pm')
  const tract = parcelOf(fixture, PARCELS.victoriaTract)
  await openTract(page, tract.id)

  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Start a project on this parcel' }).click()
  const sheet = page.getByRole('dialog', { name: 'New project' })
  await expect(sheet.getByRole('list', { name: 'Chosen parcels' })).toContainText(TRACT)
  await sheet.getByRole('button', { name: 'Cancel' }).click()

  await expect(page).toHaveURL(new RegExp(`/land/${tract.id}`))
  await expect(page.getByRole('heading', { name: TRACT, level: 1 })).toBeVisible()
})
