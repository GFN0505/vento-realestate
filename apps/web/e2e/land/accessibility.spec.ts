import AxeBuilder from '@axe-core/playwright'
import type { Page } from '@playwright/test'
import { expect, PARCELS, parcelOf, test } from '../support/land'
import { HOME_GREETING } from '../support/sign-in'

// Serious and critical axe violations fail the build on Land & title, in both themes. The phone
// project is 375 px wide and the desktop project 1280 px, so each runs both widths.

async function settle(page: Page) {
  // Colours are checked mid-fade otherwise. Waiting for today's animations isn't enough (one can
  // start as another ends), so wait for two frames in a row with nothing running.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let still = 0
        const tick = () => {
          const running = document.getAnimations().some((a) => a.playState === 'running')
          still = running ? 0 : still + 1
          if (still >= 2) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
  )
}

async function expectNoSeriousViolations(page: Page) {
  await settle(page)
  const { violations } = await new AxeBuilder({ page }).analyze()
  const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(
    serious.map(
      (v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`,
    ),
  ).toEqual([])
}

type Ids = { parkview: string; idu: string }
type Screen = { name: string; open: (page: Page, ids: Ids) => Promise<void> }

const SCREENS: Screen[] = [
  {
    name: 'the parcels list',
    open: async (page) => {
      await page.goto('/land')
      await expect(page.getByRole('link', { name: 'Epe farmland' })).toBeVisible()
    },
  },
  {
    name: 'a parcel with its tracker and vault',
    open: async (page, { parkview }) => {
      await page.goto(`/land/${parkview}`)
      await expect(page.getByRole('heading', { name: 'Parkview Block B', level: 1 })).toBeVisible()
      await expect(page.getByRole('list', { name: 'Documents' })).toBeVisible()
    },
  },
  {
    name: 'the title stage sheet',
    open: async (page, { parkview }) => {
      await page.goto(`/land/${parkview}?sheet=stage&stage=c_of_o`)
      await expect(page.getByRole('dialog', { name: 'Update title stage' })).toBeVisible()
    },
  },
  {
    name: 'the title stage sheet with a problem showing',
    open: async (page, { parkview }) => {
      await page.goto(`/land/${parkview}?sheet=stage&stage=c_of_o`)
      const sheet = page.getByRole('dialog', { name: 'Update title stage' })
      await sheet
        .getByRole('group', { name: 'Status' })
        .getByText('Granted', { exact: true })
        .click()
      await sheet.getByRole('button', { name: 'Save update' }).click()
      await expect(sheet.getByText('Attach the C of O to mark it granted.')).toBeVisible()
    },
  },
  {
    name: 'the add parcel sheet',
    open: async (page) => {
      await page.goto('/land?sheet=add')
      await expect(page.getByRole('dialog', { name: 'Add parcel' })).toBeVisible()
    },
  },
  {
    name: 'a parcel with an encumbrance banner',
    open: async (page, { idu }) => {
      await page.goto(`/land/${idu}`)
      await expect(page.getByRole('heading', { name: 'Idu family land', level: 1 })).toBeVisible()
      await expect(page.getByRole('region', { name: 'Encumbrance' })).toBeVisible()
    },
  },
  {
    name: 'the Encumbrances tab',
    open: async (page, { idu }) => {
      await page.goto(`/land/${idu}?tab=encumbrances`)
      await expect(page.getByRole('list', { name: 'Active encumbrances' })).toBeVisible()
    },
  },
  {
    name: 'the add encumbrance sheet',
    open: async (page, { parkview }) => {
      await page.goto(`/land/${parkview}?sheet=encumbrance`)
      await expect(page.getByRole('dialog', { name: 'Add encumbrance' })).toBeVisible()
    },
  },
  {
    name: 'the add encumbrance sheet with problems showing',
    open: async (page, { parkview }) => {
      await page.goto(`/land/${parkview}?sheet=encumbrance`)
      const sheet = page.getByRole('dialog', { name: 'Add encumbrance' })
      await sheet.getByRole('button', { name: 'Record', exact: true }).click()
      await expect(
        sheet.getByText('Attach the court order, caveat or other evidence.'),
      ).toBeVisible()
    },
  },
  {
    name: 'the clear encumbrance sheet',
    open: async (page, { idu }) => {
      await page.goto(`/land/${idu}`)
      await page
        .getByRole('region', { name: 'Encumbrance' })
        .getByRole('button', { name: 'Clear', exact: true })
        .click()
      const sheet = page.getByRole('dialog', { name: 'Clear encumbrance' })
      await expect(sheet.getByText("Sales unblock once it's approved.")).toBeVisible()
    },
  },
  {
    name: 'the parcels Map view',
    open: async (page) => {
      await page.goto('/land?view=map')
      await expect(page.getByRole('region', { name: 'Map of 5 parcels' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible()
    },
  },
  {
    name: 'the Boundary tab',
    open: async (page, { parkview }) => {
      await page.goto(`/land/${parkview}?tab=boundary`)
      await expect(page.getByRole('region', { name: 'Beacons' })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible()
    },
  },
  {
    name: 'the edit boundary sheet',
    open: async (page, { parkview }) => {
      // The live check's answer redraws the notices: let it land before axe looks.
      const checked = page.waitForResponse((r) => r.url().includes('/rpc/land/boundaries/check'))
      await page.goto(`/land/${parkview}?sheet=boundary`)
      await checked
      const sheet = page.getByRole('dialog', { name: 'Edit boundary' })
      await expect(sheet.getByRole('textbox', { name: 'Easting, SC/LA 5180' })).toBeVisible()
      // Parkview's 1.13 ha against 1.10 ha on its survey plan: the amber line shows too.
      await expect(
        sheet.getByText(/is 2\.7% more than the 1\.10 ha on the survey plan/),
      ).toBeVisible()
    },
  },
  {
    name: 'Home for Land & legal',
    open: async (page) => {
      await page.goto('/')
      await expect(page.getByRole('heading', { name: HOME_GREETING })).toBeVisible()
      await expect(page.getByRole('list', { name: 'Your queue' })).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Title pipeline' })).toBeVisible()
    },
  },
]

for (const theme of ['light', 'dark'] as const) {
  for (const screen of SCREENS) {
    test(`${screen.name} has no serious accessibility violations in ${theme} mode`, async ({
      land,
      signIn,
    }) => {
      const page = await signIn('landLegal')
      if (theme === 'dark') {
        await page.addInitScript(() => localStorage.setItem('vento-theme', 'dark'))
      }
      await screen.open(page, {
        parkview: parcelOf(land, PARCELS.parkview).id,
        idu: parcelOf(land, PARCELS.idu).id,
      })
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/)

      await expectNoSeriousViolations(page)
    })
  }
}
