import { BUYERS, openBuyer, toastOf } from '../support/buyers'
import {
  api,
  expect,
  expectInsideScreen,
  expectTapTarget,
  expectTheme,
  isPhone,
  leaveOnlySalesToVerify,
  test,
} from '../support/buyers-click'

// Click-through: Verify and Flag (Sales slice 2 PR 2): the checklist, the notes, the maker
// refused, the "No one else could verify" fallback, a stale card, a flag refused twice, and the
// dialogs with the keyboard only. The sale's agent is never refused here: the agent list is a
// slice 3 seam (salesAgentsOf returns none), so that refusal is covered by the API tests only.

test.setTimeout(240_000)
// A click that can't land (covered, off screen) fails in 20 seconds with its reason, not at the end.
test.use({ actionTimeout: 20_000 })

test('Verify: the checklist shows what was saved, Cancel and Escape change nothing, and Verify KYC records it', async ({
  signInAt,
}) => {
  const ngozi = await signInAt('landLegal')
  await openBuyer(ngozi, BUYERS.ifeoma)
  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  const dialog = ngozi.getByRole('alertdialog', { name: `Verify ${BUYERS.ifeoma}'s KYC?` })
  const checked = dialog.getByRole('list', { name: 'What you checked' })
  await expect(checked.getByText(/ID: Passport •••••7730/)).toBeVisible()
  await expect(checked.getByText('Photo or scan of the ID: Added')).toBeVisible()
  await expect(checked.getByText('Occupation: Nurse')).toBeVisible()
  await expect(checked.getByText('Public office: No')).toBeVisible()
  await expect(dialog.getByLabel('Note (optional)')).toBeVisible()
  await expect(ngozi).toHaveURL(/sheet=verify/)

  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(ngozi).not.toHaveURL(/sheet=verify/)
  await expect(ngozi.getByText('Pending verification').first()).toBeVisible()
  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  await ngozi.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(ngozi.getByRole('button', { name: 'Verify KYC' })).toBeFocused()

  // A one-letter note is refused; a real one, or none, goes through.
  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  await dialog.getByLabel('Note (optional)').fill('ok')
  await dialog.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(dialog.getByText('Write a little more, or leave the note blank')).toBeVisible()
  await dialog.getByLabel('Note (optional)').fill('Passport matches the scan.')
  await dialog.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(toastOf(ngozi, `${BUYERS.ifeoma}'s KYC is verified`)).toBeVisible()
  await expect(ngozi.getByText(/^Verified by Ngozi Adeyemi, /)).toBeVisible()
  await expect(ngozi.getByText('Passport matches the scan.')).toBeVisible()
  await expect(ngozi.getByRole('button', { name: 'Verify KYC' })).toHaveCount(0)
})

test('Verify: the person who entered the details is refused in place, and Flag is still theirs to use', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.ifeoma)
  await expect(grace.getByRole('button', { name: 'Verify KYC' })).toBeDisabled()
  await expect(
    grace.getByText('You entered these details, so someone else verifies them.'),
  ).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Verify KYC' })).toHaveAccessibleDescription(
    'You entered these details, so someone else verifies them.',
  )
  // A link straight to the dialog does not open it either.
  await grace.goto(`${new URL(grace.url()).pathname}?sheet=verify`)
  await expect(grace.getByRole('alertdialog')).toHaveCount(0)

  await grace.getByRole('button', { name: 'Flag' }).click()
  const flag = grace.getByRole('alertdialog', { name: `Flag ${BUYERS.ifeoma}'s KYC?` })
  await expect(flag.getByText(/sales can't go live until someone verifies the KYC\./)).toBeVisible()
  await flag.getByRole('button', { name: 'Cancel' }).click()
  await expect(flag).toBeHidden()
})

