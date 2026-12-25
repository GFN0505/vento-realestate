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
  replyWith,
  test,
  turnsOf,
} from '../support/ask'
import { useDark } from '../support/sales-click'

// Click-through of Ask's panel (plan §8, owner's rule: every control): each door (⌘K's Tab and
// last row, the top bar's Ask, More on phones), every example, Send, Enter and Shift+Enter, the
// 500-character counter, New conversation, Close and Esc with focus back where it was, the
// limit, full and try-again replies, offline, dark mode, and a long thread that scrolls under a
// pinned composer. 1280 and 375 px.

test.setTimeout(240_000)
test.use({ actionTimeout: 15_000 })

test('the doors: ⌘K’s Tab and last row, the top bar, More; Close and Esc give focus back', async ({
  signIn,
}, testInfo) => {
  const olumide = await signIn('owner')
  const panel = panelOf(olumide)

  // ⌘K: "ask" puts Open Ask first; it opens the panel without asking anything.
  await olumide.getByRole('button', { name: /Search or run a command/ }).click()
  const palette = olumide.getByRole('dialog', { name: 'Search or run a command' })
  await palette.getByRole('combobox').fill('ask')
  await expect(palette.getByRole('option').first()).toHaveAccessibleName(/^Open Ask/)
  if (!isPhone(testInfo)) await expect(palette.getByText('↵ to ask')).toBeVisible()
  await olumide.keyboard.press('Enter')
  await expect(panel.getByText(COPY.empty)).toBeVisible()
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(panel).toBeHidden()

  // The last row asks too, with the AI marker and the hint.
  await olumide.getByRole('button', { name: /Search or run a command/ }).click()
  await palette.getByRole('combobox').fill('units still available')
  const row = palette.getByRole('option', { name: /^Ask “units still available”/ })
  await expect(row).toContainText('AI')
  if (!isPhone(testInfo)) await expect(palette.getByText('Tab to ask')).toBeVisible()
  await row.click()
  await answered(olumide)
  await panel.getByRole('button', { name: 'Close' }).click()
  await expect(panel).toBeHidden()

  if (isPhone(testInfo)) {
    await openFromMore(olumide)
    await olumide.keyboard.press('Escape')
    await expect(panel).toBeHidden()
    return
  }
  // The top bar's Ask: Esc closes and focus returns to it.
  const door = olumide.getByRole('button', { name: 'Ask AI' })
  await door.click()
  await expect(composerOf(olumide)).toBeFocused()
  await olumide.keyboard.press('Escape')
  await expect(panel).toBeHidden()
  await expect(door).toBeFocused()

  // From ⌘K opened with the search bar, focus goes back to the search bar.
  const search = olumide.getByRole('button', { name: /Search or run a command/ })
  await search.click()
  await palette.getByRole('combobox').fill('How much is overdue?')
  await olumide.keyboard.press('Tab')
  await answered(olumide)
  await olumide.keyboard.press('Escape')
  await expect(search).toBeFocused()
})

test('every example asks; Enter, Shift+Enter, Send, the counter and New conversation', async ({
  signIn,
}, testInfo) => {
  const olumide = await signIn('owner')
  if (isPhone(testInfo)) await openFromMore(olumide)
  else await olumide.getByRole('button', { name: 'Ask AI' }).click()
  const panel = panelOf(olumide)
  await expect(panel.getByText(COPY.empty)).toBeVisible()
  const examples = await panel
    .getByRole('region', { name: 'Try asking' })
    .getByRole('button')
    .allTextContents()
  expect(examples.length).toBeGreaterThan(0)
  for (const [i, example] of examples.entries()) {
    if (i > 0) await panel.getByRole('button', { name: 'New conversation' }).click()
    await panel.getByRole('button', { name: example }).click()
    await expect(lastTurnOf(olumide)).toContainText(example)
    await answered(olumide)
  }

  // Shift+Enter is a new line; Enter sends; Send sends.
  const composer = composerOf(olumide)
  await composer.fill('First line')
  await composer.press('Shift+Enter')
  await composer.pressSequentially('second line')
  await expect(composer).toHaveValue('First line\nsecond line')
  await composer.press('Enter')
  await answered(olumide)
  await expect(composer).toHaveValue('')
  await composer.fill('How much did we collect this month?')
  await panel.getByRole('button', { name: 'Send' }).click()
  await answered(olumide)

  // The counter from 400 characters; 500 is the most.
  await composer.fill('x'.repeat(420))
  await expect(panel.getByText('420 / 500')).toBeVisible()
  await composer.fill('x'.repeat(520))
  await expect(panel.getByText('500 / 500')).toBeVisible()
  await composer.fill('')
  await expectNoSidewaysScroll(olumide)
})

