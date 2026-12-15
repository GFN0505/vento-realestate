import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { confirmOf, documentsOf, expect, openSale, test, toastOf } from '../support/allocations'
import { lagosToday, SIGNED_CONTRACT, uploadContract } from '../support/contracts'
import { newestEmail } from '../support/mailbox'
import { settle } from '../support/projects'

// J-SAL-07 (Sales slice 6 plan §8): Grace issues Adaeze's allocation letter from Home in two
// taps; the sales that aren't ready say why (blocked land too); Chidi's letter is reissued; the
// owner's threshold moves Adaeze in and out of the queue. Step 1b: Grace uploads the signed
// contract (v1, v2), the owner removes a wrong upload, Grace can't, and Facility sees only that
// one is on file. Desktop (1280 px) and phone (375 px).

test.setTimeout(180_000)

const queueOf = (page: Page) => page.getByRole('list', { name: 'Your queue' })

async function expectNoSeriousViolations(page: Page) {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([])
}

test('Grace allocates A-14 from Home: confirm, emailed, Allocated, AL v1 downloads and the tile reads Allocated', async ({
  fixture,
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/')
  await expect(queueOf(grace)).toContainText('A-14 ready for allocation')
  await expect(queueOf(grace)).toContainText('52% paid')
  await expect(queueOf(grace)).toContainText('Adaeze Okonkwo · Victoria Gardens Phase 2')

  // Tap 1: the row opens the subscription on its confirm.
  await queueOf(grace)
    .getByRole('link', { name: /^Issue allocation letter: A-14 ready for allocation/ })
    .click()
  const confirm = confirmOf(grace, 'Allocate A-14 to Adaeze Okonkwo?')
  await expect(confirm).toBeVisible()
  await expect(grace).toHaveURL(/allocate=1/)
  await expect(confirm).toContainText(
    'Adaeze Okonkwo has paid 52% (₦46,450,000.00 of ₦89,250,000.00).',
  )
  await expect(confirm).toContainText("It can't be undone")
  await expect(
    confirm.getByRole('switch', { name: 'Email the letter to a•••@example.com' }),
  ).toBeChecked()
  await expectNoSeriousViolations(grace)

  // Tap 2.
  await confirm.getByRole('button', { name: 'Allocate A-14' }).click()
  await expect(
    toastOf(grace, /^Allocation letter AL-\d{4} emailed to Adaeze Okonkwo$/),
  ).toBeVisible()
  await expect(confirm).toBeHidden()
  await expect(grace).not.toHaveURL(/allocate=1/)
  const email = await newestEmail('adaeze.okonkwo@example.com', 'sales_letter')
  expect(email.subject).toContain('allocation letter for Unit A-14')

  // The page: the chip, no button, and AL v1 on the Documents card.
  await expect(grace.getByText(/^Allocated \d{1,2} \w{3} \d{4}$/)).toBeVisible()
  await expect(grace.getByRole('button', { name: 'Issue allocation letter' })).toHaveCount(0)
  const docs = documentsOf(grace)
  await expect(docs.getByText(/^Allocation letter AL-\d{4} v1$/)).toBeVisible()
  const download = grace.waitForEvent('download')
  await docs.getByRole('button', { name: /^Download PDF, AL-\d{4} v1$/ }).click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/)

  // Home has let her go, and the unit grid reads Allocated.
  await grace.goto('/')
  await expect(grace.getByRole('heading', { name: 'Your queue' })).toBeVisible()
  await expect(grace.getByText('A-14 ready for allocation')).toHaveCount(0)
  await grace.goto(`/sales/units?project=${fixture.projects['Victoria Gardens Phase 2']}`)
  await expect(grace.getByRole('button', { name: /^A-14, .*Allocated/ })).toBeVisible()
})

test('sales that are not ready say why: held cash left out, overdue', async ({ signIn }) => {
  const grace = await signIn('sales')
  // Kelechi's ₦6m held for AML review isn't counted, so he is below the threshold.
  await openSale(grace, 'Kelechi Nwosu')
  const issue = grace.getByRole('button', { name: 'Issue allocation letter' })
  await expect(issue).toBeDisabled()
  // Beside the payment plan's received % (held cash counted), the reason says "cleared".
  await expect(issue).toHaveAccessibleDescription('30% cleared · allocation from 50%')
  const docs = documentsOf(grace)
  await expect(docs.getByText('Not yet')).toBeVisible()
  await expect(docs.getByText('30% cleared · allocation from 50%')).toBeVisible()
  await expect(
    docs.getByText("₦6,000,000.00 is held for AML review and isn't counted."),
  ).toBeVisible()

  await openSale(grace, 'Tunde Bakare')
  await expect(grace.getByRole('button', { name: 'Issue allocation letter' })).toBeDisabled()
  await expect(
    grace
      .getByText(
        /^₦[\d,.]+ overdue since \d{1,2} \w{3} \d{4}\. Allocation waits until it's paid\.$/,
      )
      .first(),
  ).toBeVisible()
})

