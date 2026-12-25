import type { Locator, Page } from '@playwright/test'
import { expect, PARCELS, parcelOf, SURVEY_PDF, test, toastOf } from '../support/land'
import { notAskRow } from '../support/not-ask-row'

// J-LND-03: record an encumbrance and clear it through two approvals. Idu family land starts with
// an active blocking caveat (CV/FCT/2026/0233, Okafor family), Parkview Block B with a mortgage
// that doesn't block, and Plot 22, Folu Ayo with a caveat that was already cleared, so Folu is
// where a new claim is recorded. Ngozi is Land & legal (the maker), Aisha is Finance (step 1) and
// Olumide the owner (step 2).

const IDU = 'Idu family land'
const FOLU = 'Plot 22, Folu Ayo'
const PARKVIEW = 'Parkview Block B'
const IDU_REFERENCE = 'CV/FCT/2026/0233'
const NEW_REFERENCE = 'FHC/L/CS/1182/2026'

async function openParcel(page: Page, id: string, name: string, tab?: 'encumbrances') {
  await page.goto(tab ? `/land/${id}?tab=${tab}` : `/land/${id}`)
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()
}

const banner = (page: Page) => page.getByRole('region', { name: 'Encumbrance' })
/** The cards on the Encumbrances tab (the Activity timeline also lists the reference). */
const activeCards = (page: Page) => page.getByRole('list', { name: 'Active encumbrances' })
/** While clearing waits, the banner says so (the card does instead on the Encumbrances tab). */
const waiting = (page: Page) => banner(page)

function header(page: Page, name: string) {
  return page.locator('header').filter({ has: page.getByRole('heading', { name, level: 1 }) })
}

/** The Encumbrances tab (the tab strip on every width). */
async function openEncumbrancesTab(page: Page) {
  await page.getByRole('tab', { name: /^Encumbrances/ }).click()
}

async function openAddSheet(page: Page) {
  await page.getByRole('button', { name: 'More actions' }).click()
  await page.getByRole('menuitem', { name: 'Add encumbrance' }).click()
  const sheet = page.getByRole('dialog', { name: 'Add encumbrance' })
  await expect(sheet).toBeVisible()
  return sheet
}

async function attach(sheet: Locator) {
  await sheet.getByLabel('Choose file', { exact: true }).setInputFiles(SURVEY_PDF)
  await expect(sheet.getByText('Uploaded', { exact: true })).toBeVisible()
}

async function fillClaim(sheet: Locator, type: string, claimant: string, reference?: string) {
  await sheet.getByLabel('Type').selectOption({ label: type })
  await sheet.getByLabel('Claimant or holder').fill(claimant)
  if (reference) await sheet.getByLabel('Reference').fill(reference)
}

/** Ngozi asks to clear the Idu caveat with a clearance letter and a reason. */
async function sendClearRequest(page: Page, id: string) {
  await openParcel(page, id, IDU)
  await banner(page).getByRole('button', { name: 'Clear', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: 'Clear encumbrance' })
  await expect(sheet).toBeVisible()
  await attach(sheet)
  await sheet.getByRole('button', { name: 'Send for approval' }).click()
  const send = page.getByRole('dialog', { name: 'Send for approval' })
  await send.getByLabel('Why?').fill('The Okafor family withdrew the caveat in writing')
  await send.getByRole('button', { name: 'Send for approval' }).click()
  await expect(toastOf(page, /^Sent to .* for approval$/)).toBeVisible()
  await expect(sheet).toBeHidden()
}

/** Opens the request from the parcel's waiting card and approves it. */
async function approveFromParcel(page: Page, id: string) {
  await openParcel(page, id, IDU)
  await waiting(page).getByRole('link', { name: 'See the request' }).click()
  await expect(page).toHaveURL(/\/approvals/)
  await page.getByRole('button', { name: 'Clear caveat and unblock sales' }).click()
}