test('Verify: when nobody else could, the person who entered the details verifies and the card says so', async ({
  fixture,
  signInAt,
}) => {
  leaveOnlySalesToVerify(fixture.organizationId)
  const grace = await signInAt('sales')
  await openBuyer(grace, BUYERS.ifeoma)
  await expect(grace.getByRole('button', { name: 'Verify KYC' })).toBeEnabled()
  await expect(
    grace.getByText('You entered these details, so someone else verifies them.'),
  ).toHaveCount(0)
  await grace.getByRole('button', { name: 'Verify KYC' }).click()
  await grace
    .getByRole('alertdialog', { name: `Verify ${BUYERS.ifeoma}'s KYC?` })
    .getByRole('button', { name: 'Verify KYC' })
    .click()
  await expect(toastOf(grace, `${BUYERS.ifeoma}'s KYC is verified`)).toBeVisible()
  await expect(grace.getByText(/^Verified by Grace Umeh, /)).toBeVisible()
  await expect(
    grace.getByText('No one else could verify, so the person who entered the details did.'),
  ).toBeVisible()
})

test('Flag: a note is needed, a flagged record offers Verify with a note and no second Flag', async ({
  signInAt,
}) => {
  const ngozi = await signInAt('landLegal')
  await openBuyer(ngozi, BUYERS.adaeze)
  await ngozi.getByRole('button', { name: 'Flag' }).click()
  const dialog = ngozi.getByRole('alertdialog', { name: `Flag ${BUYERS.adaeze}'s KYC?` })
  await expect(dialog.getByLabel('What needs checking?')).toBeFocused()
  await dialog.getByRole('button', { name: 'Flag KYC' }).click()
  await expect(dialog.getByText('Say what needs checking')).toBeVisible()
  await dialog.getByLabel('What needs checking?').fill('x')
  await dialog.getByRole('button', { name: 'Flag KYC' }).click()
  await expect(
    dialog
      .getByText(/./)
      .filter({ hasText: /Say|more|least|short/i })
      .first(),
  ).toBeVisible()
  await dialog.getByLabel('What needs checking?').fill('Employer letter is dated over a year ago.')
  await dialog.getByRole('button', { name: 'Flag KYC' }).click()
  await expect(toastOf(ngozi, `${BUYERS.adaeze}'s KYC is flagged`)).toBeVisible()
  await expect(ngozi.getByText(/^Flagged by Ngozi Adeyemi, /)).toBeVisible()
  await expect(ngozi.getByText('Employer letter is dated over a year ago.')).toBeVisible()
  await expect(ngozi.getByRole('button', { name: 'Flag' })).toHaveCount(0)
  await expect(ngozi.getByRole('button', { name: 'Verify KYC' })).toBeVisible()

  // The list agrees.
  await ngozi.goto('/sales/buyers?kyc=flagged')
  await expect(
    ngozi.getByRole('link', { name: new RegExp(`^${BUYERS.adaeze}`) }).first(),
  ).toBeVisible()
})

