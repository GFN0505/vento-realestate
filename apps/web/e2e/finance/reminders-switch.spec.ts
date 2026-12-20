import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import { expect, test, toastOf } from '../support/allocations'

// J-FIN-09 step 3 (payments slice 4, Sales slice 7 PR 7): Aisha (Finance, no Settings) opens
// Payment plans for its Automatic reminders switch, turns it on after the confirm (Cancel keeps it
// off) and off again at once. 1280 and 375 px; axe light and dark.

test.setTimeout(120_000)

test('Aisha turns automatic reminders on after the confirm, and off again', async ({ signIn }) => {
  const aisha = await signIn('finance')
  await aisha.goto('/settings/payment-plans')
  await expect(aisha.getByRole('heading', { name: 'Payment plans', level: 1 })).toBeVisible()
  await expect(aisha.getByText('Only owners and admins change the plans below.')).toBeVisible()
  const toggle = aisha.getByRole('switch', { name: 'Automatic reminders' })
  await expect(toggle).not.toBeChecked()
  await expectNoSidewaysScroll(aisha)
  await expectAccessible(aisha)

  await toggle.click()
  const confirm = aisha.getByRole('alertdialog', { name: 'Turn on automatic reminders?' })
  await expect(confirm).toContainText(
    'Buyers will see these balances. Check imported balances first.',
  )
  await expectAccessible(aisha)
  await confirm.getByRole('button', { name: 'Cancel' }).click()
  await expect(confirm).toBeHidden()
  await expect(toggle).not.toBeChecked()

  await toggle.click()
  await confirm.getByRole('button', { name: 'Turn on reminders' }).click()
  await expect(toastOf(aisha, 'Automatic reminders on')).toBeVisible()
  await expect(toggle).toBeChecked()
  await expect(aisha.getByText(/^Turned on by Aisha Bello on \d{1,2} \w{3} \d{4}$/)).toBeVisible()

  await toggle.click()
  await expect(toastOf(aisha, 'Automatic reminders off')).toBeVisible()
  await expect(toggle).not.toBeChecked()
  await expect(aisha.getByText(/^Turned off by Aisha Bello on /)).toBeVisible()
})

test('the owner can turn reminders on too; Grace (Sales) never sees the switch', async ({
  signIn,
}) => {
  const owner = await signIn('owner')
  await owner.goto('/settings/payment-plans')
  await expect(owner.getByRole('switch', { name: 'Automatic reminders' })).toBeEnabled()
  const grace = await signIn('sales')
  await grace.goto('/sales/subscriptions')
  await expect(grace.getByRole('switch', { name: 'Automatic reminders' })).toHaveCount(0)
  await grace.goto('/settings/payment-plans')
  await expect(grace.getByRole('heading', { name: 'Payment plans', level: 1 })).toHaveCount(0)
  // The denied page names Settings, the guard that refused, not the page's Sales check.
  await expect(
    grace.getByRole('heading', { name: "You don't have access to Settings", level: 1 }),
  ).toBeVisible()
})