test("Grace reissues Chidi's AL-0001 with a reason: v2, v1 superseded", async ({ signIn }) => {
  const grace = await signIn('sales')
  await openSale(grace, 'Chidi Eze')
  const docs = documentsOf(grace)
  await expect(docs.getByText('Allocation letter AL-0001 v1')).toBeVisible()
  await docs.getByRole('button', { name: 'Reissue letter' }).click()
  const dialog = confirmOf(grace, 'Reissue AL-0001?')
  await expect(dialog).toContainText('A letter can have up to 20 versions.')
  await expect(grace).toHaveURL(/sheet=reissue-allocation/)
  await dialog.getByRole('button', { name: 'Reissue letter' }).click()
  await expect(dialog.getByText('Say why, in a few words')).toBeVisible()
  await dialog.getByLabel('Why?').fill('Buyer’s address corrected')
  await dialog.getByRole('switch', { name: /^Email the new letter/ }).click()
  await dialog.getByRole('button', { name: 'Reissue letter' }).click()
  await expect(toastOf(grace, 'Allocation letter reissued · AL-0001 v2')).toBeVisible()
  await expect(docs.getByText('Allocation letter AL-0001 v2')).toBeVisible()
  await expect(docs.getByText('Superseded')).toBeVisible()
})

test("the owner's threshold at 60% takes Adaeze off Home, and back at 50% returns her", async ({
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.goto('/')
  await expect(queueOf(owner)).toContainText('A-14 ready for allocation')

  await owner.goto('/settings/sales')
  const threshold = owner.getByLabel('Allocation threshold')
  await expect(threshold).toHaveValue('50')
  await threshold.fill('101')
  await owner.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(owner.getByText('Enter a whole number from 1 to 100')).toBeVisible()
  await threshold.fill('60')
  await owner.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toastOf(owner, 'Allocation threshold set to 60%')).toBeVisible()

  await owner.goto('/')
  await expect(owner.getByRole('heading', { name: 'Your queue' })).toBeVisible()
  await expect(owner.getByText('A-14 ready for allocation')).toHaveCount(0)
  await openSale(owner, 'Adaeze Okonkwo')
  await expect(owner.getByText('52% paid · allocation from 60%').first()).toBeVisible()

  await owner.goto('/settings/sales')
  await owner.getByLabel('Allocation threshold').fill('50')
  await owner.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(toastOf(owner, 'Allocation threshold set to 50%')).toBeVisible()
  await owner.goto('/')
  await expect(queueOf(owner)).toContainText('A-14 ready for allocation')
})

test('Subscriptions: Ready to allocate lists Adaeze, Chidi reads Active · Allocated, a viewer has no button', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/subscriptions?status=ready_to_allocate')
  await expect(
    grace.getByRole('button', { name: 'Ready to allocate', pressed: true }),
  ).toBeVisible()
  await expect(grace.getByRole('link', { name: /Adaeze Okonkwo/ }).first()).toBeVisible()
  await expect(grace.getByRole('link', { name: /Chidi Eze/ })).toHaveCount(0)
  await grace.goto('/sales/subscriptions')
  const chidi = grace
    .getByRole('row', { name: /Chidi Eze/ })
    .or(grace.getByRole('listitem').filter({ hasText: 'Chidi Eze' }))
  await expect(chidi.getByText('Active · Allocated')).toBeVisible()

  // Kemi (Auditor) sees the sale and the letter, and nothing to act on, even from Home's link.
  const kemi = await signIn('auditor')
  await openSale(kemi, 'Adaeze Okonkwo')
  await kemi.goto(`${kemi.url()}?allocate=1`)
  await expect(kemi.getByRole('heading', { level: 1 })).toContainText('SUB-')
  // The link's ?allocate=1 is dropped: nothing for her to confirm.
  await expect(kemi).not.toHaveURL(/allocate=1/)
  await expect(kemi.getByRole('button', { name: 'Issue allocation letter' })).toHaveCount(0)
  await expect(kemi.getByRole('alertdialog')).toHaveCount(0)
  await expect(documentsOf(kemi).getByText('Ready to issue')).toBeVisible()
})

