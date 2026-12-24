import { ORPCError } from '@orpc/client'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  type ApplicationForm,
  DEFAULT_APPLICATION_DECLARATION,
  NO_APPLICATION_QUESTIONS,
} from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithMe } from '@/test/render-with-me'
import { ApplicationFormForm } from './application-form-form'

const api = vi.hoisted(() => ({ save: vi.fn() }))
const latestForm = vi.hoisted(() => ({ value: null as unknown }))
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useBlocker: () => ({ status: 'idle' }),
}))
vi.mock('@/lib/orpc', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/orpc')>()),
  client: { sales: { applicationForm: api } },
}))
// The stale catch-up reads the form as the server has it now.
vi.mock('../applications/applications-queries', () => ({
  applicationFormQuery: (entityId: string) => ({
    queryKey: ['application-form', entityId],
    queryFn: async () => latestForm.value,
  }),
}))
// The preview draws over the network; its own test covers it.
vi.mock('./form-preview', () => ({ FormPreview: () => null }))

const ENTITY = '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a61'
const MINE = 'Our lawyers wrote this declaration for Victoria Gardens buyers.'
const THEIRS = 'Grace wrote this declaration while the form was open elsewhere.'

const form = (over: Partial<ApplicationForm> = {}): ApplicationForm => ({
  entityId: ENTITY,
  companyName: 'Victoria Gardens Dev. Ltd',
  questions: NO_APPLICATION_QUESTIONS,
  intro: null,
  declaration: DEFAULT_APPLICATION_DECLARATION,
  isDefaultDeclaration: true,
  version: 3,
  updatedByName: null,
  can: { edit: true },
  ...over,
})

const stale = () =>
  new ORPCError('CONFLICT', {
    message: 'Someone saved this form first.',
    data: { reason: 'stale' },
    defined: true,
  })

function renderForm(latest: ApplicationForm) {
  latestForm.value = latest
  return renderWithMe(<ApplicationFormForm form={form()} onDirty={vi.fn()} />, testMe('owner'))
}

const declaration = () => screen.getByRole('textbox', { name: 'Declaration' })

beforeEach(() => vi.clearAllMocks())

describe('a save after someone else saved the form', () => {
  const latest = form({
    version: 4,
    declaration: THEIRS,
    isDefaultDeclaration: false,
    questions: { ...NO_APPLICATION_QUESTIONS, employer: true },
    updatedByName: 'Grace Umeh',
  })

  it('says what differs and overwrites nothing until Keep mine', async () => {
    api.save
      .mockRejectedValueOnce(stale())
      .mockResolvedValueOnce(form({ version: 5, declaration: MINE }))
    renderForm(latest)
    await userEvent.clear(declaration())
    await userEvent.paste(MINE)
    await userEvent.click(screen.getByRole('button', { name: 'Save form' }))

    expect(
      await screen.findByText('Grace Umeh saved this form while you were editing.'),
    ).toBeVisible()
    expect(screen.getByText('Employer is on in theirs')).toBeVisible()
    expect(screen.getByText('Declaration is different. See theirs')).toBeVisible()
    expect(api.save).toHaveBeenCalledTimes(1)
    expect(declaration()).toHaveValue(MINE)

    await userEvent.click(screen.getByRole('button', { name: 'Keep mine' }))
    await waitFor(() => expect(api.save).toHaveBeenCalledTimes(2))
    expect(api.save.mock.calls[1]?.[0]).toMatchObject({ expectedVersion: 4, declaration: MINE })
    expect(toasts.success).toHaveBeenCalledWith(
      'Application form saved for Victoria Gardens Dev. Ltd',
      expect.anything(),
    )
  })

  it('Use theirs puts their form in place and saves nothing', async () => {
    api.save.mockRejectedValueOnce(stale())
    renderForm(latest)
    await userEvent.clear(declaration())
    await userEvent.paste(MINE)
    await userEvent.click(screen.getByRole('button', { name: 'Save form' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Use theirs' }))

    expect(declaration()).toHaveValue(THEIRS)
    expect(screen.getByRole('switch', { name: /^Employer/ })).toBeChecked()
    expect(screen.getByRole('button', { name: 'Save form' })).toBeDisabled()
    expect(api.save).toHaveBeenCalledTimes(1)
  })
})
