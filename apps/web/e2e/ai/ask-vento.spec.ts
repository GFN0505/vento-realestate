import { expectAccessible, expectNoSidewaysScroll } from '../support/allocation-click'
import {
  answered,
  askFromPalette,
  askInPanel,
  COPY,
  composerOf,
  expect,
  isPhone,
  lastTurnOf,
  openFromMore,
  panelOf,
  test,
  turnsOf,
} from '../support/ask'

// J-AI-03 (Ask brick 1 plan §8, against the API's scripted mock): Olumide asks "How much is
// overdue…" from ⌘K with Tab, reads the answer, its basis and the AI marker, and the link opens
// Overdue buyers; a follow-up stays in the conversation; New conversation starts again; on phones
// Ask is in More. A member limited to Parkview gets Parkview's figures; "Approve…" can't change
// anything and links Approvals; a failing model says try again while the app works. Sales sees
// no Ask. 1280 and 375 px; axe light and dark.

test.setTimeout(180_000)

test('Olumide asks from ⌘K, reads the answer and opens the page behind it', async ({
  signIn,
}, testInfo) => {
  const olumide = await signIn('owner')
  await askFromPalette(olumide, 'How much is overdue in Lekki Pearl?')
  const panel = panelOf(olumide)
  await expect(lastTurnOf(olumide)).toContainText('How much is overdue in Lekki Pearl?')
  const turn = await answered(olumide)
  await expect(turn.getByText('AI', { exact: true })).toBeVisible()
  await expect(turn).toContainText(/₦[\d,]+/)
  await expect(turn).toContainText(/Based on \d+ /)
  await expect(panel.getByText(COPY.footer)).toBeVisible()
  await expectNoSidewaysScroll(olumide)
  await expectAccessible(olumide)
  await testInfo.attach('answer', { body: await olumide.screenshot(), contentType: 'image/png' })

  // A follow-up stays in the conversation: both questions are in the thread.
  await askInPanel(olumide, 'How much is overdue, and where?')
  await answered(olumide)
  await expect(turnsOf(olumide)).toHaveCount(2)

  // The link opens the filtered page and closes the panel; the thread waits for the next open.
  await lastTurnOf(olumide)
    .getByRole('link', { name: /^Overdue buyers/ })
    .click()
  await expect(olumide).toHaveURL(/\/sales\/overdue/)
  await expect(panel).toBeHidden()
  await expect(olumide.getByRole('heading', { level: 1, name: 'Overdue buyers' })).toBeVisible()
  // The new page takes focus as any route change does, not the door Ask was opened from.
  if (!isPhone(testInfo)) {
    await expect(olumide.getByRole('button', { name: 'Ask AI' })).not.toBeFocused()
  }
  if (isPhone(testInfo)) await openFromMore(olumide)
  else await olumide.getByRole('button', { name: 'Ask AI' }).click()
  await expect(turnsOf(olumide)).toHaveCount(2)

  // New conversation: the empty panel with its examples.
  await panel.getByRole('button', { name: 'New conversation' }).click()
  await expect(panel.getByText(COPY.empty)).toBeVisible()
  await expect(panel.getByRole('button', { name: /\?$/ }).first()).toBeVisible()
  await olumide.keyboard.press('Escape')
  await expect(panel).toBeHidden()
})

test('on phones Ask is in More; elsewhere in the top bar', async ({ signIn }, testInfo) => {
  const olumide = await signIn('owner')
  if (isPhone(testInfo)) await openFromMore(olumide)
  else await olumide.getByRole('button', { name: 'Ask AI' }).click()
  const panel = panelOf(olumide)
  await expect(panel.getByText(COPY.empty)).toBeVisible()
  // Phones get the panel without the keyboard; a pointer gets the cursor in the composer.
  if (isPhone(testInfo)) await expect(composerOf(olumide)).not.toBeFocused()
  else await expect(composerOf(olumide)).toBeFocused()
  await expectNoSidewaysScroll(olumide)
})

test('a member limited to Parkview gets Parkview’s figures only', async ({ signIn, fixture }) => {
  const bisi = await signIn('limited')
  await askFromPalette(bisi, 'How much is overdue?')
  const turn = await answered(bisi)
  // The fixture's overdue sale (Tunde Bakare) is outside Parkview, so Bisi's scoped answer is ₦0,
  // with no basis line (a count of 0 has none), while the owner sees the amount (first test).
  await expect(turn).toContainText(/₦0(\.00)? is overdue/)
  await expect(turn).not.toContainText(/Based on/)
  // Nothing from the companies Bisi can't open.
  await expect(turn).not.toContainText('Lekki Pearl')
  await expect(turn).not.toContainText('Victoria Gardens')
  expect(fixture.limitedTo.company).toContain('Parkview')
})

test('Ask can’t approve: it says so and links Approvals', async ({ signIn }) => {
  const olumide = await signIn('owner')
  await askFromPalette(olumide, 'Approve the reschedule for SUB-0098')
  const turn = await answered(olumide)
  await expect(turn.getByRole('link', { name: /^Approvals/ })).toBeVisible()
  await turn.getByRole('link', { name: /^Approvals/ }).click()
  await expect(olumide).toHaveURL(/\/approvals/)
})

test('no help article: the fixed reply, with no links', async ({ signIn }) => {
  const olumide = await signIn('owner')
  await askFromPalette(olumide, 'How do I run payroll?')
  const turn = await answered(olumide)
  await expect(turn.getByText(COPY.noHelp)).toBeVisible()
  await expect(turn.getByRole('link')).toHaveCount(0)
})

test('when the model fails, Ask says try again and the app keeps working', async ({ signIn }) => {
  const olumide = await signIn('owner')
  await askFromPalette(olumide, '[mock: fail] How much is overdue?')
  const turn = await answered(olumide)
  await expect(turn.getByText(COPY.unavailable)).toBeVisible()
  await expect(turn.getByRole('button', { name: 'Try again' })).toBeVisible()
  await olumide.keyboard.press('Escape')
  await olumide.goto('/sales/overdue')
  await expect(olumide.getByRole('heading', { level: 1, name: 'Overdue buyers' })).toBeVisible()
})

test('Sales has no Ask anywhere', async ({ signIn }, testInfo) => {
  const grace = await signIn('sales')
  await expect(grace.getByRole('button', { name: 'Ask AI' })).toHaveCount(0)
  await grace.getByRole('button', { name: /Search or run a command/ }).click()
  const palette = grace.getByRole('dialog', { name: 'Search or run a command' })
  await palette.getByRole('combobox').fill('How much is overdue?')
  await expect(palette.getByRole('option', { name: /^Ask “/ })).toHaveCount(0)
  await grace.keyboard.press('Escape')
  if (isPhone(testInfo)) {
    await grace.getByRole('button', { name: 'More' }).click()
    await expect(grace.getByRole('button', { name: /^Ask/ })).toHaveCount(0)
  }
})
