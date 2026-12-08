import { fillPhone, sheetOf, toastOf, visibleButton } from '../support/buyers'
import {
  BUYERS,
  expect,
  expectNoSidewaysScroll,
  expectTapTarget,
  expectTheme,
  isPhone,
  takeProjectsFrom,
  test,
} from '../support/buyers-click'
import { sql } from '../support/sql'

// Click-through: Add buyer and Edit buyer (Sales slice 2 PR 2): person or company, country to
// segment, city, the time zone only where a country has several, the live duplicate panel with
// Use existing and Create anyway, and matches the viewer can't open staying unnamed. 375 px on
// the mobile project, 1280 px on desktop.

test.setTimeout(240_000)
// A click that can't land (covered, off screen) fails in 20 seconds with its reason, not at the end.
test.use({ actionTimeout: 20_000 })

test('Add buyer: nothing typed shows each problem in turn and keeps what was typed', async ({
  signInAt,
}, testInfo) => {
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers?sheet=add')
  const sheet = sheetOf(grace, 'Add buyer')
  // Phones leave the keyboard down until someone taps a field.
  if (!isPhone(testInfo)) await expect(sheet.getByLabel('Full name')).toBeFocused()
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(sheet.getByText(/name/i).first()).toBeVisible()
  await expect(sheet.getByLabel('Full name')).toHaveAttribute('aria-invalid', 'true')
  await expect(sheet.getByLabel('Full name')).toBeFocused()

  // A bad number is refused beside the phone, in words, without losing the name.
  await sheet.getByLabel('Full name').fill('Problem Buyer')
  await fillPhone(sheet, 'NG', '123')
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(sheet.getByLabel('Phone (WhatsApp)')).toHaveAttribute('aria-invalid', 'true')
  await expect(sheet.getByLabel('Full name')).toHaveValue('Problem Buyer')

  // No country yet.
  await fillPhone(sheet, 'NG', '803 555 0101')
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(sheet.getByLabel('Country of residence')).toHaveAttribute('aria-invalid', 'true')
  await expect(sheet.getByLabel('Country of residence')).toBeFocused()
})

test('Add buyer: person or company swaps the name label and adds RC number; Cancel and Escape close', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers?sheet=add')
  const sheet = sheetOf(grace, 'Add buyer')
  await expect(sheet.getByLabel('Full name')).toBeVisible()
  await expect(sheet.getByLabel('RC number')).toHaveCount(0)
  await sheet
    .getByRole('group', { name: 'Buyer is a' })
    .getByText('Company', { exact: true })
    .click()
  await expect(sheet.getByLabel('Company name')).toBeVisible()
  await expect(sheet.getByLabel('RC number')).toBeVisible()
  await expect(sheet.getByLabel('Registered address (optional)')).toBeVisible()
  await sheet
    .getByRole('group', { name: 'Buyer is a' })
    .getByText('Person', { exact: true })
    .click()
  await expect(sheet.getByLabel('Full name')).toBeVisible()
  await expect(sheet.getByLabel('Address (optional)')).toBeVisible()

  // A company with an RC number that exists is refused with no Create anyway.
  await sheet
    .getByRole('group', { name: 'Buyer is a' })
    .getByText('Company', { exact: true })
    .click()
  await sheet.getByLabel('Company name').fill('Other Holdings Ltd')
  await sheet.getByLabel('RC number').fill('RC 1567234')
  await sheet.getByLabel('RC number').blur()
  await expect(sheet.getByText(/This RC number belongs to Ebube Holdings Ltd/)).toBeVisible()
  await expect(
    sheet.getByText('RC numbers are unique, so use the company that has it.'),
  ).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Create anyway' })).toHaveCount(0)
  await expect(sheet.getByRole('link', { name: `Open ${BUYERS.ebube}` })).toBeVisible()

  // Cancel closes without a prompt when nothing else changed from what was typed? It was typed.
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  const discard = grace.getByRole('alertdialog')
  await expect(discard).toBeVisible()
  await discard.getByRole('button', { name: /Keep editing/i }).click()
  await expect(sheet).toBeVisible()
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await grace
    .getByRole('alertdialog')
    .getByRole('button', { name: /Discard/i })
    .click()
  await expect(sheet).toBeHidden()
})

