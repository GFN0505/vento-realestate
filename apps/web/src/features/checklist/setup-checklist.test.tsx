import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { type Checklist, defaultPermissions, defaultRole } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { shellUi } from '@/features/shell/shell-ui'
import { renderWithMe } from '@/test/render-with-me'
import { canSeeChecklist, checklistQuery } from './checklist-queries'
import { SetupChecklist } from './setup-checklist'

const checklist = (overrides: Partial<Checklist> = {}): Checklist => ({
  shown: true,
  hidden: false,
  allDone: false,
  items: [
    { key: 'organization', done: true, detail: 'Lekki Partners Ltd' },
    { key: 'first_entity', done: true, detail: 'Parkview Residences SPV Ltd' },
    { key: 'two_step', done: true, detail: 'On for you' },
    { key: 'invite_team', done: false, detail: null },
  ],
  ...overrides,
})

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  Link: ({
    children,
    to,
    search,
  }: {
    children: ReactNode
    to: string
    search: Record<string, string | undefined>
  }) => {
    const query = Object.entries(search)
      .map(([k, v]) => `${k}=${v}`)
      .join('&')
    return <a href={`${to}?${query}`}>{children}</a>
  },
}))

function renderChecklist(data: Checklist) {
  return renderWithMe(<SetupChecklist />, testMe('owner'), undefined, (queryClient) =>
    queryClient.setQueryData(checklistQuery().queryKey, data),
  )
}

afterEach(() => vi.restoreAllMocks())

describe('SetupChecklist', () => {
  it('shows progress, folds the done steps into one line and keeps the open step', () => {
    renderChecklist(checklist())

    expect(screen.getByRole('heading', { name: 'Finish setting up' })).toBeInTheDocument()
    expect(screen.getByText('3 of 4 done')).toBeInTheDocument()
    expect(screen.getByText('3 steps done')).toBeInTheDocument()
    expect(screen.getByText('Bring in finance, sales and site staff')).toBeInTheDocument()
  })

  it('opens the invite sheet over Home from Invite people', async () => {
    const open = vi.spyOn(shellUi, 'openInvite').mockImplementation(() => undefined)
    renderChecklist(checklist())

    await userEvent.click(screen.getByRole('button', { name: 'Invite people' }))

    expect(open).toHaveBeenCalledOnce()
  })

  it("names the project in Sales' step and opens Add units on it", () => {
    const items = [
      ...checklist().items,
      {
        key: 'first_units' as const,
        done: false,
        detail: null,
        project: { id: 'p1', name: 'Victoria Gardens Phase 2' },
      },
    ]
    renderChecklist(checklist({ items }))

    expect(screen.getByText('Add units to Victoria Gardens Phase 2')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Add units' })).toHaveAttribute(
      'href',
      '/sales/units?project=p1&sheet=add',
    )
  })

  it('names the company still to start its books and opens Books settings for it', () => {
    const items = [
      ...checklist().items,
      {
        key: 'start_books' as const,
        done: false,
        detail: null,
        entity: { id: 'e1', name: 'Victoria Gardens Dev. Ltd' },
      },
    ]
    renderChecklist(checklist({ items }))

    expect(screen.getByText('Start your books for Victoria Gardens Dev. Ltd')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Start books' })).toHaveAttribute(
      'href',
      '/finance/accounting/books?entity=e1',
    )
  })

  it('names the company still to connect to Paystack and opens its connect sheet', () => {
    const items = [
      ...checklist().items,
      {
        key: 'connect_paystack' as const,
        done: false,
        detail: null,
        entity: { id: 'e1', name: 'Victoria Gardens Dev. Ltd' },
      },
    ]
    renderChecklist(checklist({ items }))

    expect(screen.getByText('Connect Paystack for Victoria Gardens Dev. Ltd')).toBeInTheDocument()
    const link = screen.getByRole('link', { name: 'Connect' })
    expect(link.getAttribute('href')).toContain('/settings/integrations?')
    expect(link.getAttribute('href')).toContain('sheet=connect')
    expect(link.getAttribute('href')).toContain('company=e1')
  })

  it('says so when everything is done, with Hide checklist', () => {
    const items = checklist().items.map((item) => ({ ...item, done: true }))
    renderChecklist(checklist({ items, allDone: true }))

    expect(screen.getByText(/You're set up/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hide checklist' })).toBeInTheDocument()
  })

  it('draws nothing once hidden', () => {
    renderChecklist(checklist({ shown: false, hidden: true }))

    expect(screen.queryByRole('heading', { name: 'Finish setting up' })).not.toBeInTheDocument()
  })
})

describe('Add your other companies (SPVs)', () => {
  const open = checklist({
    items: [
      { key: 'organization', done: true, detail: 'Lekki Partners Ltd' },
      { key: 'first_entity', done: true, detail: 'Parkview Residences SPV Ltd' },
      { key: 'other_companies', done: false, detail: null },
    ],
  })

  it('offers Add company, which opens the plan message for an owner at the limit', async () => {
    const plan = vi.spyOn(shellUi, 'open').mockImplementation(() => undefined)
    renderChecklist(open)

    expect(
      screen.getByText('Most estates sit in their own company. Add each SPV you run.'),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Add company' }))

    expect(plan).toHaveBeenCalledWith('companyPlan')
  })

  it('offers We only have one company', () => {
    renderChecklist(open)

    expect(screen.getByRole('button', { name: 'We only have one company' })).toBeInTheDocument()
  })
})

describe('canSeeChecklist', () => {
  const access = (key: 'owner' | 'admin' | 'sales') => ({
    permissions: defaultPermissions(defaultRole(key)),
  })

  it('is for owners and admins, never for sales or an owner previewing sales', () => {
    expect(canSeeChecklist(access('owner'))).toBe(true)
    expect(canSeeChecklist(access('admin'))).toBe(true)
    // A preview narrows to the previewed role's permissions.
    expect(canSeeChecklist(access('sales'))).toBe(false)
  })
})