test.describe('recording an encumbrance', () => {
  test('a caveat with evidence blocks sales: toast, rose banner, Encumbered badge, list column and chip, and Archive is locked', async ({
    land,
    signIn,
  }, testInfo) => {
    const page = await signIn('landLegal')
    const folu = parcelOf(land, PARCELS.folu)
    await openParcel(page, folu.id, FOLU)
    await expect(banner(page)).toHaveCount(0)

    const sheet = await openAddSheet(page)
    await fillClaim(sheet, 'Caveat', 'Ogunleye family', 'CV/LAG/2026/0042')
    await attach(sheet)
    await sheet.getByRole('button', { name: 'Record and block sales' }).click()

    await expect(toastOf(page, 'Caveat recorded. Sales on this parcel are blocked.')).toBeVisible()
    await expect(sheet).toBeHidden()
    await expect(banner(page)).toContainText('Caveat CV/LAG/2026/0042')
    await expect(banner(page)).toContainText('blocked until it')
    await expect(header(page, FOLU).getByText('Encumbered', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'More actions' }).click()
    const archive = page.getByRole('menuitem', { name: /Archive parcel/ })
    await expect(archive).toBeDisabled()
    await expect(archive).toContainText('Clear the caveat first')
    await page.keyboard.press('Escape')

    await page.goto('/land')
    const rowOf = (name: string) =>
      testInfo.project.name === 'mobile'
        ? page.getByRole('listitem').filter({ hasText: name })
        : page.getByRole('row').filter({ hasText: name })
    await expect(rowOf(FOLU)).toContainText('Caveat')
    await expect(page.getByText('2 blocked by encumbrances')).toBeVisible()
    await page.getByRole('button', { name: 'Encumbered', exact: true }).click()
    await expect(page).toHaveURL(/filter=encumbered/)
    await expect(page.getByRole('link', { name: FOLU })).toBeVisible()
    await expect(page.getByRole('link', { name: IDU })).toBeVisible()
    // Encumbered means any active claim, blocking or not, so Parkview's mortgage is listed too.
    await expect(page.getByRole('link', { name: PARKVIEW })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Admiralty Way plot' })).toHaveCount(0)
    // Blocking sales leaves the mortgage out: the two the subtitle counts.
    await page.getByRole('button', { name: 'Blocking sales', exact: true }).click()
    await expect(page).toHaveURL(/filter=blocked/)
    await expect(page.getByRole('link', { name: FOLU })).toBeVisible()
    await expect(page.getByRole('link', { name: IDU })).toBeVisible()
    await expect(page.getByRole('link', { name: PARKVIEW })).toHaveCount(0)
  })

  test('a mortgage records without blocking and the banner is amber', async ({ land, signIn }) => {
    const page = await signIn('landLegal')
    const admiralty = parcelOf(land, PARCELS.admiralty)
    await openParcel(page, admiralty.id, 'Admiralty Way plot')

    const sheet = await openAddSheet(page)
    await fillClaim(sheet, 'Mortgage', 'Sterling Bank')
    const block = sheet.getByRole('switch', { name: /^Block sales on this parcel/ })
    await expect(block).not.toBeChecked()
    await expect(block).toBeEnabled()
    await attach(sheet)
    await sheet.getByRole('button', { name: 'Record mortgage' }).click()

    await expect(toastOf(page, 'Mortgage recorded')).toBeVisible()
    await expect(banner(page)).toContainText("Mortgaged to Sterling Bank · sales aren't blocked")
    await expect(banner(page).getByRole('button', { name: 'Clear' })).toHaveCount(0)
    await expect(header(page, 'Admiralty Way plot').getByText('Mortgaged')).toBeVisible()
    await expect(header(page, 'Admiralty Way plot').getByText('Encumbered')).toHaveCount(0)
    await openEncumbrancesTab(page)
    await expect(activeCards(page)).toContainText("Sales aren't blocked")
  })

  test('a court order locks Block sales on and says why, and its date is a hearing', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.admiralty).id, 'Admiralty Way plot')

    const sheet = await openAddSheet(page)
    await sheet.getByLabel('Type').selectOption({ label: 'Court order' })

    const block = sheet.getByRole('switch', { name: /^Block sales on this parcel/ })
    await expect(block).toBeChecked()
    await expect(block).toBeDisabled()
    await expect(sheet.getByText('A court order always blocks sales.')).toBeVisible()
    await expect(sheet.getByLabel(/^Hearing/)).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Record and block sales' })).toBeVisible()
  })

  test('evidence is required and saying so keeps the sheet open with what was typed', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.admiralty).id, 'Admiralty Way plot')
    const sheet = await openAddSheet(page)
    await fillClaim(sheet, 'Lien', 'Ajayi & Sons Contractors')

    await sheet.getByRole('button', { name: 'Record and block sales' }).click()

    await expect(sheet.getByText('Attach the lien notice.')).toBeVisible()
    await expect(sheet).toBeVisible()
    await expect(sheet.getByLabel('Claimant or holder')).toHaveValue('Ajayi & Sons Contractors')
    await expect(banner(page)).toHaveCount(0)
  })

  test('⌘K adds one from anywhere: it opens the list to choose the parcel, then its sheet', async ({
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await page.goto('/')
    await page.getByRole('button', { name: /Search or run a command/ }).click()
    await page.getByRole('option', { name: 'Add encumbrance…' }).filter(notAskRow).click()

    await expect(page).toHaveURL(/\/land\?.*pick=encumbrance/)
    await expect(page.getByText('Choose the parcel to add an encumbrance to.')).toBeVisible()
    await page.getByRole('link', { name: 'Admiralty Way plot' }).click()
    await expect(page.getByRole('dialog', { name: 'Add encumbrance' })).toBeVisible()
  })

  test('a missing type and claimant are named on their fields', async ({ land, signIn }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.admiralty).id, 'Admiralty Way plot')
    const sheet = await openAddSheet(page)

    await sheet.getByRole('button', { name: 'Record', exact: true }).click()

    await expect(sheet.getByLabel('Type')).toHaveAttribute('aria-invalid', 'true')
    await expect(sheet.getByText('Enter who holds the claim, e.g. Ogunleye family')).toBeVisible()
    await expect(sheet.getByText('Attach the court order, caveat or other evidence.')).toBeVisible()
  })

  test('a next date more than ten years ahead is refused on its field', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.admiralty).id, 'Admiralty Way plot')
    const sheet = await openAddSheet(page)
    await fillClaim(sheet, 'Court order', 'Federal High Court, Lagos', NEW_REFERENCE)
    await attach(sheet)
    const farAway = `${new Date().getFullYear() + 20}-06-15`

    await sheet.getByLabel(/^Hearing/).fill(farAway)
    await sheet.getByRole('button', { name: 'Record and block sales' }).click()

    await expect(sheet.getByText('Enter a date within the next 10 years')).toBeVisible()
    await expect(sheet).toBeVisible()
    await expect(banner(page)).toHaveCount(0)
  })

  test('Edit changes the hearing date of an active claim and the banner shows it', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.idu).id, IDU, 'encumbrances')
    const year = new Date().getFullYear() + 2

    await page.getByRole('button', { name: 'Edit Caveat' }).click()
    const sheet = page.getByRole('dialog', { name: 'Edit encumbrance' })
    await expect(sheet.getByLabel('Type')).toHaveCount(0)
    await sheet.getByLabel(/^Next date/).fill(`${year}-03-15`)
    await sheet.getByRole('button', { name: 'Save changes' }).click()

    await expect(toastOf(page, 'Caveat updated')).toBeVisible()
    await expect(banner(page)).toContainText(`Next date: 15 Mar ${year}`)
  })
})

