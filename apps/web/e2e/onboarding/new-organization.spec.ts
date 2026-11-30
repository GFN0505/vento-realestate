import { expect, type Page, test } from '@playwright/test'
import { createHalfOnboardedFixture, createMemberFixture } from '../support/fixtures'
import { toastOf } from '../support/land'
import { newestEmail, verificationCode } from '../support/mailbox'
import { enterPassword, expectOnOrganization, HOME_GREETING } from '../support/sign-in'
import { completeTwoStepSetup } from '../support/two-step'

// J-ONB-01: sign up, verify, create the organization and first entity, set up two-step.
test('a new owner signs up, sets up the organization and entity, and ends up signed in', async ({
  page,
}, testInfo) => {
  const unique = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const email = `e2e.signup.${testInfo.project.name}.${unique}@test.vento.ng`
  const password = 'Parkview-gate-2026'
  const company = `Lekki Gardens ${unique}`

  await page.goto('/sign-up')
  await page.getByLabel('Your name').fill('Amaka Obi')
  await page.getByLabel('Company').fill(company)
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByLabel('Confirm password').fill(password)
  await page.getByRole('checkbox', { name: /I agree to the/ }).check()
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await page.getByLabel('6-digit code').fill(await verificationCode(email))

  // Onboarding step 1: the company name carries over.
  await expect(page.getByRole('heading', { name: 'Your organization' })).toBeVisible()
  await expect(page.getByLabel('Organization name')).toHaveValue(company)
  await page.getByLabel('Head office state').selectOption({ label: 'Lagos' })
  await page.getByRole('button', { name: 'Continue' }).click()

  // Step 2: RC and TIN stay empty, which must not block.
  await expect(page.getByRole('heading', { name: 'First company' })).toBeVisible()
  await expect(page.getByLabel('Company name')).toHaveValue(company)
  await page.getByRole('button', { name: 'Finish setup' }).click()

  const secret = await completeTwoStepSetup(page, password)
  expect(secret).toMatch(/^[A-Z2-7]{16,}$/)

  await expect(
    page.getByRole('heading', { name: /^Good (morning|afternoon|evening), Amaka$/ }),
  ).toBeVisible()
  await expectOnOrganization(page, company)
})

test('a wrong verification code shows what to do and keeps the person on the page', async ({
  page,
}, testInfo) => {
  const unique = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const email = `e2e.badcode.${testInfo.project.name}.${unique}@test.vento.ng`

  await page.goto('/sign-up')
  await page.getByLabel('Your name').fill('Amaka Obi')
  await page.getByLabel('Company').fill(`Ikoyi Heights ${unique}`)
  await page.getByLabel('Work email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill('Parkview-gate-2026')
  await page.getByLabel('Confirm password').fill('Parkview-gate-2026')
  await page.getByRole('checkbox', { name: /I agree to the/ }).check()
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  const real = await verificationCode(email)
  const wrong = real === '000000' ? '111111' : '000000'

  await page.getByLabel('6-digit code').fill(wrong)

  await expect(page.getByRole('alert').filter({ hasText: "didn't match" })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
})

test('the sign-up form explains what is missing before sending anything', async ({ page }) => {
  await page.goto('/sign-up')

  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByText('Enter your full name')).toBeVisible()
  await expect(page.getByText('Enter your work email')).toBeVisible()
  // The password rules turn from grey to rose instead of a separate message.
  await expect(
    page.getByRole('listitem').filter({ hasText: /Not met:\s*At least 8 characters/ }),
  ).toBeVisible()
  await expect(
    page.getByRole('listitem').filter({ hasText: /Not met:\s*A special character/ }),
  ).toBeVisible()
  await expect(page.getByText('Agree to the terms and privacy notice to continue')).toBeVisible()
})

test('sign-up offers to fix a mistyped email provider in one click', async ({ page }) => {
  await page.goto('/sign-up')
  const email = page.getByLabel('Work email')
  await email.fill('amaka.obi@gmial.com')
  await page.getByLabel('Password', { exact: true }).click()

  await page.getByRole('button', { name: 'amaka.obi@gmail.com' }).click()

  await expect(email).toHaveValue('amaka.obi@gmail.com')
  await expect(page.getByText('Did you mean')).toHaveCount(0)
})

test('sign-up refuses a confirmation that differs from the password, without sending it', async ({
  page,
}) => {
  await page.goto('/sign-up')
  await page.getByLabel('Your name').fill('Amaka Obi')
  await page.getByLabel('Company').fill('Parkview Estates Ltd')
  await page.getByLabel('Work email').fill('amaka.mismatch@test.vento.ng')
  await page.getByLabel('Password', { exact: true }).fill('Vento-Test-2026!')
  await page.getByLabel('Confirm password').fill('Vento-Test-2027!')
  await page.getByRole('checkbox', { name: /I agree to the/ }).check()
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByText("Passwords don't match")).toBeVisible()
  await expect(page.getByLabel('Confirm password')).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Create your company account' })).toBeVisible()
})

