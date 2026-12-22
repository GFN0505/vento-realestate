import {
  expectAccessible,
  expectNoSidewaysScroll,
  failAllocate,
  patchDetail,
  phone,
  tabTo,
} from '../support/allocation-click'
import {
  confirmOf,
  documentsOf,
  expect,
  issueOf,
  openSale,
  test,
  toastOf,
} from '../support/allocations'

// Click-through of allocation's screens (Sales slice 6 PR 5, owner's rule: every button): the
// header's Issue allocation letter and the Documents card's, by mouse and by keyboard; the
// confirm (Not now, Esc, Back, the email switch, a server failure, offline, submit); Home's
// out-of-date link; the allocation letter's Download PDF, Share, Email again and Reissue letter
// (Cancel, Esc, the reason's check, submit); a letter at its 20th version; an allocation
// recorded from the sales register; the Ready to allocate chip and its empty state; and
// Settings → Sales' threshold (save, its checks, read-only). 1280 and 375 px; axe in light and
// dark on each.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test("the confirm: Not now, Esc and Back close it; a failure and offline keep it open; email off, then the toast's Share", async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await openSale(grace, 'Adaeze Okonkwo')
  const issue = issueOf(grace)
  const confirm = confirmOf(grace, 'Allocate A-14 to Adaeze Okonkwo?')
  await expect(documentsOf(grace).getByText('Ready to issue')).toBeVisible()
  await expectNoSidewaysScroll(grace)

  await issue.click()
  await expect(confirm).toBeVisible()
  await confirm.getByRole('button', { name: 'Not now' }).click()
  await expect(confirm).toBeHidden()
  await expect(grace).not.toHaveURL(/allocate=1/)

  await issue.click()
  await expect(confirm).toBeVisible()
  await grace.keyboard.press('Escape')
  await expect(confirm).toBeHidden()

  // Opened from the page, Back closes it and stays on the sale.
  await issue.click()
  await expect(confirm).toBeVisible()
  await grace.goBack()
  await expect(confirm).toBeHidden()
  await expect(grace.getByRole('heading', { level: 1 })).toContainText('SUB-')

  // A server failure stays in the dialog in plain words; Try again works once it's back.
  const release = await failAllocate(grace)
  await issue.click()
  await confirm.getByRole('button', { name: 'Allocate A-14' }).click()
  await expect(confirm.getByRole('alert')).not.toBeEmpty()
  await expect(confirm).toBeVisible()
  release()

  await grace.context().setOffline(true)
  await confirm.getByRole('button', { name: 'Allocate A-14' }).click()
  await expect(confirm.getByRole('alert')).toContainText(/offline/i)
  await grace.context().setOffline(false)

  const email = confirm.getByRole('switch', { name: 'Email the letter to a•••@example.com' })
  await email.click()
  await expect(email).not.toBeChecked()
  await confirm.getByRole('button', { name: 'Allocate A-14' }).click()
  const toast = toastOf(grace, /^A-14 allocated · AL-\d{4}$/)
  await expect(toast).toBeVisible()
  // Share from the toast: the phone's share sheet, or on a computer the file downloads.
  if (!phone(testInfo)) {
    const download = grace.waitForEvent('download')
    await grace
      .getByRole('region', { name: /^Notifications/ })
      .getByRole('button', { name: 'Share' })
      .click()
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/)
  }
  await expect(grace.getByText(/^Allocated \d{1,2} \w{3} \d{4}$/)).toBeVisible()
  await expectAccessible(grace)
})