test.describe('clearing an encumbrance', () => {
  test('goes through Finance then the owner: sales stay blocked until the second approval, then the parcel is clear', async ({
    land,
    signIn,
  }) => {
    test.setTimeout(90_000) // three people sign in, two with a second step
    const idu = parcelOf(land, PARCELS.idu)
    const ngozi = await signIn('landLegal')
    await sendClearRequest(ngozi, idu.id)

    await expect(waiting(ngozi)).toContainText('Clearing waiting for approval by')
    await expect(waiting(ngozi)).toContainText('sales stay blocked until it')
    await expect(banner(ngozi)).toContainText(`Caveat ${IDU_REFERENCE}`)
    await expect(banner(ngozi).getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0)

    const aisha = await signIn('finance')
    await approveFromParcel(aisha, idu.id)
    await expect(aisha.getByText('Approved', { exact: true }).first()).toBeVisible()
    // Step 1 alone changes nothing: the claim is still active and blocking.
    await ngozi.reload()
    await expect(banner(ngozi)).toContainText(`Caveat ${IDU_REFERENCE}`)
    await expect(waiting(ngozi)).toContainText('waiting for approval by')

    const olumide = await signIn('owner')
    await approveFromParcel(olumide, idu.id)
    await expect(olumide.getByText('Approved', { exact: true }).first()).toBeVisible()

    await ngozi.reload()
    await expect(ngozi.getByRole('heading', { name: IDU, level: 1 })).toBeVisible()
    await expect(banner(ngozi)).toHaveCount(0)
    await expect(header(ngozi, IDU).getByText('Encumbered')).toHaveCount(0)
    await openEncumbrancesTab(ngozi)
    const cleared = ngozi.getByRole('region', { name: 'Cleared' }).getByRole('listitem')
    await expect(cleared).toContainText('approved by Aisha Bello, Olumide Bankole')
    await expect(cleared.getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0)
    // Activity is a tab below 1024 px and a column beside the card above it.
    const activityTab = ngozi.getByRole('tab', { name: /^Activity/ })
    if (await activityTab.isVisible()) await activityTab.click()
    const activity = ngozi.getByRole('list', { name: 'Activity' })
    await expect(activity).toContainText('Asked for approval')
    await expect(activity).toContainText('Approved step 1')
    await expect(activity).toContainText('Aisha Bello')
    await expect(activity).toContainText('Olumide Bankole')
  })

  test('clearing needs evidence of clearance and says so on the field', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.idu).id, IDU)
    await banner(page).getByRole('button', { name: 'Clear', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Clear encumbrance' })

    await sheet.getByRole('button', { name: 'Send for approval' }).click()

    await expect(
      sheet.getByText('Attach the evidence of clearance, e.g. the withdrawal or discharge.'),
    ).toBeVisible()
    await expect(page.getByRole('dialog', { name: 'Send for approval' })).toHaveCount(0)
  })

  test('the Clear sheet says who approves and that sales unblock only once approved', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.idu).id, IDU)
    await banner(page).getByRole('button', { name: 'Clear', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Clear encumbrance' })

    await expect(sheet).toContainText(`Caveat ${IDU_REFERENCE}`)
    await expect(sheet.getByText("Sales unblock once it's approved.")).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Recorded in error' })).toBeVisible()
  })

  test('the maker cannot approve their own request, and Cancel request brings the Clear button back', async ({
    land,
    signIn,
  }) => {
    const idu = parcelOf(land, PARCELS.idu)
    const page = await signIn('landLegal')
    await sendClearRequest(page, idu.id)

    await waiting(page).getByRole('link', { name: 'See the request' }).click()
    await expect(page).toHaveURL(/\/approvals/)
    await expect(page.getByText('This is your own request.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Clear caveat and unblock sales' })).toHaveCount(
      0,
    )

    await openParcel(page, idu.id, IDU)
    await waiting(page).getByRole('button', { name: 'Cancel request' }).click()

    await expect(waiting(page).getByText(/waiting for approval/)).toHaveCount(0)
    await expect(banner(page).getByRole('button', { name: 'Clear', exact: true })).toBeVisible()
    await expect(header(page, IDU).getByText('Encumbered', { exact: true })).toBeVisible()
  })

  test('while clearing waits, the claim cannot be edited or cleared again', async ({
    land,
    signIn,
  }) => {
    const idu = parcelOf(land, PARCELS.idu)
    const page = await signIn('landLegal')
    await sendClearRequest(page, idu.id)

    await openEncumbrancesTab(page)

    const card = activeCards(page).getByRole('listitem').filter({ hasText: IDU_REFERENCE })
    await expect(card).toContainText('Clearing waiting for approval by')
    // Said once: the banner keeps the waiting tone but leaves the request to the card.
    await expect(banner(page).getByText(/Clearing waiting for approval by/)).toHaveCount(0)
    await expect(banner(page)).toContainText('Clearing is waiting for approval.')
    await expect(page.getByRole('button', { name: 'Edit Caveat' })).toHaveCount(0)
    await expect(card.getByRole('button', { name: 'Clear', exact: true })).toHaveCount(0)
  })

  test('with no clearing rule the sheet refuses and Send for approval is off', async ({
    land,
    signIn,
  }) => {
    const owner = await signIn('owner')
    // The rules table is a laptop layout, so the owner works at laptop width on every project.
    await owner.setViewportSize({ width: 1280, height: 900 })
    await owner.goto('/settings/approval-rules')
    await expect(owner.getByRole('heading', { name: 'Approval rules', level: 1 })).toBeVisible()
    await owner.getByRole('button', { name: /^Actions for Clear an encumbrance/ }).click()
    await owner.getByRole('menuitem', { name: 'Delete rule' }).click()
    await owner
      .getByRole('alertdialog', { name: 'Delete this rule?' })
      .getByRole('button', { name: 'Delete rule' })
      .click()
    await expect(owner.getByText('Rule deleted')).toBeVisible()

    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.idu).id, IDU)
    await banner(page).getByRole('button', { name: 'Clear', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Clear encumbrance' })

    await expect(sheet.getByText(/Clearing an encumbrance needs an approval rule/)).toBeVisible()
    await expect(sheet.getByRole('button', { name: 'Send for approval' })).toBeDisabled()
  })
})

