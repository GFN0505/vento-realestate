import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { confirmOf, documentsOf, expect, openSale, test, toastOf } from '../support/allocations'
import { settle } from '../support/projects'

// Click-through of allocation's screens (Sales slice 6 PR 5, owner's rule: every button): the
// header's Issue allocation letter, its confirm (Not now, Esc, Back, the email switch, a server
// failure and Try again, offline), the Documents card's allocation letter (Download PDF, Share,
// Email again, ⋯ Reissue letter and its dialog), the toast's Share, the Ready to allocate chip
// and its empty state. 1280 and 375 px, light and dark.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

const phone = (testInfo: { project: { name: string } }) => testInfo.project.name === 'mobile'

async function expectAccessible(page: Page) {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([])
}

async function expectNoSidewaysScroll(page: Page) {
  const over = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  )
  expect(over, 'the page scrolls sideways').toBeLessThanOrEqual(0)
}

/** Answers allocate with a server error until `release()`. */
async function failAllocate(page: Page) {
  let failing = true
  await page.route('**/rpc/sales/subscriptions/allocate', (route) =>
    failing
      ? route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: '{"json":{"code":"INTERNAL_SERVER_ERROR","status":500,"message":"Server error"}}',
        })
      : route.continue(),
  )
  return () => {
    failing = false
  }
}

test("the confirm: Not now, Esc and Back close it; a failure and offline keep it open; email off, then the toast's Share", async ({
  signIn,
}, testInfo) => {
  const grace = await signIn('sales')
  await openSale(grace, 'Adaeze Okonkwo')
  const issue = grace.getByRole('button', { name: 'Issue allocation letter' })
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

  const email = confirm.getByRole('switch', { name: 'Email the letter to Adaeze Okonkwo' })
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

test("the allocation letter's buttons: Download PDF, Email again, Share on phones, ⋯ Reissue letter with Cancel and Esc, in dark mode", async ({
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

  // ⋯ → Reissue letter: Cancel, then Esc, each leaves v1 as it is.
  const more = docs.getByRole('button', { name: 'More for the allocation letter' })
  const dialog = confirmOf(grace, 'Reissue AL-0001?')
  await more.click()
  await grace.getByRole('menuitem', { name: 'Reissue letter' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByLabel('Why?')).toBeFocused()
  await expectAccessible(grace)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()
  await more.click()
  await grace.getByRole('menuitem', { name: 'Reissue letter' }).click()
  await expect(dialog).toBeVisible()
  await grace.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(docs.getByText('Allocation letter AL-0001 v1')).toBeVisible()
  await expect(docs.getByText('Superseded')).toHaveCount(0)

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
  await grace.getByRole('button', { name: 'Issue allocation letter' }).click()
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
