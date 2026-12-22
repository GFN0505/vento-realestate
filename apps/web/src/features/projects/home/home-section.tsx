import { useEffectiveAccess } from '@/features/preview/use-effective-permissions'
import { BudgetPanel } from './budget-panel'
import { PmSection } from './pm-section'

/**
 * Projects' part of Home: the project manager's queue and panels, or for owners, admins and
 * viewers with BoQ and budget, *Budget variance* (home-kpis' showsProjectsSection decides who).
 */
export function ProjectsHomeSection() {
  const { roleKey } = useEffectiveAccess()
  return roleKey === 'project_manager' ? <PmSection /> : <BudgetPanel />
}
