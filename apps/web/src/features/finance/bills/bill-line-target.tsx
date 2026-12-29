import {
  PHASE_LABELS,
  PROJECT_COST_ROLE_LABELS,
  PROJECT_COST_ROLES,
  type ProjectCostRole,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { Button } from '@vento/ui/ui/button'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import type { FormLine } from './bill-values'
import {
  accountNeedsProject,
  useBillAccounts,
  useCompanyProjects,
  useProjectPhases,
} from './use-bill-lookups'

type Props = {
  at: string
  entityId: string
  line: FormLine
  problem: (field: string) => string | undefined
  onLine: (patch: Partial<FormLine>) => void
}

function ProjectSelect({
  at,
  entityId,
  line,
  problem,
  onLine,
  optional,
}: Props & { optional?: boolean }) {
  const projects = useCompanyProjects(entityId, true)
  const error = problem('projectId')
  return (
    <LabeledField
      id={`${at}-projectId`}
      label={optional ? 'Project (if any)' : 'Project'}
      error={error}
    >
      <NativeSelect
        id={`${at}-projectId`}
        name="projectId"
        value={line.projectId}
        disabled={projects.isPending}
        onChange={(e) => onLine({ projectId: e.target.value, phaseId: '' })}
        {...describedBy(`${at}-projectId`, error)}
      >
        <option value="">
          {projects.isPending ? 'Loading projects…' : optional ? 'No project' : 'Choose a project'}
        </option>
        {(projects.data?.items ?? []).map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </NativeSelect>
    </LabeledField>
  )
}

/** A project cost: project, phase and what it is (construction by default). */
export function ProjectTarget(props: Props) {
  const { at, line, problem, onLine } = props
  const { phases, pending } = useProjectPhases(line.projectId)
  return (
    <div className="grid gap-3 md:grid-cols-3">
      <ProjectSelect {...props} />
      <LabeledField id={`${at}-phaseId`} label="Phase" error={problem('phaseId')}>
        <NativeSelect
          id={`${at}-phaseId`}
          name="phaseId"
          value={line.phaseId}
          disabled={line.projectId === '' || pending}
          onChange={(e) => onLine({ phaseId: e.target.value })}
          {...describedBy(`${at}-phaseId`, problem('phaseId'))}
        >
          <option value="">{line.projectId ? 'Choose a phase' : 'Pick the project first'}</option>
          {phases.map((ph) => (
            <option key={ph.id} value={ph.id}>
              {PHASE_LABELS[ph.phase]}
            </option>
          ))}
        </NativeSelect>
      </LabeledField>
      <LabeledField id={`${at}-costRole`} label="What it is" error={problem('costRole')}>
        <NativeSelect
          id={`${at}-costRole`}
          name="costRole"
          value={line.costRole}
          onChange={(e) => onLine({ costRole: e.target.value as ProjectCostRole })}
        >
          {PROJECT_COST_ROLES.map((r) => (
            <option key={r} value={r}>
              {PROJECT_COST_ROLE_LABELS[r]}
            </option>
          ))}
        </NativeSelect>
      </LabeledField>
    </div>
  )
}

/** An account the bill can post to in the company, with a project when the account needs one. */
export function AccountTarget(props: Props) {
  const { at, entityId, line, problem, onLine } = props
  const accounts = useBillAccounts(entityId, true)
  const picked = accounts.items.find((a) => a.id === line.accountId)
  const error = problem('accountId')
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <LabeledField id={`${at}-accountId`} label="Account" error={error}>
        <NativeSelect
          id={`${at}-accountId`}
          name="accountId"
          value={line.accountId}
          disabled={accounts.pending}
          onChange={(e) => onLine({ accountId: e.target.value })}
          {...describedBy(`${at}-accountId`, error)}
        >
          <option value="">{accounts.pending ? 'Loading accounts…' : 'Choose an account'}</option>
          {accounts.items.map((a) => (
            <option key={a.id} value={a.id}>
              {a.code} {a.name}
            </option>
          ))}
        </NativeSelect>
        {accounts.error && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={accounts.retry}
            className="mt-1 w-fit max-md:h-11"
          >
            Accounts couldn't load · Try again
          </Button>
        )}
      </LabeledField>
      <ProjectSelect {...props} optional={!picked || !accountNeedsProject(picked)} />
    </div>
  )
}
