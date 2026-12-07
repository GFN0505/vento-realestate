import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { openImport, pickFile, QS_FILE, XLSX_TYPE } from '../support/boq-import'
import {
  openPo,
  openPurchases,
  type ProcurementFixture,
  test as procurementTest,
  VICTORIA,
  visible,
} from '../support/procurement'
import {
  expect,
  openProgressSheet,
  PROJECT_NAMES,
  type ProjectsFixture,
  projectOf,
  settle,
  test,
} from '../support/projects'
import { HOME_GREETING } from '../support/sign-in'
import {
  test as diaryTest,
  feedEntries,
  openEntryWith,
  openTab,
  rpc,
  SAFETY_ISSUE,
} from '../support/site-diary-feed'
import {
  addVendorButton,
  openVendor,
  openVendors,
  VENDORS,
  test as vendorsTest,
} from '../support/vendors'

// Serious and critical axe violations fail the build on Projects, in both themes. The phone
// project is 375 px wide and the desktop project 1280 px, so each runs both widths.

// The Gantt is checked on its own below, where its known failures are marked, so every other
// part of every screen still has to pass.
async function expectNoSeriousViolations(page: Page, scope: 'all' | 'gantt' = 'all') {
  await settle(page)
  const axe = new AxeBuilder({ page })
  const { violations } = await (scope === 'gantt'
    ? axe.include('figure')
    : axe.exclude('figure')
  ).analyze()
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    serious.map(
      (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    ),
  ).toEqual([])
}

/**
 * As Kunle, through the API: a rate change to the cement item and a new item, both waiting for
 * Olumide (Victoria Gardens Phase 2's original budget is kept, decision 0038).
 */
async function sendBoqChanges(page: Page, projectId: string) {
  await page.goto('/')
  const list = await rpc<{
    items: { id: string; version: number; quantity: string }[]
    summary: { phases: { phaseId: string }[] }
  }>(page, 'projects/boq/list', { projectId, page: 1, search: 'Cement for columns' })
  const cement = list.items[0]
  if (!cement) throw new Error('The seed has no cement item')
  await rpc(page, 'projects/boq/updateItem', {
    id: cement.id,
    expectedVersion: cement.version,
    quantity: cement.quantity,
    rate: '9800',
    reason: 'BUA raised the price',
  })
  await rpc(page, 'projects/boq/addItem', {
    projectId,
    phaseId: list.summary.phases[0]?.phaseId,
    changeId: crypto.randomUUID(),
    description: 'Extra hoarding to the site boundary',
    unit: 'm',
    quantity: '100',
    rate: '15000',
    reason: 'The LGA asked for a taller hoarding',
  })
}

type Screen = { name: string; open: (page: Page, fixture: ProjectsFixture) => Promise<void> }

const victoria = (f: ProjectsFixture) => projectOf(f, PROJECT_NAMES.victoria)

async function openOnVictoria(page: Page, f: ProjectsFixture, search = '') {
  await page.goto(`/projects/${victoria(f)}${search}`)
  // Behind an open sheet or dialog the page is inert, and its heading leaves the accessibility
  // tree (the supersede confirm can open before the heading is checked).
  if (!/sheet=|supersede=/.test(search)) {
    await expect(
      page.getByRole('heading', { name: PROJECT_NAMES.victoria, level: 1 }),
    ).toBeVisible()
  }
}