test.describe('who sees what', () => {
  test('Sales sees the type, reference, dates and that it blocks sales, but no claimant, lawyer, notes or files, and no way to change it', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('sales')
    await openParcel(page, parcelOf(land, PARCELS.idu).id, IDU)

    await expect(banner(page)).toContainText(`Caveat ${IDU_REFERENCE}`)
    await expect(banner(page).getByRole('button', { name: 'Clear' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'More actions' })).toHaveCount(0)
    await openEncumbrancesTab(page)
    const card = activeCards(page).getByRole('listitem').filter({ hasText: IDU_REFERENCE })
    await expect(card).toContainText('Blocks sales')
    await expect(card).toContainText('Date served or lodged')
    await expect(card).toContainText('Claimant, lawyer and files are shown to Land & legal')
    await expect(page.getByText('Okafor family')).toHaveCount(0)
    await expect(card.getByText('Claimant or holder')).toHaveCount(0)
    await expect(card.getByText('Lawyer', { exact: true })).toHaveCount(0)
    await expect(card.getByText('Evidence', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^(Edit|Clear|Add encumbrance)/ })).toHaveCount(0)
  })

  test('Land & legal sees the claimant, evidence and the Edit and Clear actions', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.idu).id, IDU, 'encumbrances')

    const card = activeCards(page).getByRole('listitem').filter({ hasText: IDU_REFERENCE })
    await expect(card).toContainText('Okafor family')
    await expect(card.getByText('Evidence', { exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Edit Caveat' })).toBeVisible()
    await expect(card.getByRole('button', { name: 'Clear', exact: true })).toBeVisible()
  })

  test("a member limited to one company never sees another company's encumbrances", async ({
    land,
    signIn,
  }) => {
    const page = await signIn('limited')
    await page.goto('/land?filter=encumbered')

    // Idu is in Victoria Gardens, Parkview's mortgage is in Parkview Residences.
    await expect(page.getByRole('link', { name: IDU })).toBeVisible()
    await expect(page.getByRole('link', { name: PARKVIEW })).toHaveCount(0)
    await page.goto(`/land/${parcelOf(land, PARCELS.parkview).id}?tab=encumbrances`)
    await expect(
      page.getByText("We couldn't find that parcel. It may be in a company you can't see."),
    ).toBeVisible()
    await expect(page.getByText('Sterling Bank')).toHaveCount(0)
  })

  test('a mortgage that does not block shows amber on the parcel and nothing to clear on the banner', async ({
    land,
    signIn,
  }) => {
    const page = await signIn('landLegal')
    await openParcel(page, parcelOf(land, PARCELS.parkview).id, PARKVIEW)

    await expect(banner(page)).toContainText("Mortgaged to Sterling Bank · sales aren't blocked")
    await expect(header(page, PARKVIEW).getByText('Mortgaged')).toBeVisible()
    await expect(header(page, PARKVIEW).getByText('Encumbered')).toHaveCount(0)
    await page.getByRole('button', { name: 'More actions' }).click()
    await expect(page.getByRole('menuitem', { name: /Archive parcel/ })).toContainText(
      'Clear the mortgage first',
    )
  })
})