test('step 1b: Grace uploads the signed contract v1, then v2; Earlier versions holds v1; Download works', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  await openSale(grace, 'Adaeze Okonkwo')
  const docs = documentsOf(grace)
  await expect(docs.getByText('No signed contract yet.')).toBeVisible()
  await uploadContract(grace, 1)
  await expect(docs.getByText(/^Uploaded \d{1,2} \w{3} \d{4} by Grace Umeh$/)).toBeVisible()

  // A second scan, with the day it was signed and a note.
  await docs.getByRole('button', { name: 'Upload new version' }).click()
  const sheet = grace.getByRole('dialog', { name: 'Upload signed contract' })
  await sheet.getByLabel('Choose file').setInputFiles(SIGNED_CONTRACT)
  await sheet.getByLabel('Signed on (optional)').fill(lagosToday())
  await sheet.getByLabel('Note (optional)').fill('Witnessed at the Lekki office')
  await expect(sheet.getByText('Uploaded', { exact: true })).toBeVisible()
  await sheet.getByRole('button', { name: 'Upload contract' }).click()
  await expect(toastOf(grace, 'Signed contract uploaded · v2')).toBeVisible()
  await expect(docs.getByText('Contract of sale v2')).toBeVisible()
  await expect(docs.getByText(/^Signed \d{1,2} \w{3} \d{4} · uploaded /)).toBeVisible()

  await docs.getByRole('button', { name: 'Earlier versions · 1' }).click()
  await expect(docs.getByText('Contract v1', { exact: true })).toBeVisible()
  const download = grace.waitForEvent('download')
  await docs.getByRole('button', { name: 'Download, contract v2' }).click()
  expect((await download).suggestedFilename()).toMatch(/^SUB-\d{4} · Signed contract v2\.pdf$/)
  // Grace (Sales) can upload but not remove.
  await expect(docs.getByRole('button', { name: /^Remove this version/ })).toHaveCount(0)
  await expectNoSeriousViolations(grace)
})

test.describe('with Facility', () => {
  test.use({ fixtureOption: 'facility' })

  test('step 1b: the owner removes a wrong upload with a reason; Grace sees v1 only; Facility sees only "on file"', async ({
    signIn,
  }) => {
    // Chidi's signed contract v1 is seeded; Grace uploads a wrong v2.
    const grace = await signIn('sales')
    await openSale(grace, 'Chidi Eze')
    await expect(documentsOf(grace).getByText('Contract of sale v1')).toBeVisible()
    await uploadContract(grace, 2)

    const owner = await signIn('owner')
    await openSale(owner, 'Chidi Eze')
    const docs = documentsOf(owner)
    await docs.getByRole('button', { name: 'Remove this version, contract v2' }).click()
    const confirm = confirmOf(owner, 'Remove contract v2?')
    await expect(confirm).toContainText('Version 1 becomes the current contract.')
    await confirm.getByLabel('Why?').fill('Another buyer’s contract')
    await confirm.getByRole('button', { name: 'Remove v2' }).click()
    await expect(toastOf(owner, 'Contract v2 removed')).toBeVisible()
    await expect(docs.getByText('Contract of sale v1')).toBeVisible()
    // Kept, never deleted: the owner still sees it, struck through with the reason.
    await docs.getByRole('button', { name: 'Earlier versions · 1' }).click()
    await expect(
      docs.getByText(/^Removed .* by Olumide Bankole: Another buyer’s contract$/),
    ).toBeVisible()

    await grace.reload()
    const graceDocs = documentsOf(grace)
    await expect(graceDocs.getByText('Contract of sale v1')).toBeVisible()
    await expect(graceDocs.getByRole('button', { name: /^Earlier versions/ })).toHaveCount(0)
    await expect(graceDocs.getByRole('button', { name: /^Remove this version/ })).toHaveCount(0)

    const kunle = await signIn('facility')
    await openSale(kunle, 'Chidi Eze')
    const facilityDocs = documentsOf(kunle)
    await expect(facilityDocs.getByText('Signed contract on file')).toBeVisible()
    await expect(facilityDocs.getByRole('button', { name: /contract|^Upload/ })).toHaveCount(0)
  })
})

test.describe('blocked land', () => {
  test.use({ fixtureOption: 'blocked' })

  test("a caveat on the project's land refuses Adaeze's allocation and says who to ask", async ({
    signIn,
  }) => {
    const grace = await signIn('sales')
    await openSale(grace, 'Adaeze Okonkwo')
    const issue = grace.getByRole('button', { name: 'Issue allocation letter' })
    await expect(issue).toBeDisabled()
    const reason =
      /^Caveat on .+ blocks allocation on Victoria Gardens Phase 2\. Ask Land & legal\.$/
    await expect(documentsOf(grace).getByText(reason)).toBeVisible()
    await grace.goto('/')
    await expect(grace.getByText('A-14 ready for allocation')).toHaveCount(0)
  })
})