test("the allocation letter's buttons: Download PDF, Email again, Share on phones, Reissue letter (Cancel, Esc, the reason's check, submit), in dark mode", async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await grace.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  if (phone(testInfo)) {
    // A phone that can share files: record what was shared instead of opening a share sheet.
    await grace.addInitScript(() => {
      const shared: string[] = []
      Object.assign(window, { __shared: shared })
      navigator.canShare = () => true
      navigator.share = async (data?: ShareData) => {
        shared.push(data?.title ?? '')
      }
    })
  }
  await openSale(grace, 'Chidi Eze')
  const docs = documentsOf(grace)
  await expect(docs.getByText('Allocation letter AL-0001 v1')).toBeVisible()
  await expect(grace.getByText(/^Allocated \d{1,2} \w{3} \d{4}$/)).toBeVisible()
  await expectNoSidewaysScroll(grace)
  await expectAccessible(grace)

  const download = grace.waitForEvent('download')
  await docs.getByRole('button', { name: 'Download PDF, AL-0001 v1' }).click()
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/)

  const letterRow = docs.getByRole('listitem').filter({ hasText: 'Allocation letter AL-0001 v1' })
  await letterRow.getByRole('button', { name: 'Email again' }).click()
  await expect(toastOf(grace, 'Allocation letter emailed to Chidi Eze')).toBeVisible()

  if (phone(testInfo)) {
    await letterRow.getByRole('button', { name: 'Share' }).click()
    await expect
      .poll(() => grace.evaluate(() => (window as unknown as { __shared: string[] }).__shared))
      .toEqual(['Allocation letter · B-02 · Chidi Eze'])
  } else {
    await expect(letterRow.getByRole('button', { name: 'Share' })).toHaveCount(0)
  }

  // Reissue letter: Cancel, then Esc, each leaves v1 as it is.
  const reissue = docs.getByRole('button', { name: 'Reissue letter' })
  const dialog = confirmOf(grace, 'Reissue AL-0001?')
  await reissue.click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Why?')).toBeFocused()
  await expectAccessible(grace)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await expect(reissue).toBeFocused()
  await reissue.click()
  await expect(dialog).toBeVisible()
  await grace.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(docs.getByText('Allocation letter AL-0001 v1')).toBeVisible()
  await expect(docs.getByText('Superseded')).toHaveCount(0)

  // Submit: no reason is caught in the dialog; with one, v2 replaces v1.
  await reissue.click()
  await dialog.getByRole('button', { name: 'Reissue letter' }).click()
  await expect(dialog.getByText('Say why, in a few words')).toBeVisible()
  await expect(dialog.getByLabel('Why?')).toBeFocused()
  await expectAccessible(grace)
  await dialog.getByLabel('Why?').fill('Unit number corrected on the plan')
  await dialog.getByRole('button', { name: 'Reissue letter' }).click()
  await expect(toastOf(grace, /^Allocation letter reissued · AL-0001 v2/)).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(docs.getByText('Allocation letter AL-0001 v2')).toBeVisible()
  await expect(docs.getByText('Superseded')).toBeVisible()

  // The letter of offer's own Download PDF still answers beside it.
  const offer = grace.waitForEvent('download')
  await docs
    .getByRole('button', { name: /^Download PDF, LO-\d{4} v\d+$/ })
    .first()
    .click()
  expect((await offer).suggestedFilename()).toMatch(/\.pdf$/)
})

test('the Ready to allocate chip: on and off, and its empty state once Adaeze is allocated', async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  await grace.goto('/sales/subscriptions')
  const chip = grace.getByRole('button', { name: 'Ready to allocate' })
  await chip.click()
  await expect(grace).toHaveURL(/status=ready_to_allocate/)
  await expect(grace.getByRole('link', { name: /Adaeze Okonkwo/ }).first()).toBeVisible()
  await expectNoSidewaysScroll(grace)
  await grace.getByRole('button', { name: 'All', exact: true }).click()
  await expect(grace).not.toHaveURL(/status=/)

  // Allocate her, then the chip is empty and says what makes a sale ready.
  await openSale(grace, 'Adaeze Okonkwo')
  await issueOf(grace).click()
  await confirmOf(grace, 'Allocate A-14 to Adaeze Okonkwo?')
    .getByRole('button', { name: 'Allocate A-14' })
    .click()
  await expect(toastOf(grace, /AL-\d{4}/)).toBeVisible()
  await grace.goto('/sales/subscriptions?status=ready_to_allocate')
  await expect(
    grace.getByText(
      'No sales are ready for allocation. They appear here once a buyer has paid 50% and their KYC is verified.',
    ),
  ).toBeVisible()
  await expectAccessible(grace)
  await grace.getByRole('button', { name: 'Show all subscriptions' }).click()
  await expect(grace).not.toHaveURL(/status=/)
  await expect(grace.getByText('Active · Allocated').first()).toBeVisible()
})

