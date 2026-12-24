import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { TeamMemberRow } from '@vento/shared'
import { testMe, testRoles } from '@vento/ui/test/me'
import { describe, expect, it, vi } from 'vitest'
import { entitiesQuery } from '@/features/entity/use-current-entity'
import { renderWithMe } from '@/test/render-with-me'
import { MEMBER_FORM_ID, MemberAccessForm, useMemberAccessForm } from './member-access-form'
import { accessProjectsQuery } from './project-access-field'
import type { SaveAccess, useSaveAccess } from './use-save-access'

// The shared schema checks ids, so they're real uuids here.
const uuid = (n: number) => `0193a000-0000-7000-8000-${String(n).padStart(12, '0')}`
const SALES = { id: uuid(80), key: 'sales' as const, name: 'Sales' }
const roles = testRoles().map((r) => (r.key === 'sales' ? { ...r, id: SALES.id } : r))

const option = (id: string, name: string) => ({
  id,
  name,
  entityId: 'e-victoria',
  status: 'in_construction' as const,
})
const VICTORIA = option(uuid(1), 'Victoria Gardens Phase 2')
const LEKKI = option(uuid(2), 'Lekki Pearl Court')
// Archived: in Aisha's limit, but no longer among the projects anyone can be given.
const PHASE_3 = { id: uuid(3), name: 'Victoria Gardens Phase 3' }

const aisha: TeamMemberRow = {
  kind: 'member',
  id: uuid(70),
  userId: 'u-aisha',
  name: 'Aisha Bello',
  email: 'aisha@ventohomes.ng',
  isYou: false,
  role: SALES,
  access: {
    kind: 'projects',
    projects: [{ id: VICTORIA.id, name: VICTORIA.name }, PHASE_3],
    hiddenCount: 0,
  },
  twoStep: 'on',
  passkeyCount: 0,
  joinedAt: '2026-11-20T09:00:00Z',
  lastActiveAt: null,
  can: { changeAccess: true, resetTwoStep: true, remove: true },
  readOnly: null,
}

function Harness({ mutate }: { mutate: (input: SaveAccess) => void }) {
  const form = useMemberAccessForm(aisha)
  // Only what the form reads of the mutation.
  const save = { mutate, errorText: null } as unknown as ReturnType<typeof useSaveAccess>
  return (
    <>
      <MemberAccessForm row={aisha} form={form} save={save} confirmOwner={vi.fn()} />
      <button type="submit" form={MEMBER_FORM_ID}>
        Save changes
      </button>
    </>
  )
}

function renderForm() {
  const mutate = vi.fn<(input: SaveAccess) => void>()
  const me = testMe('owner', { features: [{ key: 'projects', earlyAccess: false }] })
  renderWithMe(<Harness mutate={mutate} />, me, roles, (queryClient) => {
    queryClient.setQueryData(entitiesQuery().queryKey, {
      items: [],
      page: 1,
      pageSize: 100,
      total: 0,
      counts: { active: 0, archived: 0 },
    })
    queryClient.setQueryData(accessProjectsQuery(true).queryKey, {
      items: [VICTORIA, LEKKI],
      page: 1,
      pageSize: 100,
      total: 2,
    })
  })
  return mutate
}

const sentAccess = (mutate: ReturnType<typeof renderForm>) => mutate.mock.calls[0]?.[0].access

describe('Member access form', () => {
  it('shows an archived project the member has as a ticked row labelled Archived', () => {
    renderForm()

    const archived = screen.getByRole('checkbox', { name: /Victoria Gardens Phase 3/ })
    expect(archived).toBeChecked()
    expect(archived).toBeEnabled()
    expect(screen.getByText('Archived')).toBeVisible()
    expect(screen.getByText('2 projects chosen')).toBeVisible()
  })

  it('keeps access as it is when only the role changes', async () => {
    const mutate = renderForm()

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(sentAccess(mutate)).toEqual({ entityIds: null }))
  })

  it('sends the projects shown, the archived one included, once access changes', async () => {
    const mutate = renderForm()

    await userEvent.click(screen.getByRole('checkbox', { name: 'Lekki Pearl Court' }))
    expect(screen.getByText('3 projects chosen')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(sentAccess(mutate)).toEqual({
        entityIds: null,
        projectIds: [VICTORIA.id, PHASE_3.id, LEKKI.id],
      }),
    )
  })

  it('lets an archived project be taken away, but not given again', async () => {
    const mutate = renderForm()
    const archived = screen.getByRole('checkbox', { name: /Victoria Gardens Phase 3/ })

    await userEvent.click(archived)

    expect(archived).not.toBeChecked()
    expect(archived).toBeDisabled()
    expect(screen.getByText('1 project chosen')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() =>
      expect(sentAccess(mutate)).toEqual({ entityIds: null, projectIds: [VICTORIA.id] }),
    )
  })
})