const SCREENS: Screen[] = [
  {
    name: 'the projects list',
    open: async (page) => {
      await page.goto('/projects')
      await expect(page.getByRole('link', { name: PROJECT_NAMES.lekki })).toBeVisible()
    },
  },
  {
    name: 'the projects list with nothing matching the search',
    open: async (page) => {
      await page.goto('/projects?q=zzzz')
      await expect(page.getByText('No projects match these filters.')).toBeVisible()
    },
  },
  {
    name: 'a project page with its plan, Gantt and milestones',
    open: async (page, f) => {
      await openOnVictoria(page, f)
      await expect(page.getByRole('region', { name: 'Plan & milestones' })).toBeVisible()
    },
  },
  {
    name: 'a project page on the Activity tab',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?tab=activity')
      await expect(page.getByText('Nothing has happened yet.')).toHaveCount(0)
    },
  },
  {
    name: 'a project page with the rose banner',
    open: async (page, f) => {
      await page.goto(`/projects/${projectOf(f, PROJECT_NAMES.abuja)}`)
      await expect(page.getByRole('alert').filter({ hasText: 'Idu family land' })).toBeVisible()
    },
  },
  {
    name: 'the new project sheet, step 1',
    open: async (page) => {
      await page.goto('/projects?sheet=new')
      await expect(page.getByRole('dialog', { name: 'New project' })).toBeVisible()
    },
  },
  {
    name: 'the new project sheet with a problem showing',
    open: async (page) => {
      await page.goto('/projects?sheet=new')
      const sheet = page.getByRole('dialog', { name: 'New project' })
      await sheet.getByRole('button', { name: 'Next' }).click()
      await expect(sheet.getByText('Choose the company developing this project')).toBeVisible()
    },
  },
  {
    name: 'the new project sheet, step 2 (phases)',
    open: async (page, f) => {
      await page.goto('/projects?sheet=new')
      const sheet = page.getByRole('dialog', { name: 'New project' })
      await sheet.getByLabel('Project name').fill('Accessibility Gardens')
      await sheet.getByLabel('Company').selectOption({ label: f.entities.victoria.name })
      await sheet.getByLabel('State').selectOption({ label: 'Lagos' })
      await sheet.getByLabel('LGA').selectOption({ index: 1 })
      await sheet.getByLabel('Planned start').fill('2027-02-01')
      await sheet.getByLabel('Planned handover').fill('2028-02-01')
      await sheet.getByRole('button', { name: 'Next' }).click()
      await expect(sheet.getByLabel('Handover planned end')).toBeVisible()
    },
  },
  {
    name: 'the edit project sheet',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?sheet=edit')
      await expect(page.getByRole('dialog', { name: 'Edit project' })).toBeVisible()
    },
  },
  {
    name: 'the update progress sheet',
    open: async (page, f) => {
      await openOnVictoria(page, f)
      const sheet = await openProgressSheet(page)
      await sheet.getByRole('checkbox', { name: 'Mark done: Roof slab · Block C' }).check()
      await expect(sheet.getByLabel('Done on')).toBeVisible()
    },
  },
  {
    name: 'the milestone sheet',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?sheet=milestone')
      await expect(page.getByRole('dialog', { name: 'Add milestone' })).toBeVisible()
    },
  },
  {
    name: 'the edit phases sheet',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?sheet=phases')
      await expect(page.getByRole('dialog', { name: 'Edit phases' })).toBeVisible()
    },
  },
  {
    name: 'the link parcel sheet',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?sheet=parcel')
      await expect(page.getByRole('dialog', { name: 'Link parcel' })).toBeVisible()
    },
  },
  // Slice 3: BoQ, budget and material rates.
  {
    name: "a project's BoQ tab",
    open: async (page, f) => {
      await openOnVictoria(page, f, '?tab=boq')
      await expect(page.getByText(/^At today's rates/)).toBeVisible()
    },
  },
  {
    name: 'a BoQ with nothing matching the search',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?tab=boq&q=zzzz')
      await expect(page.getByText('No items match this search.')).toBeVisible()
    },
  },
  {
    name: 'an empty BoQ',
    open: async (page, f) => {
      await page.goto(`/projects/${projectOf(f, PROJECT_NAMES.lekki)}?tab=boq`)
      await expect(page.getByText(/^No BoQ yet\./)).toBeVisible()
    },
  },
  {
    name: 'the add BoQ item sheet with a problem showing',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?tab=boq&item=new')
      const sheet = page.getByRole('dialog', { name: 'Add BoQ item' })
      await sheet.getByRole('button', { name: 'Save item' }).click()
      await expect(sheet.getByText('Enter the quantity')).toBeVisible()
    },
  },
  {
    name: "a project's Budget vs actual tab",
    open: async (page, f) => {
      await openOnVictoria(page, f, '?tab=budget')
      await expect(page.getByText(/Revised from ₦3,050,000,000/)).toBeVisible()
    },
  },
  {
    // Slice 4 PR 1 (decision 0038): the row, its Cancel request and the pending strip.
    name: 'the BoQ with a change and an add waiting for approval',
    open: async (page, f) => {
      await sendBoqChanges(page, victoria(f))
      await openOnVictoria(page, f, '?tab=boq&q=Cement%20for%20columns')
      await expect(
        page.getByText('Change waiting for approval by Olumide Bankole').first(),
      ).toBeVisible()
    },
  },
  {
    name: 'the Material rates page',
    open: async (page) => {
      await page.goto('/material-rates')
      await expect(page.getByText('Cement 42.5R').first()).toBeVisible()
    },
  },
  {
    name: "a material's sheet",
    open: async (page) => {
      await page.goto('/material-rates?q=Cement')
      await page
        .getByRole('button', { name: /^Cement 42\.5R/ })
        .first()
        .click()
      await expect(page.getByRole('region', { name: 'Effect on projects' })).toBeVisible()
    },
  },
  {
    name: 'the add quote sheet with a problem showing',
    open: async (page) => {
      await page.goto('/material-rates?sheet=quote')
      const sheet = page.getByRole('dialog', { name: 'Add quote' })
      await sheet.getByRole('button', { name: 'Save quote' }).click()
      await expect(sheet.getByText('Choose a material, or create one')).toBeVisible()
    },
  },
  {
    name: 'the Import BoQ page with a file read (Upload)',
    open: async (page, f) => {
      test.setTimeout(90_000)
      await openImport(page, projectOf(f, PROJECT_NAMES.lekki))
      await pickFile(page, 'LP-BoQ-rev2.xlsx', QS_FILE, XLSX_TYPE)
      await expect(page.getByText('Headings are on row 4')).toBeVisible()
    },
  },
  {
    name: 'the Import BoQ page, Map columns',
    open: async (page, f) => {
      test.setTimeout(90_000)
      await openImport(page, projectOf(f, PROJECT_NAMES.lekki))
      await pickFile(page, 'LP-BoQ-rev2.xlsx', QS_FILE, XLSX_TYPE)
      await page.getByRole('button', { name: 'Next', exact: true }).click()
      await expect(page.getByLabel('Field for Description')).toBeVisible()
    },
  },
  {
    name: 'the Import BoQ page, Preview & fix with rows to fix',
    open: async (page, f) => {
      test.setTimeout(90_000)
      await openImport(page, projectOf(f, PROJECT_NAMES.lekki))
      await pickFile(page, 'LP-BoQ-rev2.xlsx', QS_FILE, XLSX_TYPE)
      await page.getByRole('button', { name: 'Next', exact: true }).click()
      await page.getByRole('button', { name: 'Check rows', exact: true }).click()
      await expect(page.getByLabel('Phase for row 6')).toBeVisible()
    },
  },
  {
    name: 'the import history sheet',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?tab=boq&imports=1')
      await expect(page.getByRole('dialog', { name: 'Import history' })).toContainText(
        'VG2-BoQ-rev3.xlsx',
      )
    },
  },
  {
    name: "the project manager's Home",
    open: async (page) => {
      await page.goto('/')
      await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Milestones next 30 days' })).toBeVisible()
      await expect(page.getByRole('list', { name: 'Your queue' })).toContainText('Roof slab')
    },
  },
]

