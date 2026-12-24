import { expect, type Page, test } from '@playwright/test'
import {
  expectNoSeriousViolations,
  openOrganization,
  signInToConsole,
  useTheme,
} from '../support/console'
import {
  createMemberFixture,
  createStarterOrgFixture,
  createSuperAdminFixture,
} from '../support/fixtures'
import { newestEmail } from '../support/mailbox'
import { enterPassword } from '../support/sign-in'

// Every console screen, with axe (serious and critical fail) in light and dark, and again at
// 375 px wide with a check that nothing scrolls sideways.

type Org = { organizationName: string; organizationId: string }
type Screen = { name: string; open: (page: Page, org: Org) => Promise<void> }

const heading = (page: Page, name: string | RegExp) =>
  expect(page.getByRole('heading', { name, level: 1 })).toBeVisible()

const SCREENS: Screen[] = [
  {
    name: 'Dashboard',
    open: async (page) => {
      await page.goto('/')
      await heading(page, 'Dashboard')
      await expect(
        page.getByRole('heading', { name: 'Customer activity · last 7 days' }),
      ).toBeVisible()
      await expect(page.getByRole('heading', { name: 'Plans and releases' })).toBeVisible()
    },
  },
  {
    name: 'My account',
    open: async (page) => {
      await page.goto('/account')
      await heading(page, 'My account')
      await expect(page.getByRole('region', { name: 'Sign-in' })).toBeVisible()
    },
  },
  {
    name: 'Organizations',
    open: async (page) => {
      await page.goto('/organizations')
      await heading(page, 'Organizations')
      await expect(page.getByRole('searchbox', { name: /Search by organization/ })).toBeVisible()
      await expect(
        page.getByRole('link', { name: /Lekki Partners|Vento Homes/ }).first(),
      ).toBeVisible()
    },
  },
  {
    name: 'Organization detail',
    open: async (page, org) => {
      await openOrganization(page, org)
      await expect(page.getByTestId('feature-why').first()).toBeVisible()
    },
  },
  {
    name: 'Change plan review step',
    open: async (page, org) => {
      await openOrganization(page, org)
      await page.getByRole('button', { name: 'Change plan' }).click()
      await page
        .getByRole('dialog')
        .getByRole('radio', { name: /Growth/ })
        .click()
      await page.getByRole('dialog').getByRole('button', { name: 'Review' }).click()
      await expect(page.getByRole('dialog').getByLabel('Reason')).toBeVisible()
    },
  },
  {
    name: 'Releases',
    open: async (page) => {
      await page.goto('/releases')
      await heading(page, 'Releases')
      await expect(page.getByRole('link', { name: /^Board pack/ }).first()).toBeVisible()
    },
  },
  {
    name: 'Plans',
    open: async (page) => {
      await page.goto('/plans')
      await heading(page, 'Plans')
      await expect(page.getByTestId('plan-row').first()).toBeVisible()
    },
  },
  {
    name: 'Publish sheet',
    open: async (page) => {
      await page.goto('/plans/growth')
      await page.getByRole('button', { name: /^Publish v\d+$/ }).click()
      await expect(page.getByRole('dialog').getByLabel('People', { exact: true })).toBeVisible()
    },
  },
  {
    name: 'Activity',
    open: async (page) => {
      await page.goto('/activity')
      await heading(page, 'Activity')
      await expect(page.getByLabel('Person')).toBeVisible()
    },
  },
  {
    name: 'Super-admins',
    open: async (page) => {
      await page.goto('/super-admins')
      await heading(page, 'Super-admins')
      await expect(page.getByTestId('super-admin-row').first()).toBeVisible()
    },
  },
  {
    name: 'Invite super-admin sheet',
    open: async (page) => {
      await page.goto('/super-admins')
      await page.getByRole('button', { name: 'Invite super-admin' }).click()
      await expect(page.getByRole('dialog').getByLabel('Email')).toBeVisible()
    },
  },
]

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} mode`, () => {
    for (const screen of SCREENS) {
      test(`${screen.name} has no serious accessibility violations in ${theme} mode`, async ({
        page,
      }) => {
        const org = createStarterOrgFixture()
        await useTheme(page, theme)
        await signInToConsole(page, createSuperAdminFixture('member'))
        await screen.open(page, org)
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/)

        await expectNoSeriousViolations(page)
      })
    }
  })
}

test.describe('on a 375 px phone', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  for (const screen of SCREENS) {
    test(`${screen.name} does not scroll sideways at 375 px`, async ({ page }) => {
      const org = createStarterOrgFixture()
      await signInToConsole(page, createSuperAdminFixture('member'))
      await screen.open(page, org)

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )

      expect(overflow).toBeLessThanOrEqual(0)
    })

    test(`${screen.name} has no serious accessibility violations at 375 px`, async ({ page }) => {
      const org = createStarterOrgFixture()
      await signInToConsole(page, createSuperAdminFixture('member'))
      await screen.open(page, org)

      await expectNoSeriousViolations(page)
    })
  }
})

// The staff front door: the pages before the console opens, each opened as its visitor would.
const FRONT_DOOR: { name: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: 'Staff sign-in with the customer-account alert',
    open: async (page) => {
      const customer = createMemberFixture()
      await page.goto('/sign-in')
      await enterPassword(page, customer.email, customer.password)
      await expect(
        page.getByRole('alert').filter({ hasText: 'Vento Real Estate customer account' }),
      ).toBeVisible()
    },
  },
  {
    name: 'Staff forgot password',
    open: async (page) => {
      await page.goto('/forgot-password')
      await heading(page, 'Reset your password')
    },
  },
  {
    name: 'Staff reset password',
    open: async (page) => {
      const staff = createSuperAdminFixture()
      await page.goto('/forgot-password')
      await page.getByLabel(/email/i).fill(staff.email)
      await page.getByRole('button', { name: 'Send reset link' }).click()
      await expect(page.getByText('Check your email.')).toBeVisible()
      const mail = await newestEmail(staff.email, 'reset_password')
      await page.goto(mail.text.match(/https?:\/\/\S+/)?.[0] ?? '')
      await heading(page, 'Choose a new password')
    },
  },
  {
    name: 'Staff two-step setup',
    open: async (page) => {
      const staff = createSuperAdminFixture('two-step-reset')
      await page.goto('/sign-in')
      await enterPassword(page, staff.email, staff.password)
      await expect(page).toHaveURL(/\/two-step\/setup$/)
      await heading(page, 'Set up two-step sign-in')
    },
  },
]

for (const theme of ['light', 'dark'] as const) {
  for (const screen of FRONT_DOOR) {
    test(`${screen.name} has no serious accessibility violations in ${theme} mode`, async ({
      page,
    }) => {
      await useTheme(page, theme)
      await screen.open(page)
      await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/)

      await expectNoSeriousViolations(page)
    })
  }
}

test.describe('the front door on a 375 px phone, in dark mode', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  for (const screen of FRONT_DOOR) {
    test(`${screen.name} fits 375 px with no serious accessibility violations`, async ({
      page,
    }) => {
      await useTheme(page, 'dark')
      await screen.open(page)
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )

      expect(overflow).toBeLessThanOrEqual(0)
      await expectNoSeriousViolations(page)
    })
  }
})
