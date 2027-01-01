import type { EffectiveAccess } from '@/features/preview/use-effective-permissions'
import { can } from '@/lib/permissions'

/*
 * Who sees the bank statement screens (Finance slice 14 plan §6): `finance.bank_import` and
 * company money, so never a member limited to projects. Importing and matching are Finance
 * create; a bank item or a clearing journal also needs Accounting create and `finance.ledger`.
 * The server checks all of it again. A leaf the route guards read: no copy, no other import.
 */

type Access = Pick<EffectiveAccess, 'features' | 'permissions' | 'projectLimited'>

export const seesStatements = (a: Access) =>
  a.features.has('finance.bank_import') && a.projectLimited !== true

export const importsStatements = (a: Access) =>
  seesStatements(a) && can(a.permissions, 'finance', 'create')

/** Record bank item and Clear with a journal (spec line 172; decision 0095). */
export const recordsBankItems = (a: Access) =>
  a.features.has('finance.ledger') && can(a.permissions, 'accounting', 'create')