const OWNER_SCREENS: Screen[] = [
  {
    name: 'Supersede original budget over the original budget history',
    open: async (page, f) => {
      await openOnVictoria(page, f, '?tab=budget&supersede=1')
      await expect(page.getByRole('alertdialog')).toHaveAccessibleName(
        'Make ₦3,100,000,000 the original budget?',
      )
    },
  },
  {
    name: "the owner's Home with Project completion, Needs attention and Budget variance",
    open: async (page) => {
      await page.goto('/')
      await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
      await expect(page.getByRole('link', { name: /^Project completion/ })).toBeVisible()
      await expect(page.getByRole('list', { name: 'Needs attention' })).toContainText('Roof slab')
      await expect(page.getByRole('region', { name: 'Budget variance' })).toContainText(
        'Revised from',
      )
    },
  },
]

for (const theme of ['light', 'dark'] as const) {
  const groups = [
    { role: 'pm', screens: SCREENS },
    { role: 'owner', screens: OWNER_SCREENS },
  ] as const
  for (const { role, screens } of groups) {
    for (const screen of screens) {
      test(`${screen.name} has no serious accessibility violations in ${theme} mode`, async ({
        fixture,
        signIn,
      }) => {
        const page = await signIn(role)
        if (theme === 'dark') {
          await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
        }
        await screen.open(page, fixture)
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/)

        await expectNoSeriousViolations(page)
      })
    }
  }
}