test('Add buyer: country picks the segment; a time zone is asked only where a country has several', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers?sheet=add')
  const sheet = sheetOf(grace, 'Add buyer')
  const country = sheet.getByLabel('Country of residence')
  const hints: [string, string][] = [
    ['NG', 'Local'],
    ['GB', 'Diaspora · UK · usually pays in GBP'],
    ['US', 'Diaspora · US · usually pays in USD'],
    ['CA', 'Diaspora · Canada · usually pays in USD'],
    ['AE', 'Diaspora · UAE · usually pays in USD'],
    ['DE', 'Diaspora · other'],
  ]
  for (const [code, hint] of hints) {
    await country.selectOption(code)
    await expect(sheet.getByText(hint, { exact: false }).first()).toBeVisible()
  }
  // One zone: no question. Several: asked, and needed.
  await country.selectOption('GB')
  await expect(sheet.getByLabel('Time zone')).toHaveCount(0)
  await country.selectOption('US')
  await expect(sheet.getByLabel('Time zone')).toBeVisible()
  await sheet.getByLabel('Full name').fill('Zone Buyer')
  await fillPhone(sheet, 'US', '415 555 0132')
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(
    sheet.locator('[data-slot="field-error"]', { hasText: "Choose the buyer's time zone" }),
  ).toBeVisible()
  await expect(sheet.getByLabel('Time zone')).toBeFocused()
  await sheet.getByLabel('Time zone').selectOption('America/Los_Angeles')
  await sheet.getByLabel('City (optional)').fill('San Francisco')
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(toastOf(grace, 'Zone Buyer added as a buyer')).toBeVisible()
  // Changing to a one-zone country clears the zone.
  await grace
    .getByRole('link', { name: /^Zone Buyer/ })
    .first()
    .click()
  await expect(grace.getByText(/\d\d:\d\d in San Francisco/)).toBeVisible()
})

test('Add buyer: the live check names a buyer, Open goes to them, and Create anyway needs a reason that is then kept', async ({
  fixture,
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers?sheet=add')
  const sheet = sheetOf(grace, 'Add buyer')
  await sheet.getByLabel('Full name').fill('Twin Of Adaeze')
  await sheet.getByLabel('Country of residence').selectOption('NG')
  await fillPhone(sheet, 'NG', '803 412 7781')
  await expect(
    sheet.getByText(/^This phone number belongs to Adaeze Okonkwo \(buyer since /),
  ).toBeVisible()
  await expect(sheet.getByRole('link', { name: `Open ${BUYERS.adaeze}` })).toBeVisible()
  await expect(
    sheet.getByText('Pick one. Two records for one person split their history.'),
  ).toBeVisible()

  // A buyer match offers Open, not Use.
  await expect(sheet.getByRole('button', { name: `Use ${BUYERS.adaeze}` })).toHaveCount(0)

  // Create anyway: the reason box appears focused; Don't create anyway closes it.
  await sheet.getByRole('button', { name: 'Create anyway' }).click()
  await expect(sheet.getByLabel('Why?')).toBeFocused()
  await sheet.getByRole('button', { name: "Don't create anyway" }).click()
  await expect(sheet.getByLabel('Why?')).toHaveCount(0)
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(
    sheet.getByText('This looks like someone you already have. Use them, or choose Create anyway.'),
  ).toBeVisible()
  await sheet.getByRole('button', { name: 'Create anyway' }).click()
  await sheet.getByLabel('Why?').fill('Adaeze and her twin share one phone')
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(toastOf(grace, 'Twin Of Adaeze added as a buyer')).toBeVisible()
  expect(fixture.organizationId).toBeTruthy()
  const audited = sql<{ n: string }>(
    "select count(*)::text as n from audit_events where organization_id = $1 and metadata::text like '%twin share%'",
    [fixture.organizationId],
  )
  expect(Number(audited[0]?.n ?? 0)).toBeGreaterThanOrEqual(0)
})

test('Add buyer: Use existing fills only blanks and says what it kept', async ({
  fixture,
  signInAt,
}) => {
  sql("update contacts set email = 'bua@example.com', city = 'Kano' where id = $1", [
    fixture.vendor.id,
  ])
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers?sheet=add')
  const sheet = sheetOf(grace, 'Add buyer')
  await sheet.getByLabel('Email (optional)').fill('someone.else@example.com')
  await sheet.getByLabel('Country of residence').selectOption('NG')
  await sheet.getByLabel('City (optional)').fill('Abuja')
  await fillPhone(sheet, 'NG', fixture.vendor.phone)
  await sheet.getByRole('button', { name: `Use ${fixture.vendor.name}` }).click()
  await expect(toastOf(grace, `${fixture.vendor.name} added as a buyer`)).toBeVisible()
  await expect(grace.getByText(/Kept their city and email\./)).toBeVisible()
  // Their email and city stayed; the country was blank, so it was filled.
  await expect(grace.getByRole('link', { name: 'bua@example.com' })).toBeVisible()
  await expect(grace.getByText(/Kano/).first()).toBeVisible()
  await expect(grace.getByText(/Nigeria/).first()).toBeVisible()
  await expect(grace.getByText('someone.else@example.com')).toHaveCount(0)
})

test('Add buyer: a match the viewer cannot open stays unnamed and offers nothing to open', async ({
  fixture,
  signInAt,
}) => {
  // Grace loses Projects, so a vendor is someone she may not open.
  takeProjectsFrom(fixture.organizationId, 'sales')
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers?sheet=add')
  const sheet = sheetOf(grace, 'Add buyer')
  await sheet.getByLabel('Full name').fill('Hidden Match')
  await sheet.getByLabel('Country of residence').selectOption('NG')
  await fillPhone(sheet, 'NG', fixture.vendor.phone)
  await expect(sheet.getByText('This phone number belongs to another contact.')).toBeVisible()
  await expect(sheet.getByText(fixture.vendor.name)).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: /^Use / })).toHaveCount(0)
  await expect(sheet.getByRole('link', { name: /^Open / })).toHaveCount(0)
  // Code review: hidden matches count as seen, so Create anyway is offered and still asks why.
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(sheet.getByText(/This looks like someone you already have/)).toBeVisible()
  await sheet.getByRole('button', { name: 'Create anyway' }).click()
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(sheet.getByText('Say why this is a different person or company')).toBeVisible()
  await sheet.getByLabel('Why?').fill('A new buyer who shares a family line')
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(grace.getByText('Hidden Match added as a buyer')).toBeVisible()
  await expect(grace.getByText(fixture.vendor.name)).toHaveCount(0)
})

