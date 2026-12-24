import { expectAccessible, expectNoSidewaysScroll, phone } from '../support/allocation-click'
import {
  exactOf,
  expect,
  lagosToday,
  owedAnswer,
  owedRowOf,
  test,
  tileOf,
  toastOf,
  wholeNairaOf,
} from '../support/finance-overview'
import { atLagos, dayMonth, sheetOf } from '../support/overdue'

// J-FIN-12, slice 1 (Finance slice 1 plan §8): Aisha opens Finance and lands on the overview,
// reads Collected (with the GBP line and last month) and Owed to you, opens Receipts on this
// month's days with the same total, then Buyers who owe on All with the tile's figure, the Due
// this week chip, and sends Tunde a reminder at 10:00 Lagos. One company narrows every figure;
// a member limited to one company has no All companies; an empty company says so with Record
// receipt; a Viewer reads both pages and sends nothing. 1280 and 375 px; axe light and dark.

test.setTimeout(180_000)

test('Aisha sees where the money stands, opens what is behind each figure, and chases Tunde', async ({
  signIn,
  fixture,
}, testInfo) => {
  const aisha = await signIn('finance')
  await atLagos(aisha, '10:00')
  await aisha.goto('/finance')
  await expect(aisha).toHaveURL(/\/finance$/)
  await expect(aisha.getByRole('heading', { level: 1, name: 'Finance' })).toBeVisible()
  await expect(aisha.getByRole('link', { name: 'Overview' })).toHaveAttribute(
    'aria-current',
    'page',
  )
  // All companies is the switcher's to say; the header names a company only when one is picked.
  await expect(aisha.getByRole('main').getByText('All companies')).toHaveCount(0)

  const collected = tileOf(aisha, 'Collected this month')
  await expect(collected).toContainText(/\d+ receipts · last month ₦[\d.]+m/)
  await expect(collected).toContainText(/£[\d,]+\.\d{2} · 2 receipts/)
  await expect(collected).toContainText('₦6m held for review')
  const owed = tileOf(aisha, 'Owed to you')
  // The figure splits as Buyers who owe's header does.
  await expect(owed).toContainText(/₦12\.6m overdue · ₦[\d,.]+m? due this week/)
  await expect(owed).toContainText('1 buyer late · oldest 61–90 days')
  if (phone(testInfo)) {
    // Tiles stack on a phone, and By company waits behind its disclosure.
    const [a, b] = [await collected.boundingBox(), await owed.boundingBox()]
    expect(b?.y ?? 0).toBeGreaterThan((a?.y ?? 0) + (a?.height ?? 0) - 1)
    await collected.getByRole('button', { name: 'By company' }).click()
  }
  await expect(collected.getByRole('list')).toContainText('Victoria Gardens Dev. Ltd')
  await expectNoSidewaysScroll(aisha)
  await expectAccessible(aisha)
  await testInfo.attach('overview', { body: await aisha.screenshot(), contentType: 'image/png' })

  // Collected → Receipts, this month's days, the same total.
  const collectedExact = await exactOf(collected)
  await collected.getByRole('link', { name: 'Collected this month' }).click()
  const today = lagosToday()
  await expect(aisha).toHaveURL(new RegExp(`from=${today.slice(0, 8)}01&to=${today}`))
  await expect(aisha.getByRole('button', { name: /^Remove dates: received/ })).toBeVisible()
  await expect(aisha.getByText(`${collectedExact} received this month`)).toBeVisible()
  await aisha.goBack()

  // Owed to you → Buyers who owe, on All, with the tile's figure.
  const owedExact = await exactOf(owed)
  await owed.getByRole('link', { name: 'Owed to you' }).click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Buyers who owe' })).toBeVisible()
  await expect(aisha.getByRole('navigation', { name: 'Finance' })).toBeHidden()
  await expect(
    aisha.getByText(
      new RegExp(
        `^₦12,600,000 overdue · ₦[\\d,]+ due this week · ${wholeNairaOf(owedExact)} owed in all`,
      ),
    ),
  ).toBeVisible()
  await expect(aisha.getByRole('button', { name: 'All · 2' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  const tunde = owedRowOf(aisha, 'Tunde Bakare', phone(testInfo))
  await expect(tunde).toContainText('₦12,600,000.00')
  await expect(tunde).toContainText('61–90 days')

  const answer = owedAnswer(aisha)
  await aisha.getByRole('button', { name: 'Due this week · 1' }).click()
  await answer
  await expect(aisha).toHaveURL(/show=due_soon/)
  const adaeze = owedRowOf(aisha, 'Adaeze Okonkwo', phone(testInfo))
  await expect(adaeze).toContainText(`due ${dayMonth(fixture.finance.dueSoon.dueOn)}`)
  await expect(adaeze).toContainText('Due this week')
  await expect(owedRowOf(aisha, 'Tunde Bakare', phone(testInfo))).toHaveCount(0)
  await aisha.getByRole('button', { name: 'All · 2' }).click()

  // Send reminder → the email as it goes → sent.
  await tunde.getByRole('button', { name: 'Send reminder to Tunde Bakare' }).click()
  await expect(aisha).toHaveURL(/sheet=remind&sale=/)
  const sheet = sheetOf(aisha, 'Send reminder')
  await expect(sheet.getByRole('article', { name: 'Reminder to Tunde Bakare' })).toContainText(
    '₦12,600,000.00',
  )
  await expectAccessible(aisha)
  await sheet.getByRole('button', { name: 'Send 1 reminder' }).click()
  await expect(toastOf(aisha, 'Reminder sent to Tunde Bakare')).toBeVisible()
  await expect(sheet).toBeHidden()
  await expectNoSidewaysScroll(aisha)
  await expectAccessible(aisha)

  // One company: its figures only, and the Company column goes.
  await aisha.goto(`/finance/buyers-who-owe?entity=${fixture.entities.victoria.id}`)
  await expect(owedRowOf(aisha, 'Adaeze Okonkwo', phone(testInfo))).toBeVisible()
  await expect(owedRowOf(aisha, 'Tunde Bakare', phone(testInfo))).toHaveCount(0)
  if (!phone(testInfo))
    await expect(aisha.getByRole('columnheader', { name: 'Company' })).toHaveCount(0)
  await aisha.goto(`/finance?entity=${fixture.entities.victoria.id}`)
  await expect(tileOf(aisha, 'Owed to you')).toContainText(/₦[\d,.]+(m|bn)? due this week/)
  await expect(tileOf(aisha, 'Owed to you')).toContainText('Nobody late')
  await expect(
    tileOf(aisha, 'Collected this month').getByRole('button', { name: 'By company' }),
  ).toHaveCount(0)
})

test('a company with nothing in says so, with Record receipt', async ({ signIn, fixture }) => {
  const aisha = await signIn('finance')
  await aisha.goto(`/finance?entity=${fixture.entities.ikoyi.id}`)
  const collected = tileOf(aisha, 'Collected this month')
  await expect(collected).toContainText('No money in yet this month.')
  await expect(collected).toContainText('Last month ₦0')
  await expect(tileOf(aisha, 'Owed to you')).toContainText('Nothing overdue or due this week.')
  await expectAccessible(aisha)
  await collected.getByRole('link', { name: 'Record receipt' }).click()
  await expect(aisha.getByRole('dialog', { name: 'Record receipt' })).toBeVisible()
  await aisha.goto(`/finance/buyers-who-owe?entity=${fixture.entities.ikoyi.id}`)
  await expect(
    aisha.getByText('No buyer is late. Everyone who owes is paying on time.'),
  ).toBeVisible()
})

test('a member limited to one company sees only it, with no All companies', async ({ signIn }) => {
  const bisi = await signIn('limitedFinance')
  await bisi.goto('/finance')
  await expect(bisi.getByRole('main').getByText('Victoria Gardens Dev. Ltd')).toBeVisible()
  await expect(bisi.getByText('All companies')).toHaveCount(0)
  await expect(tileOf(bisi, 'Owed to you')).toContainText('Nobody late')
  await tileOf(bisi, 'Owed to you').getByRole('link', { name: 'Owed to you' }).click()
  await expect(bisi.getByRole('button', { name: 'All · 1' })).toBeVisible()
  await expect(bisi.getByText('Tunde Bakare')).toHaveCount(0)
})

test('a Viewer reads both pages and sends nothing', async ({ signIn }) => {
  const viewer = await signIn('viewer')
  await viewer.goto('/finance')
  await expect(tileOf(viewer, 'Owed to you')).toContainText('1 buyer late')
  await expect(viewer.getByRole('link', { name: 'Record receipt' })).toHaveCount(0)
  await viewer.goto('/finance/buyers-who-owe')
  await expect(viewer.getByRole('heading', { level: 1, name: 'Buyers who owe' })).toBeVisible()
  await expect(viewer.getByText('Tunde Bakare')).toBeVisible()
  await expect(viewer.getByRole('button', { name: /Send reminder/ })).toHaveCount(0)
})

test('dark mode at this width', async ({ signIn }, testInfo) => {
  const aisha = await signIn('finance')
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  await aisha.goto('/finance')
  await expect(tileOf(aisha, 'Owed to you')).toContainText('1 buyer late')
  await expect(aisha.locator('html')).toHaveClass(/dark/)
  await testInfo.attach('overview-dark', {
    body: await aisha.screenshot(),
    contentType: 'image/png',
  })
  await aisha.goto('/finance/buyers-who-owe')
  await expect(aisha.getByText('Tunde Bakare').first()).toBeVisible()
  await testInfo.attach('buyers-who-owe-dark', {
    body: await aisha.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })
  await expectAccessible(aisha)
})

test('Receipts says this month’s total only over this month’s days', async ({
  signIn,
  fixture,
}) => {
  const aisha = await signIn('finance')
  const prev = fixture.finance.lastMonth.receivedOn
  await aisha.goto(`/finance/receipts?from=${prev.slice(0, 8)}01&to=${prev}`)
  await expect(aisha.getByRole('button', { name: /^Remove dates: received/ })).toBeVisible()
  // Last month's receipt is listed (a row on a computer, a card on a phone).
  await expect(aisha.getByText('Tunde Bakare').first()).toBeVisible()
  await expect(aisha.getByText(/received this month/)).toHaveCount(0)
  await aisha.getByRole('button', { name: /^Remove dates: received/ }).click()
  await expect(aisha.getByText(/received this month/)).toBeVisible()
})
