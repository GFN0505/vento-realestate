import { phone } from '../support/allocation-click'
import { entryRows, expect, test, toastOf } from '../support/ledger-views'
import {
  approve,
  checked,
  journalSheet,
  lineOf,
  newJournalButton,
  openJournals,
  openReverse,
  pickAccount,
  postJournal,
  reverseSheet,
  typeAmount,
} from '../support/manual-journal'

// J-FIN-11, the journals part (docs/journeys/finance/J-FIN-11-manual-journal.md; Finance slice 5):
// Aisha (Finance) posts a manual journal that the owner approves, can't approve her own, sees an
// unbalanced journal held back and a due-from line asking for the other company, reverses the
// journal through the same approval, and opens Between companies. 1280 px and 375 px, axe in
// light and dark, no sideways scroll.

test.setTimeout(300_000)
test.use({ actionTimeout: 15_000 })

test('J-FIN-11: a manual journal posts on approval, is reversed, and Between companies opens', async ({
  signIn,
  fixture,
}, testInfo) => {
  const isPhone = phone(testInfo)
  const { victoria, lekki } = fixture.views.companies
  const description = 'Prepaid site insurance, J-FIN-11'
  const aisha = await signIn('finance')
  const owner = await signIn('owner')

  await openJournals(aisha, victoria.id)
  await newJournalButton(aisha).click()
  const sheet = journalSheet(aisha)
  // 4. Unbalanced: Send stays off and says by how much; a due-from line asks for the company.
  await sheet.getByLabel('Description').fill('Unbalanced on purpose')
  await pickAccount(aisha, 1, '1240')
  await typeAmount(aisha, isPhone, 1, 'debit', '100000')
  await pickAccount(aisha, 2, '1710')
  await typeAmount(aisha, isPhone, 2, 'credit', '60000')
  await expect(sheet.getByText('Debits and credits differ by ₦40,000.00.').first()).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Send for approval' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await expect(lineOf(aisha, 2).getByLabel('Company on the other side')).toBeVisible()
  await checked(aisha)
  await sheet.getByRole('button', { name: 'Close' }).click()
  await aisha.getByRole('button', { name: 'Discard changes' }).click()

  // 1–2. Dr 1240 ₦1,250,000.00, the credit fills on Wema; the owner approves; it posts.
  const number = await postJournal(aisha, owner, isPhone, victoria.id, description, [
    { code: '1240', debit: '1250000' },
    { code: '1100-01' },
  ])
  // 5. Entry → Reverse journal → the owner approves → both sentences.
  await openJournals(aisha, victoria.id)
  await aisha
    .getByRole('group', { name: 'Source' })
    .getByRole('button', { name: /^Manual/ })
    .click()
  await entryRows(aisha, isPhone)
    .filter({ hasText: description })
    .getByRole('link', { name: number })
    .first()
    .click()
  await expect(aisha.getByText(/^Drafted by Aisha .+ · approved by .+/)).toBeVisible()
  await openReverse(aisha)
  await reverseSheet(aisha).getByLabel('Reason').fill('Insurer refunded the premium')
  await reverseSheet(aisha).getByRole('button', { name: 'Send for approval' }).click()
  await aisha
    .getByRole('dialog', { name: 'Send for approval' })
    .getByRole('button', { name: 'Send for approval' })
    .click()
  await expect(toastOf(aisha, /for approval/).first()).toBeVisible()
  await expect(aisha.getByText(/^Reversal waiting for approval by /)).toBeVisible()
  await checked(aisha)
  // 3. Aisha can't approve her own request: it has no approve button for her.
  const entryUrl = aisha.url()
  await aisha.goto('/approvals?tab=mine')
  await aisha
    .getByRole('link', { name: new RegExp(`Reverse ${number}`) })
    .first()
    .click()
  await expect(aisha.getByRole('button', { name: /^Approve/ })).toHaveCount(0)
  await aisha.goto(entryUrl)
  await approve(owner, new RegExp(`Reverse ${number}`), /^Approve reversal$/)
  await aisha.reload()
  await expect(aisha.getByText(/^Reversed by JE-\d{4} on /)).toBeVisible()
  await aisha
    .getByText(/^Reversed by JE-\d{4} on /)
    .getByRole('link')
    .click()
  await expect(aisha.getByText(new RegExp(`^Reverses ${number} of `))).toBeVisible()
  await checked(aisha)

  // 6. Between companies from Accounting's nav: each company's own books, the unstarted named.
  // Phones reach the sections from Accounting's list; computers from the section card.
  await aisha.goto(isPhone ? '/finance/accounting' : '/finance/accounting/trial-balance')
  await aisha
    .getByRole('link', { name: /^Between companies/ })
    .first()
    .click()
  await expect(aisha.getByRole('heading', { level: 1, name: 'Between companies' })).toBeVisible()
  await expect(aisha.getByText("Each company's own books, not consolidated.")).toBeVisible()
  await expect(aisha.getByText(`${lekki.name}'s books haven't started.`)).toBeVisible()
  await checked(aisha)

  // 7. Dark from the start.
  await aisha.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
  await aisha.reload()
  await expect(aisha.locator('html')).toHaveClass(/dark/)
  await checked(aisha)
})
