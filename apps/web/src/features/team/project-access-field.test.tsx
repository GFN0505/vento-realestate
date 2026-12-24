import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Me } from '@vento/shared'
import { testMe } from '@vento/ui/test/me'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { orpc } from '@/lib/orpc'
import { renderWithMe } from '@/test/render-with-me'
import { type AccessValue, chosenAccess } from './access-choice'
import { EntityAccessField } from './entity-access-field'
import { projectChoice } from './project-access-field'

const ENTITIES = [
  { id: 'e-victoria', name: 'Victoria Gardens Dev. Ltd' },
  { id: 'e-parkview', name: 'Parkview Residences SPV Ltd' },
]
const option = (id: string, name: string) => ({
  id,
  name,
  entityId: 'e-victoria',
  status: 'in_construction' as const,
})
const VICTORIA = option('p-victoria', 'Victoria Gardens Phase 2')
const LEKKI = option('p-lekki', 'Lekki Pearl Court')
const PROJECTS = [{ key: 'projects' as const, earlyAccess: false }]

/** The field as Team uses it, holding its own value; `seen` reads the last value back. */
function Harness({ me, seen }: { me: Me; seen: { value: AccessValue | null } }) {
  const [value, setValue] = useState<AccessValue>({ mode: 'all', ids: [], projectIds: [] })
  seen.value = value
  return (
    <EntityAccessField
      name="test-access"
      value={value}
      onChange={setValue}
      entities={ENTITIES}
      limits={me.member?.entityIds ?? null}
      projects={projectChoice(me)}
    />
  )
}

function renderField(me = testMe('owner', { features: PROJECTS }), options = [VICTORIA, LEKKI]) {
  const seen: { value: AccessValue | null } = { value: null }
  renderWithMe(<Harness me={me} seen={seen} />, me, undefined, (qc) =>
    qc.setQueryData(orpc.projects.options.queryOptions({ input: { pageSize: 100 } }).queryKey, {
      items: options,
      page: 1,
      pageSize: 100,
      total: options.length,
    }),
  )
  return seen
}

describe('Team access field', () => {
  it('offers all companies, some companies or some projects, one kind at a time', async () => {
    const seen = renderField()
    expect(screen.getByRole('radio', { name: 'All companies' })).toBeChecked()

    await userEvent.click(screen.getByRole('radio', { name: 'Some projects' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Victoria Gardens Phase 2' }))

    expect(screen.queryByRole('checkbox', { name: ENTITIES[0]?.name })).not.toBeInTheDocument()
    expect(screen.getByText(/Elsewhere they'll see these projects' companies/)).toBeVisible()
    expect(seen.value && chosenAccess(seen.value)).toEqual({
      entityIds: null,
      projectIds: ['p-victoria'],
    })
  })

  it('clears the project limit when someone switches to companies', async () => {
    const seen = renderField()

    await userEvent.click(screen.getByRole('radio', { name: 'Some projects' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Lekki Pearl Court' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Some companies' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'Parkview Residences SPV Ltd' }))

    expect(seen.value && chosenAccess(seen.value)).toEqual({
      entityIds: ['e-parkview'],
      projectIds: null,
    })
  })

  it('hides Some projects without Projects', () => {
    renderField(testMe('owner'))

    expect(screen.getByRole('radio', { name: 'Some companies' })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: 'Some projects' })).not.toBeInTheDocument()
  })

  it('shows a granter limited to one project only that project, as fixed text', () => {
    const base = testMe('admin', { features: PROJECTS })
    const me = base.member
      ? {
          ...base,
          member: {
            ...base.member,
            entityIds: ['e-victoria'],
            projectIds: [VICTORIA.id, 'p-phase-3'],
            // An archived project stays in their own limit but can't be given.
            projects: [
              { id: VICTORIA.id, name: VICTORIA.name, archived: false },
              { id: 'p-phase-3', name: 'Victoria Gardens Phase 3', archived: true },
            ],
          },
        }
      : base

    renderField(me, [VICTORIA])

    expect(screen.getByText('Project access')).toBeVisible()
    expect(screen.getByText('Victoria Gardens Phase 2')).toBeVisible()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByText('All companies')).not.toBeInTheDocument()
  })
})