test("the keyboard path, the Documents card's Issue allocation letter and Home's out-of-date link", async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  // Kelechi isn't ready: Home's link to his confirm drops ?allocate=1 and shows the sale.
  await openSale(grace, 'Kelechi Nwosu')
  await grace.goto(`${grace.url()}?allocate=1`)
  await expect(grace).not.toHaveURL(/allocate=1/)
  await expect(grace.getByRole('alertdialog')).toHaveCount(0)
  // The reason shows once, on the card, and the off button reads it out.
  await expect(grace.getByText('30% cleared · allocation from 50%')).toHaveCount(2)
  await expect(documentsOf(grace).getByText('30% cleared · allocation from 50%')).toBeVisible()
  await expectAccessible(grace)

  // Tab to Issue, Enter opens, Esc closes and focus goes back to the button.
  await openSale(grace, 'Adaeze Okonkwo')
  const issue = issueOf(grace)
  const confirm = confirmOf(grace, 'Allocate A-14 to Adaeze Okonkwo?')
  await tabTo(grace, issue)
  await grace.keyboard.press('Enter')
  await expect(confirm).toBeVisible()
  await expect(grace).toHaveURL(/allocate=1/)
  await expectAccessible(grace)
  await grace.keyboard.press('Escape')
  await expect(confirm).toBeHidden()
  await expect(issue).toBeFocused()

  // The Documents card's own button opens the same confirm; Allocate with the email on.
  const docs = documentsOf(grace)
  await docs.getByRole('button', { name: 'Issue allocation letter' }).click()
  await expect(confirm).toBeVisible()
  await expect(
    confirm.getByRole('switch', { name: 'Email the letter to a•••@example.com' }),
  ).toBeChecked()
  await confirm.getByRole('button', { name: 'Allocate A-14' }).click()
  await expect(
    toastOf(grace, /^Allocation letter AL-\d{4} emailed to Adaeze Okonkwo$/),
  ).toBeVisible()
  await expect(confirm).toBeHidden()
  await expect(docs.getByRole('button', { name: 'Issue allocation letter' })).toHaveCount(0)
  await expect(docs.getByText(/^Allocation letter AL-\d{4} v1$/)).toBeVisible()
  await expectAccessible(grace)
})

test("a letter at its 20th version can't be reissued; an allocation from the sales register has no letter", async ({
  signIn,
}) => {
  const grace = await signIn('sales')
  // The API folds the cap into can.reissueAllocation and says why in reissueReasonText.
  const capped =
    "This allocation letter has 20 versions, the most it can have, so it can't be reissued again."
  await patchDetail(grace, (d) => {
    for (const l of d.allocationLetters) l.version = 20
    d.can.reissueAllocation = false
    d.allocation.reissueReasonText = capped
  })
  await openSale(grace, 'Chidi Eze')
  const docs = documentsOf(grace)
  await expect(docs.getByText('Allocation letter AL-0001 v20')).toBeVisible()
  await expect(docs.getByText(capped)).toBeVisible()
  await expect(docs.getByRole('button', { name: 'Reissue letter' })).toHaveCount(0)
  await expectNoSidewaysScroll(grace)
  await expectAccessible(grace)

  await grace.unrouteAll({ behavior: 'wait' })
  await patchDetail(grace, (d) => {
    Object.assign(d.allocation, { source: 'import', letterId: null, allocatedOn: '2025-04-02' })
    d.allocationLetters = []
    d.can.reissueAllocation = false
  })
  await grace.reload()
  await expect(docs.getByText('Allocation', { exact: true })).toBeVisible()
  await expect(
    docs.getByText('Allocated on 2 Apr 2025 · recorded from your sales register · no letter'),
  ).toBeVisible()
  await expect(docs.getByRole('button', { name: /AL-/ })).toHaveCount(0)
  await expectAccessible(grace)
})

test("Settings → Sales' allocation threshold: the owner saves it, its checks, read-only for others", async ({
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.goto('/settings/sales')
  const threshold = owner.getByLabel('Allocation threshold')
  const save = owner.getByRole('button', { name: 'Save', exact: true })
  await expect(threshold).toHaveValue('50')
  await expect(
    owner.getByText(/^Allocation letters can be issued once a buyer has paid/),
  ).toBeVisible()
  await expect(save).toBeDisabled()
  await expectNoSidewaysScroll(owner)

  for (const typed of ['', '0', '12.5', '101']) {
    await threshold.fill(typed)
    await save.click()
    await expect(threshold).toHaveAttribute('aria-invalid', 'true')
    await expect(threshold).toBeFocused()
  }
  await expect(owner.getByText('Enter a whole number from 1 to 100')).toBeVisible()
  await expectAccessible(owner)

  await threshold.fill('55')
  await save.click()
  await expect(toastOf(owner, 'Allocation threshold set to 55%')).toBeVisible()
  await expect(threshold).not.toHaveAttribute('aria-invalid', 'true')
  await expect(save).toBeDisabled()
  await owner.reload()
  await expect(owner.getByLabel('Allocation threshold')).toHaveValue('55')
  await expectAccessible(owner)

  // Kemi (Auditor) reads Settings: the threshold shows and can't be changed.
  const kemi = await signIn('auditor')
  await kemi.goto('/settings/sales')
  await expect(kemi.getByLabel('Allocation threshold')).toHaveValue('55')
  await expect(kemi.getByLabel('Allocation threshold')).not.toBeEditable()
  await expect(
    kemi.getByText('Only owners and admins with every company can change this.'),
  ).toBeVisible()
  await expect(kemi.getByRole('button', { name: 'Save', exact: true })).toHaveCount(0)
  await expectAccessible(kemi)
})
