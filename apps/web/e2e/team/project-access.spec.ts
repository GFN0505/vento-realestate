import type { Page } from '@playwright/test'
import { invitationPath, newestEmail } from '../support/mailbox'
import { expect, PROJECT_NAMES, projectOf, test } from '../support/projects'
import { HOME_GREETING } from '../support/sign-in'
import { chooseRole, openInviteSheet, openTeam, pasteEmails, uniqueAddress } from '../support/team'

// J-ONB-02 with a project limit (decision 0030): access is one kind at a time, and a member
// limited to a project sees only it.

const VICTORIA = PROJECT_NAMES.victoria

/** The person's row on desktop, or their card on a phone. */
const person = (page: Page, text: string) =>
  page
    .getByRole('row')
    .or(page.getByRole('listitem'))
    .filter({ hasText: text })
    .locator('visible=true')
    .first()

/** Opens someone's sheet: their name in the row on desktop, the whole card on a phone. */
const openPerson = (page: Page, name: string) =>
  page
    .getByRole('button', { name: new RegExp(`^${name}\\b`) })
    .locator('visible=true')
    .first()
    .click()

/** What a member limited to Victoria Gardens Phase 2 sees across Projects. */
async function expectOnlyVictoria(page: Page, parkviewId: string) {
  // The filter has nothing to choose: a fixed label.
  const label = page.getByText(VICTORIA, { exact: true }).locator('visible=true').first()
  await expect(label).toBeVisible()
  await expect(page.getByRole('combobox', { name: 'Project', exact: true })).toHaveCount(0)

  await page.goto('/projects')
  await expect(page.getByRole('heading', { name: 'Projects', level: 1 })).toBeVisible()
  await expect(page.getByRole('link', { name: VICTORIA }).first()).toBeVisible()
  await expect(page.getByText(PROJECT_NAMES.parkview)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'New project' })).toHaveCount(0)

  await page.goto(`/projects/${parkviewId}`)
  await expect(page.getByText('Project not found')).toBeVisible()
}

test('an owner invites a viewer to Some projects; they join seeing only Victoria Gardens Phase 2', async ({
  fixture,
  signIn,
  browser,
}, testInfo) => {
  const page = await signIn('owner')
  const email = uniqueAddress('halima')
  await openTeam(page)
  const sheet = await openInviteSheet(page)
  await pasteEmails(sheet, email)
  await chooseRole(sheet, 'Viewer')

  await sheet.getByRole('button', { name: /^Change access/ }).click()
  await sheet.getByRole('radio', { name: 'Some projects' }).check()
  await expect(sheet.getByText(/Elsewhere they'll see these projects' companies/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Send invitation', exact: true }).click()
  // One kind at a time: Some projects needs a project before anything is sent.
  await expect(sheet.getByText('Choose at least one project')).toBeVisible()
  await sheet.getByRole('checkbox', { name: VICTORIA }).check()
  await sheet.getByRole('button', { name: 'Send invitation', exact: true }).click()
  await expect(page.getByText(`Invitation sent to ${email}`)).toBeVisible()
  await expect(person(page, email)).toContainText(VICTORIA)

  const invitee = await browser.newContext({ ...testInfo.project.use })
  const tab = await invitee.newPage()
  await tab.goto(invitationPath(await newestEmail(email, 'invitation')))
  await expect(tab.getByText(`Only ${VICTORIA}`)).toBeVisible()
  await tab.getByLabel('Your name').fill('Halima Yusuf')
  await tab.getByLabel('Create a password').fill('Site-diary-2026')
  await tab.getByLabel('Confirm password').fill('Site-diary-2026')
  await tab.getByRole('button', { name: 'Accept invitation' }).click()
  await expect(tab.getByRole('heading', { name: HOME_GREETING })).toBeVisible()

  await expectOnlyVictoria(tab, projectOf(fixture, PROJECT_NAMES.parkview))
  await invitee.close()
})

test('limiting the project manager to one project hides New project, and a role change keeps the limit', async ({
  fixture,
  signIn,
}) => {
  const owner = await signIn('owner')
  await openTeam(owner)
  await openPerson(owner, 'Kunle Ojo')
  const sheet = owner.getByRole('dialog', { name: 'Kunle Ojo' })
  await sheet.getByRole('radio', { name: 'Some projects' }).check()
  await sheet.getByRole('checkbox', { name: VICTORIA }).check()
  await sheet.getByRole('button', { name: 'Save changes' }).click()
  await expect(owner.getByText('Access updated for Kunle Ojo')).toBeVisible()
  await expect(person(owner, 'Kunle Ojo')).toContainText(VICTORIA)

  const kunle = await signIn('pm')
  await expectOnlyVictoria(kunle, projectOf(fixture, PROJECT_NAMES.parkview))

  // A role change leaves the project limit alone: it's never widened.
  await openPerson(owner, 'Kunle Ojo')
  await chooseRole(sheet, 'Viewer')
  await sheet.getByRole('button', { name: 'Save changes' }).click()
  await expect(owner.getByText('Access updated for Kunle Ojo')).toBeVisible()
  await expect(person(owner, 'Kunle Ojo')).toContainText('Viewer')
  await expect(person(owner, 'Kunle Ojo')).toContainText(VICTORIA)
})
