import {
  MAX_REGISTER_ROWS,
  REGISTER_CELL_LIMITS,
  REGISTER_FIELD_GROUP,
  REGISTER_FIELD_GROUPS,
  REGISTER_FIELD_LABELS,
  REGISTER_FIELD_SYNONYMS,
  REGISTER_FIELDS,
  REGISTER_GROUP_LABELS,
  type RegisterField,
  registerMappingProblem,
  suggestRegisterField,
} from '@vento/shared'
import type { ImportFields } from '@/features/import/import-fields'

/*
 * Example rows for the template: a sold unit with paid to date, and one still unsold. Fictional
 * people and figures; no ID numbers.
 */
const EXAMPLES: readonly Partial<Record<RegisterField, string>>[] = [
  {
    unitNumber: 'A-01',
    unitType: 'Terrace 4-bed',
    sizeSqm: '220',
    buyerName: 'Ngozi Okafor',
    phone: '0803 000 0001',
    email: 'ngozi.okafor@example.com',
    country: 'Nigeria',
    contractPrice: '85m',
    currency: 'NGN',
    subscribedOn: '15/03/2025',
    deposit: '30%',
    months: '24',
    firstDueOn: '15/04/2025',
    allocatedOn: '15/04/2025',
    paidToDate: '40m',
    paidAsAt: '31/10/2026',
  },
  { unitNumber: 'A-02', unitType: 'Terrace 4-bed', sizeSqm: '220' },
]
const TEMPLATE_ROWS = EXAMPLES.map((row) => REGISTER_FIELDS.map((f) => row[f] ?? ''))

/**
 * The sales register's fields for the shared import steps (plan §6): grouped Unit · Buyer · Sale
 * · Paid to date, exact heading matches only, and the Paid to date group locked with its reason
 * when this person can't bring it (the server refuses it too).
 */
export function registerFields(paidLock?: string): ImportFields<RegisterField> {
  return {
    order: REGISTER_FIELDS,
    labels: REGISTER_FIELD_LABELS,
    synonyms: REGISTER_FIELD_SYNONYMS,
    limits: REGISTER_CELL_LIMITS,
    maxRows: MAX_REGISTER_ROWS,
    mappingProblem: (mapping) =>
      registerMappingProblem(mapping, { paidAllowed: paidLock === undefined })?.message ?? null,
    suggest: suggestRegisterField,
    groups: REGISTER_FIELD_GROUPS.map((group) => ({
      label: REGISTER_GROUP_LABELS[group],
      fields: REGISTER_FIELDS.filter((f) => REGISTER_FIELD_GROUP[f] === group),
      ...(group === 'paid' && paidLock && { locked: paidLock }),
    })),
    template: { fileName: 'sales-register-template.csv', rows: TEMPLATE_ROWS },
  }
}
