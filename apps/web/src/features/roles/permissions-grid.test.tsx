import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  actionsOfModule,
  DEFAULT_ROLES,
  defaultPermissions,
  defaultRole,
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  type PermissionSet,
} from '@vento/shared'
import { testCustomRole } from '@vento/ui/test/me'
import { TooltipProvider } from '@vento/ui/ui/tooltip'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { ACTION_LABELS, moduleTitle } from './module-lines'
import { PermissionsGrid } from './permissions-grid'
import { useRoleDraft } from './use-role-draft'

function readOnly(permissions: PermissionSet) {
  return render(
    <TooltipProvider>
      <PermissionsGrid
        roleName="Role"
        permissions={permissions}
        saved={permissions}
        onToggle={null}
        ceiling={null}
      />
    </TooltipProvider>,
  )
}

function Editable({ ceiling }: { ceiling: PermissionSet }) {
  const role = testCustomRole()
  const draft = useRoleDraft(role)
  const [saved] = useState(role.permissions)
  return (
    <TooltipProvider>
      <PermissionsGrid
        roleName={role.name}
        permissions={draft.draft.permissions}
        saved={saved}
        onToggle={draft.toggle}
        ceiling={ceiling}
      />
    </TooltipProvider>
  )
}

describe('PermissionsGrid', () => {
  it.each(DEFAULT_ROLES.map((r) => [r.name, r] as const))(
    'shows exactly what %s can do, cell for cell',
    (_name, role) => {
      const permissions = defaultPermissions(role)
      readOnly(permissions)
      for (const module of PERMISSION_MODULES) {
        const title = moduleTitle(module).replace(/[()]/g, '\\$&')
        const row = screen.getByRole('rowheader', { name: new RegExp(`^${title}`) })
          .parentElement as HTMLElement
        const cells = within(row).getAllByRole('cell')
        PERMISSION_ACTIONS.forEach((action, i) => {
          const offered = actionsOfModule(module).includes(action)
          const allowed = permissions[module].includes(action) ? 'Allowed' : 'Not allowed'
          if (offered) expect(cells[i]).toHaveTextContent(allowed)
          // Not offered: the muted dot only, nothing to tick or read out.
          else expect(cells[i]?.textContent).toBe('')
        })
      }
    },
  )

  it('renders no inputs for a read-only role', () => {
    readOnly(defaultPermissions(defaultRole('sales')))
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0)
  })

  it('names each box and ticks View with any action, from the keyboard', async () => {
    render(<Editable ceiling={defaultPermissions(defaultRole('owner'))} />)
    const create = screen.getByRole('checkbox', { name: 'Documents & contracts: Create' })
    create.focus()
    await userEvent.keyboard(' ')
    expect(create).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Documents & contracts: View' })).toBeChecked()

    const salesView = screen.getByRole('checkbox', { name: 'Sales & CRM: View' })
    await userEvent.click(salesView)
    expect(salesView).not.toBeChecked()
  })

  it('locks the boxes the editor lacks', () => {
    render(<Editable ceiling={defaultPermissions(defaultRole('project_manager'))} />)
    expect(screen.getByRole('checkbox', { name: 'Finance: Edit' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    expect(screen.getByRole('checkbox', { name: 'Finance: Edit' })).toHaveAccessibleDescription(
      'You can only give access you have yourself.',
    )
    expect(screen.getByRole('checkbox', { name: 'Projects & construction: Edit' })).toBeEnabled()
    expect(screen.getByText(/Boxes with a lock/)).toBeInTheDocument()
  })

  it('moves between boxes with the arrow keys', async () => {
    render(<Editable ceiling={defaultPermissions(defaultRole('owner'))} />)
    screen.getByRole('checkbox', { name: 'Land & title: View' }).focus()
    await userEvent.keyboard('{ArrowRight}')
    expect(screen.getByRole('checkbox', { name: 'Land & title: Create' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('checkbox', { name: 'Projects & construction: Create' })).toHaveFocus()
  })

  it('labels each column', () => {
    readOnly(defaultPermissions(defaultRole('viewer')))
    for (const action of PERMISSION_ACTIONS) {
      expect(
        screen.getByRole('columnheader', { name: new RegExp(ACTION_LABELS[action]) }),
      ).toBeInTheDocument()
    }
  })

  it('offers AI only its View box, named Ask, and steps over the rest', async () => {
    render(<Editable ceiling={defaultPermissions(defaultRole('owner'))} />)
    expect(
      screen.getByRole('rowheader', {
        name: /^Ask \(AI\)\s?Allows asking questions about your business$/,
      }),
    ).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'AI: Ask' })).toBeInTheDocument()
    expect(
      screen.queryByRole('checkbox', { name: /^AI: (Create|Edit|Delete|Export|Approve)/ }),
    ).toBeNull()
    screen.getByRole('checkbox', { name: 'Executive analytics: Create' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByRole('checkbox', { name: 'Settings: Create' })).toHaveFocus()
  })
})