test('Flag: flagging twice is refused, in the dialog for a stale card and by the server for a fresh one', async ({
  signInAt,
}) => {
  const ngozi = await signInAt('landLegal')
  await openBuyer(ngozi, BUYERS.ifeoma)
  const id = await ngozi.evaluate(() => location.pathname.split('/').pop() ?? '')
  await ngozi.getByRole('button', { name: 'Flag' }).click()
  const dialog = ngozi.getByRole('alertdialog', { name: `Flag ${BUYERS.ifeoma}'s KYC?` })
  await dialog
    .getByLabel('What needs checking?')
    .fill('Photo page is cut off. Asked for a new scan.')

  // Meanwhile a colleague flags the same record.
  const other = await signInAt('owner')
  const before = await api<{ version: number }>(other, 'sales/kyc/get', { contactId: id })
  await api(other, 'sales/kyc/flag', {
    contactId: id,
    expectedVersion: before.version,
    note: 'Flagged first by the owner for a blurred scan.',
  })

  await dialog.getByRole('button', { name: 'Flag KYC' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog).toBeVisible()
  await expect(toastOf(ngozi, `${BUYERS.ifeoma}'s KYC is flagged`)).toHaveCount(0)

  // With the latest version, the server still says no.
  const latest = await api<{ version: number }>(other, 'sales/kyc/get', { contactId: id })
  await expect(
    api(other, 'sales/kyc/flag', {
      contactId: id,
      expectedVersion: latest.version,
      note: 'And again, which should not go through.',
    }),
  ).rejects.toThrow(/already_flagged|flagged already/)
})

test('Verify: a card that went stale tells the person, and the next try uses the new version', async ({
  signInAt,
}) => {
  const ngozi = await signInAt('landLegal')
  await openBuyer(ngozi, BUYERS.ifeoma)
  const id = await ngozi.evaluate(() => location.pathname.split('/').pop() ?? '')
  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  const dialog = ngozi.getByRole('alertdialog', { name: `Verify ${BUYERS.ifeoma}'s KYC?` })

  // Grace changes the occupation meanwhile: the version moves on and Grace is the maker again.
  const grace = await signInAt('sales')
  const was = await api<{ version: number }>(grace, 'sales/kyc/get', { contactId: id })
  await api(grace, 'sales/kyc/save', {
    contactId: id,
    expectedVersion: was.version,
    occupation: 'Senior nurse',
  })

  await dialog.getByRole('button', { name: 'Verify KYC' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  // The card reloaded: the new occupation shows, and Verify works again for Ngozi.
  await expect(ngozi.getByText('Senior nurse')).toBeVisible()
  await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
  await ngozi
    .getByRole('alertdialog', { name: `Verify ${BUYERS.ifeoma}'s KYC?` })
    .getByRole('button', { name: 'Verify KYC' })
    .click()
  await expect(toastOf(ngozi, `${BUYERS.ifeoma}'s KYC is verified`)).toBeVisible()
})

test('Verify and Flag: with the keyboard only, Tab stays inside the dialog and Enter on Verify confirms', async ({
  signInAt,
}) => {
  const ngozi = await signInAt('landLegal')
  await openBuyer(ngozi, BUYERS.ifeoma)
  await ngozi.getByRole('button', { name: 'Verify KYC' }).focus()
  await ngozi.keyboard.press('Enter')
  const dialog = ngozi.getByRole('alertdialog', { name: `Verify ${BUYERS.ifeoma}'s KYC?` })
  await expect(dialog).toBeVisible()
  for (let i = 0; i < 8; i++) {
    await ngozi.keyboard.press('Tab')
    const inside = await ngozi.evaluate(
      () => !!document.activeElement?.closest('[role="alertdialog"]'),
    )
    expect(inside, 'focus left the dialog').toBe(true)
  }
  await dialog.getByRole('button', { name: 'Verify KYC' }).focus()
  await ngozi.keyboard.press('Enter')
  await expect(toastOf(ngozi, `${BUYERS.ifeoma}'s KYC is verified`)).toBeVisible()
  await ngozi.getByRole('button', { name: 'Flag' }).focus()
  await ngozi.keyboard.press('Space')
  const flag = ngozi.getByRole('alertdialog', { name: `Flag ${BUYERS.ifeoma}'s KYC?` })
  await expect(flag.getByLabel('What needs checking?')).toBeFocused()
  await ngozi.keyboard.type('Passport photo page is blurred.')
  await ngozi.keyboard.press('Tab')
  await ngozi.keyboard.press('Tab')
  await ngozi.keyboard.press('Escape')
  await expect(flag).toBeHidden()
})

for (const theme of ['light', 'dark'] as const) {
  test(`Verify and Flag dialogs fit the screen and their buttons are tappable (${theme})`, async ({
    signInAt,
  }, testInfo) => {
    const ngozi = await signInAt('landLegal', theme)
    await openBuyer(ngozi, BUYERS.ebube)
    await expectTheme(ngozi, theme)
    await ngozi.getByRole('button', { name: 'Verify KYC' }).click()
    const dialog = ngozi.getByRole('alertdialog')
    await expect(dialog.getByLabel('Note', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Say what you checked to clear the flag.')).toBeVisible()
    await expectInsideScreen(ngozi, dialog)
    if (isPhone(testInfo)) {
      await expectTapTarget(dialog.getByRole('button', { name: 'Verify KYC' }))
      await expectTapTarget(dialog.getByRole('button', { name: 'Cancel' }))
    }
    await ngozi.keyboard.press('Escape')
    await expect(ngozi.getByRole('heading', { name: BUYERS.ebube, level: 1 })).toBeVisible()
  })
}