// The Gantt's sideways scroll box is reachable by keyboard, and its today label passes contrast.
for (const theme of ['light', 'dark'] as const) {
  test(`the Gantt has no serious accessibility violations in ${theme} mode`, async ({
    fixture,
    signIn,
  }) => {
    const page = await signIn('pm')
    if (theme === 'dark') {
      await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
    }
    await openOnVictoria(page, fixture)
    await expect(page.getByRole('figure')).toBeVisible()

    await expectNoSeriousViolations(page, 'gantt')
  })
}

// Slice 2: the site diary's reading screens (the seeded diary), in both themes, on the
// project's own width and at 375 px.
type DiaryScreen = {
  name: string
  open: (page: Page, fixture: ProjectsFixture) => Promise<void>
}

const DIARY_SCREENS: DiaryScreen[] = [
  {
    name: "a project's Site diary tab",
    open: async (page, f) => {
      await openTab(page, victoria(f), 'diary')
      await expect(feedEntries(page).first()).toBeVisible()
    },
  },
  {
    name: "a project's Site diary tab filtered to nothing",
    open: async (page, f) => {
      await openTab(page, victoria(f), 'diary', '&filter=mine')
      await expect(page.getByText("You haven't written an entry here yet.")).toBeVisible()
    },
  },
  {
    name: 'a diary entry sheet with photos and an issue',
    open: async (page, f) => {
      await openTab(page, victoria(f), 'diary', '&filter=issues')
      await openEntryWith(page, 'Safety issue')
      await expect(page.getByRole('region', { name: 'Issue' })).toBeVisible()
    },
  },
  {
    name: 'the hide photo dialog with its problem showing',
    open: async (page, f) => {
      await openTab(page, victoria(f), 'diary')
      await openEntryWith(page, 'Halima Yusuf')
      await page.getByRole('button', { name: 'Hide photo 1' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Hide this photo?' })
      await dialog.getByRole('button', { name: 'Hide photo', exact: true }).click()
      await expect(dialog.getByText(/Say why you’re hiding it/)).toBeVisible()
    },
  },
  {
    name: "a project's Issues tab",
    open: async (page, f) => {
      await openTab(page, victoria(f), 'issues')
      await expect(page.getByText(SAFETY_ISSUE)).toBeVisible()
    },
  },
  {
    name: 'an issue sheet',
    open: async (page, f) => {
      await openTab(page, victoria(f), 'issues')
      await page.getByRole('button', { name: new RegExp(SAFETY_ISSUE) }).click()
      await expect(page.getByRole('button', { name: 'Resolve' })).toBeVisible()
    },
  },
  {
    name: 'the Site diary page',
    open: async (page) => {
      await page.goto('/diary')
      await expect(page.getByRole('heading', { name: 'Site diary', level: 1 })).toBeVisible()
      await expect(feedEntries(page).first()).toBeVisible()
    },
  },
]

for (const width of ['project width', '375 px'] as const) {
  diaryTest.describe(`at ${width}`, () => {
    if (width === '375 px') diaryTest.use({ viewport: { width: 375, height: 812 } })
    for (const theme of ['light', 'dark'] as const) {
      for (const screen of DIARY_SCREENS) {
        diaryTest(
          `${screen.name} has no serious accessibility violations in ${theme} mode`,
          async ({ fixture, signIn }) => {
            diaryTest.setTimeout(120_000)
            const page = await signIn('pm')
            if (theme === 'dark') {
              await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
            }
            await screen.open(page, fixture)
            await expect(page.locator('html')).toHaveClass(
              theme === 'dark' ? /dark/ : /^(?!.*dark)/,
            )

            await expectNoSeriousViolations(page)
          },
        )
      }
    }
  })
}

// Slice 4 PR 3: vendors and contractors, with the golden thread's vendors, in both themes.
const VENDOR_SCREENS: { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: 'the Vendors list',
    open: async (page) => {
      await openVendors(page)
      await expect(page.getByText(/^6 vendors/)).toBeVisible()
    },
  },
  {
    name: "an expired contractor's page with its banner",
    open: async (page) => {
      await openVendor(page, VENDORS.ikeja)
      await expect(page.getByRole('region', { name: 'Registration expiry' })).toBeVisible()
    },
  },
  {
    name: 'the Add vendor sheet with problems showing',
    open: async (page) => {
      await openVendors(page)
      await addVendorButton(page).click()
      const sheet = page.getByRole('dialog', { name: 'Add vendor' })
      await sheet.getByRole('button', { name: 'Save vendor' }).click()
      await expect(sheet.getByText('Choose at least one trade')).toBeVisible()
    },
  },
  {
    name: 'the Add registration sheet with problems showing',
    open: async (page) => {
      await openVendor(page, VENDORS.bua)
      await page.getByRole('button', { name: 'Add registration' }).click()
      const sheet = page.getByRole('dialog', { name: 'Add registration' })
      await sheet.getByRole('button', { name: 'Save registration' }).click()
      await expect(sheet.getByText('Choose a body')).toBeVisible()
    },
  },
]

// Each test builds an organization with the vendors (the slowest fixture): the vendors spec's time.
vendorsTest.describe('vendors', () => {
  vendorsTest.describe.configure({ timeout: 120_000 })
  for (const theme of ['light', 'dark'] as const) {
    for (const screen of VENDOR_SCREENS) {
      vendorsTest(
        `${screen.name} has no serious accessibility violations in ${theme} mode`,
        async ({ signIn }) => {
          const page = await signIn('pm')
          if (theme === 'dark') {
            await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
          }
          await screen.open(page)
          await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/)
          await expectNoSeriousViolations(page)
        },
      )
    }
  }
})