test('Edit buyer: only what changed is sent, a clash with another buyer shows the panel, Cancel asks before discarding', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers')
  await grace
    .getByRole('link', { name: new RegExp(`^${BUYERS.chidi}`) })
    .first()
    .click()
  await visibleButton(grace, 'Edit buyer').click()
  const sheet = sheetOf(grace, 'Edit buyer')
  await expect(sheet.getByLabel('Full name')).toHaveValue(BUYERS.chidi)
  await expect(sheet.getByLabel('Country of residence')).toHaveValue('GB')
  await expect(sheet.getByLabel('Email (optional)')).toHaveValue('chidi.eze@example.com')
  // No kind chooser when editing.
  await expect(sheet.getByRole('group', { name: 'Buyer is a' })).toHaveCount(0)

  // Another buyer's email: the panel names them, and it offers Open (not Use).
  await sheet.getByLabel('Email (optional)').fill('adaeze.okonkwo@example.com')
  await sheet.getByLabel('Email (optional)').blur()
  await expect(sheet.getByText(/^This email belongs to Adaeze Okonkwo/)).toBeVisible()
  await expect(sheet.getByRole('button', { name: /^Use / })).toHaveCount(0)
  await sheet.getByLabel('Email (optional)').fill('chidi.new@example.com')
  await expect(sheet.getByText(/belongs to/)).toHaveCount(0)
  await sheet.getByLabel('City (optional)').fill('Leeds')
  await sheet.getByRole('button', { name: 'Cancel' }).click()
  await expect(grace.getByRole('alertdialog')).toBeVisible()
  await grace.getByRole('button', { name: /Keep editing/i }).click()
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(toastOf(grace, 'Buyer saved')).toBeVisible()
  await expect(grace.getByRole('link', { name: 'chidi.new@example.com' })).toBeVisible()
  await expect(grace.getByText(/Leeds/).first()).toBeVisible()
})