test('limit, full and try-again replies; offline keeps what was typed', async ({
  signIn,
}, testInfo) => {
  const olumide = await signIn('owner')
  if (isPhone(testInfo)) await openFromMore(olumide)
  else await olumide.getByRole('button', { name: 'Ask AI' }).click()
  const panel = panelOf(olumide)

  const limit = await replyWith(olumide, {
    kind: 'limit_reached',
    answer: "Your organization has used today's 40 questions. Ask again tomorrow.",
  })
  await askInPanel(olumide, 'How much is overdue?')
  await expect(lastTurnOf(olumide)).toContainText("used today's 40 questions")
  await expect(lastTurnOf(olumide).getByText('AI', { exact: true })).toHaveCount(0)
  limit.release()
  await olumide.unrouteAll()

  await replyWith(
    olumide,
    { kind: 'conversation_full', answer: 'Start a new conversation to keep asking.' },
    true,
  )
  await askInPanel(olumide, 'And Lekki?')
  // One New conversation, the composer's: the header's hides and the notice is text.
  const fresh = panel.getByRole('button', { name: 'New conversation' })
  await expect(fresh).toHaveCount(1)
  await expect(composerOf(olumide)).toHaveCount(0)
  await olumide.unrouteAll()
  await fresh.click()
  // The question it turned away waits in the box, with the cursor there on a pointer.
  await expect(composerOf(olumide)).toHaveValue('And Lekki?')
  if (!isPhone(testInfo)) await expect(composerOf(olumide)).toBeFocused()
  await composerOf(olumide).press('Enter')
  await answered(olumide)
  await expect(turnsOf(olumide)).toHaveCount(1)

  await askInPanel(olumide, '[mock: fail] Are we over budget anywhere?')
  await answered(olumide)
  await expect(lastTurnOf(olumide).getByText(COPY.unavailable)).toBeVisible()
  await lastTurnOf(olumide).getByRole('button', { name: 'Try again' }).click()
  await answered(olumide)

  // Offline: the line, Send rests, and the question waits in the box.
  await olumide.context().setOffline(true)
  await composerOf(olumide).fill('Which titles are stalled?')
  await expect(panel.getByText("You're offline. Ask needs a connection.")).toBeVisible()
  await composerOf(olumide).press('Enter')
  await expect(composerOf(olumide)).toHaveValue('Which titles are stalled?')
  await olumide.context().setOffline(false)
  await expect(panel.getByText("You're offline. Ask needs a connection.")).toBeHidden({
    timeout: 15_000,
  })
  await composerOf(olumide).press('Enter')
  await answered(olumide)
})

test('dark mode, a long thread under a pinned composer, axe in both themes', async ({
  signIn,
}, testInfo) => {
  const olumide = await signIn('owner')
  await useDark(olumide)
  await olumide.reload()
  await askFromPalette(olumide, 'How much is overdue in Lekki Pearl?')
  await answered(olumide)
  for (const q of [
    'How many units are still available?',
    'What’s waiting for my approval?',
    'Which projects are behind schedule?',
  ]) {
    await askInPanel(olumide, q)
    await answered(olumide)
  }
  // The composer stays in view at the bottom while the thread scrolls.
  const box = await composerOf(olumide).boundingBox()
  const viewport = olumide.viewportSize()
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(viewport?.height ?? 0)
  await expect(lastTurnOf(olumide)).toBeInViewport()
  await expectNoSidewaysScroll(olumide)
  await expectAccessible(olumide)
  await testInfo.attach(`thread-dark-${isPhone(testInfo) ? 'phone' : 'desktop'}`, {
    body: await olumide.screenshot(),
    contentType: 'image/png',
  })
})
