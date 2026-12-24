import { expect, test } from '@playwright/test'
import { createMemberFixture, createSuperAdminFixture } from '../support/fixtures'
import { signInWithTotp } from '../support/sign-in'
import { openInviteSheet, pasteEmails } from '../support/team'

// A Vento Real Estate staff address can't join a customer workspace (decision 0023). Moved here
// from the console specs when the console got its own host (0067): this is the customer app.

test.describe('customers cannot invite staff addresses', () => {
  test('an owner who types a staff email in Invite people gets the neutral cannot-be-invited problem', async ({
    page,
  }) => {
    const staff = createSuperAdminFixture()
    const owner = createMemberFixture()
    await signInWithTotp(page, owner)
    await page.goto('/settings/team')
    const sheet = await openInviteSheet(page)

    await pasteEmails(sheet, staff.email)
    await sheet.getByRole('button', { name: 'Send invitation', exact: true }).click()

    await expect(
      sheet.getByRole('alert').getByText("This email can't be invited. Use a different email."),
    ).toBeVisible()
  })
})