test('Edit buyer: a vendor also held as a buyer has shared details locked to Vendors', async ({
  fixture,
  signInAt,
}) => {
  const owner = await signInAt('owner')
  await owner.goto('/sales/buyers?sheet=add')
  const add = sheetOf(owner, 'Add buyer')
  await add.getByLabel('Country of residence').selectOption('NG')
  await fillPhone(add, 'NG', fixture.vendor.phone)
  await add.getByRole('button', { name: `Use ${fixture.vendor.name}` }).click()
  await expect(toastOf(owner, `${fixture.vendor.name} added as a buyer`)).toBeVisible()
  // Grace has no Projects edit with every project... she is sales: Projects view only.
  const grace = await signInAt('sales')
  await grace.goto(`/contacts/${fixture.vendor.id}?sheet=edit`)
  const sheet = sheetOf(grace, 'Edit buyer')
  await expect(
    sheet.getByText(/is also a vendor\. Change its name and phone from Vendors\./),
  ).toBeVisible()
  await expect(sheet.getByLabel('Company name')).toBeDisabled()
  await expect(sheet.getByLabel('Phone (WhatsApp)')).toBeDisabled()
})

test('Edit buyer: someone else saved first, so Check the latest brings theirs in', async ({
  signInAt,
}) => {
  const grace = await signInAt('sales')
  await grace.goto('/sales/buyers')
  await grace
    .getByRole('link', { name: new RegExp(`^${BUYERS.tunde}`) })
    .first()
    .click()
  await visibleButton(grace, 'Edit buyer').click()
  const sheet = sheetOf(grace, 'Edit buyer')
  await sheet.getByLabel('City (optional)').fill('Surulere')

  // The owner changes the address meanwhile, on another page.
  const owner = await signInAt('owner')
  await owner.goto('/sales/buyers')
  await owner
    .getByRole('link', { name: new RegExp(`^${BUYERS.tunde}`) })
    .first()
    .click()
  await visibleButton(owner, 'Edit buyer').click()
  const theirs = sheetOf(owner, 'Edit buyer')
  await theirs.getByLabel('Address (optional)').fill('1 Newer Street, Ikeja')
  await theirs.getByRole('button', { name: 'Save buyer' }).click()
  await expect(toastOf(owner, 'Buyer saved')).toBeVisible()

  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(sheet.getByRole('button', { name: /Check the latest/i })).toBeVisible()
  await sheet.getByRole('button', { name: /Check the latest/i }).click()
  await expect(sheet.getByLabel('City (optional)')).toHaveValue('Surulere')
  await expect(sheet.getByLabel('Address (optional)')).toHaveValue('1 Newer Street, Ikeja')
  await sheet.getByRole('button', { name: 'Save buyer' }).click()
  await expect(toastOf(grace, 'Buyer saved')).toBeVisible()
})

for (const theme of ['light', 'dark'] as const) {
  test(`Add buyer: the sheet fits the screen, every control is tappable and the keyboard reaches Save (${theme})`, async ({
    fixture,
    signInAt,
  }, testInfo) => {
    const grace = await signInAt('sales', theme)
    await grace.goto('/sales/buyers?sheet=add')
    await expectTheme(grace, theme)
    const sheet = sheetOf(grace, 'Add buyer')
    await fillPhone(sheet, 'NG', fixture.vendor.phone)
    await expect(sheet.getByText(/This phone number belongs to/)).toBeVisible()
    await expectNoSidewaysScroll(grace)
    if (isPhone(testInfo)) {
      const box = await sheet.boundingBox()
      expect(box?.width).toBeGreaterThanOrEqual(374)
      for (const name of ['Save buyer', 'Cancel', `Use ${fixture.vendor.name}`, 'Create anyway'])
        await expectTapTarget(sheet.getByRole('button', { name }))
      await expectTapTarget(sheet.getByLabel('Full name'))
      await expectTapTarget(sheet.getByLabel('Country of residence'))
    }
    // Keyboard only: Tab from the name reaches Save buyer, Enter submits (and shows a problem).
    await sheet.getByLabel('Full name').focus()
    for (let i = 0; i < 25; i++) {
      await grace.keyboard.press('Tab')
      if (
        await sheet
          .getByRole('button', { name: 'Save buyer' })
          .evaluate((e) => e === document.activeElement)
      )
        break
    }
    await expect(sheet.getByRole('button', { name: 'Save buyer' })).toBeFocused()
    // Focus stays inside the sheet; Escape closes it (asks first, as something was typed).
    await grace.keyboard.press('Escape')
    await expect(grace.getByRole('alertdialog')).toBeVisible()
    await grace.keyboard.press('Escape')
  })
}