// Slice 4 PR 5: requests and purchase orders, in both themes. One organization per theme (the
// slowest fixture), the screens walked in turn on one signed-in page.
const PROCUREMENT_SCREENS: {
  name: string
  open: (page: Page, f: ProcurementFixture) => Promise<void>
}[] = [
  {
    name: 'the Purchases tab',
    open: async (page, f) => {
      await openPurchases(page, f)
      await expect(page.getByText(f.pos.waiting.reference).first()).toBeVisible()
    },
  },
  {
    name: 'the Request materials sheet with problems showing',
    open: async (page, f) => {
      await openPurchases(page, f, '&request=new')
      const sheet = page.getByRole('dialog', { name: 'Request materials' })
      await sheet.getByRole('button', { name: 'Send request' }).click()
      await expect(sheet.getByText('Add at least one item')).toBeVisible()
    },
  },
  {
    name: "a request's sheet",
    open: async (page, f) => {
      await openPurchases(page, f, `&request=${f.request.id}`)
      await expect(page.getByRole('link', { name: 'Raise PO' })).toBeVisible()
    },
  },
  {
    name: 'the New purchase order form with problems showing',
    open: async (page, f) => {
      await page.goto(`/purchase-orders/new?project=${f.projects[VICTORIA]}`)
      await visible(page, 'Send for approval').or(visible(page, 'Issue PO')).click()
      await expect(page.getByRole('alert').first()).toBeVisible()
    },
  },
  {
    name: 'a draft PO',
    open: (page, f) => openPo(page, f.pos.draft),
  },
  {
    name: 'a PO waiting for approval',
    open: async (page, f) => {
      await openPo(page, f.pos.waiting)
      await expect(page.getByText('Waiting for approval by').first()).toBeVisible()
    },
  },
  {
    name: 'a rejected PO',
    open: async (page, f) => {
      await openPo(page, f.pos.rejected)
      // The rose note on the draft (the history repeats who rejected it).
      await expect(page.getByText(/^Rejected by .* on /)).toBeVisible()
    },
  },
  {
    name: 'an approved PO',
    open: async (page, f) => {
      await openPo(page, f.pos.approved)
      await expect(page.getByText('Approved · awaiting delivery')).toBeVisible()
    },
  },
  {
    name: 'the PO picker on Receive goods',
    open: async (page) => {
      await page.goto('/goods/new')
      await expect(
        page.getByRole('heading', { name: 'Which purchase order is this delivery for?' }),
      ).toBeVisible()
    },
  },
  {
    name: 'Receive goods with every problem showing',
    open: async (page, f) => {
      await page.goto(`/goods/new?po=${f.pos.approved.id}`)
      await page.getByLabel('Accepted', { exact: true }).fill('500')
      await page.getByLabel(/^Rejected/).fill('20')
      await page.getByLabel('Signed for by').fill('')
      await page.getByRole('button', { name: 'Save delivery' }).click()
      await expect(page.getByText('Say why it was rejected.')).toBeVisible()
      await expect(page.getByText('Add a photo of the delivery note.')).toBeVisible()
    },
  },
  {
    name: 'a partly received PO with its deliveries',
    open: async (page, f) => {
      await openPo(page, f.pos.partlyReceived)
      await expect(
        page.getByRole('button', { name: new RegExp(`^${f.pos.partlyReceived.receipt}`) }),
      ).toBeVisible()
    },
  },
  {
    name: "a delivery's sheet with its photo",
    open: async (page, f) => {
      const { receipt } = f.pos.partlyReceived
      await openPo(page, f.pos.partlyReceived)
      await page.getByRole('button', { name: new RegExp(`^${receipt}`) }).click()
      const sheet = page.getByRole('dialog', { name: receipt })
      const photo = sheet.getByRole('img', {
        name: new RegExp(`^Delivery note 1 of 1 for ${receipt}`),
      })
      await expect(photo).toBeVisible()
      await expect
        .poll(() => photo.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0))
        .toBe(true)
    },
  },
  {
    name: 'the Close PO dialog',
    open: async (page, f) => {
      // The open dialog hides the page's heading from assistive tech, so wait for the dialog.
      await page.goto(`/purchase-orders/${f.pos.approved.id}?dialog=close`)
      await expect(
        page.getByRole('alertdialog', { name: `Close ${f.pos.approved.reference}?` }),
      ).toBeVisible()
    },
  },
  {
    name: 'a cancelled PO',
    open: (page, f) => openPo(page, f.pos.cancelled),
  },
]

procurementTest.describe('requests and purchase orders', () => {
  procurementTest.describe.configure({ timeout: 300_000 })
  for (const theme of ['light', 'dark'] as const) {
    procurementTest(
      `every purchasing screen has no serious accessibility violations in ${theme} mode`,
      async ({ fixture, signIn }) => {
        const page = await signIn('pm')
        if (theme === 'dark') {
          await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
        }
        for (const screen of PROCUREMENT_SCREENS) {
          await procurementTest.step(screen.name, async () => {
            await screen.open(page, fixture)
            await expect(page.locator('html')).toHaveClass(
              theme === 'dark' ? /dark/ : /^(?!.*dark)/,
            )
            await expectNoSeriousViolations(page)
          })
        }
      },
    )
  }
})