test('signing up with an email that already has an account looks the same and emails the owner of it', async ({
  page,
}) => {
  const member = createMemberFixture()

  await page.goto('/sign-up')
  await page.getByLabel('Your name').fill('Someone Else')
  await page.getByLabel('Company').fill('Another Company Ltd')
  await page.getByLabel('Work email').fill(member.email)
  await page.getByLabel('Password', { exact: true }).fill('Parkview-gate-2026')
  await page.getByLabel('Confirm password').fill('Parkview-gate-2026')
  await page.getByRole('checkbox', { name: /I agree to the/ }).check()
  await page.getByRole('button', { name: 'Create account' }).click()

  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  const notice = await newestEmail(member.email, 'existing_account')
  expect(notice.subject).toBe('Someone tried to create a Vento Real Estate account with your email')
  expect(notice.text).toContain('Your account is unchanged')
})

test('leaving after step 1 and signing in again resumes at step 2', async ({ page }) => {
  const person = createHalfOnboardedFixture()

  await page.goto('/sign-in')
  await enterPassword(page, person.email, person.password)

  await expect(page.getByRole('heading', { name: 'First company' })).toBeVisible()
  await expect(page.getByLabel('Company name')).toHaveValue(person.organizationName)
})

test('an RC or TIN in the wrong format warns but does not stop Finish setup', async ({ page }) => {
  const person = createHalfOnboardedFixture()
  await page.goto('/sign-in')
  await enterPassword(page, person.email, person.password)

  await page.getByLabel('RC number').fill('12')
  await page.getByLabel('TIN', { exact: true }).fill('abc')
  await page.getByRole('button', { name: 'Finish setup' }).click()

  await expect(page).toHaveURL(/\/two-step\/setup/)
})

// J-ONB-01 step 6 (Projects slice 1): after two-step setup an organization with Projects and no
// project gets a third step. Projects is still internal, so these use an internal organization.
async function finishCompanyStep(page: Page, person: { email: string; password: string }) {
  await page.goto('/sign-in')
  await enterPassword(page, person.email, person.password)
  await page.getByRole('button', { name: 'Finish setup' }).click()
  await completeTwoStepSetup(page, person.password)
  await expect(page.getByRole('heading', { name: 'First project' })).toBeVisible()
}

test('step 3 creates the first project with no dates, and the setup checklist marks it done', async ({
  page,
}) => {
  const person = createHalfOnboardedFixture('internal')
  await finishCompanyStep(page, person)
  await expect(
    page
      .getByText(/^Step 3 of 3/)
      .locator('visible=true')
      .first(),
  ).toBeVisible()

  await page.getByLabel('Project name').fill('Victoria Gardens Phase 2')
  await page.getByLabel('State').selectOption({ label: 'Lagos' })
  await page.getByLabel('LGA').selectOption({ index: 1 })
  await page.getByRole('button', { name: 'Create project' }).click()

  await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  await expect(toastOf(page, 'Victoria Gardens Phase 2 created')).toBeVisible()
  await page.goto('/projects')
  // A table row on desktop, a card on phones.
  const project = page
    .getByRole('row', { name: /Victoria Gardens Phase 2/ })
    .or(page.getByRole('list', { name: 'Projects' }).getByRole('listitem'))
  await expect(project).toContainText('Planning')
  await expect(project).toContainText(person.organizationName)
  await page.goto('/')
  // Done steps fold into one line that names them.
  await expect(page.getByRole('region', { name: 'Finish setting up' })).toContainText(
    /4 steps done.*first project/,
  )
})

test('step 3 names what is missing, and Skip for now goes Home with the project step still open', async ({
  page,
}) => {
  const person = createHalfOnboardedFixture('internal')
  await finishCompanyStep(page, person)

  await page.getByRole('button', { name: 'Create project' }).click()
  await expect(page.getByLabel('Project name')).toBeFocused()
  await expect(page.getByLabel('Project name')).toHaveAttribute('aria-invalid', 'true')
  await page.getByRole('button', { name: 'Skip for now' }).click()

  await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Finish setting up' })).toContainText(
    'Create your first project, to do',
  )
})

test('an organization without Projects goes straight Home after setup', async ({ page }) => {
  const person = createHalfOnboardedFixture()
  await page.goto('/sign-in')
  await enterPassword(page, person.email, person.password)
  await page.getByRole('button', { name: 'Finish setup' }).click()

  await completeTwoStepSetup(page, person.password)

  await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'First project' })).toHaveCount(0)
})
