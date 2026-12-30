import type { ChecklistItemKey } from '@vento/shared'

type Copy = { label: string; open: string; short: string }

/** Each item's words (spec "Setup checklist"); the server sends done and its detail. */
export const CHECKLIST_COPY: Record<ChecklistItemKey, Copy> = {
  organization: { label: 'Create your organization', open: '', short: 'Organization' },
  first_entity: {
    label: 'Add your first company',
    open: 'The company that holds your first project',
    short: 'first company',
  },
  other_companies: {
    label: 'Add your other companies (SPVs)',
    open: 'Most estates sit in their own company. Add each SPV you run.',
    short: 'other companies',
  },
  two_step: {
    label: 'Turn on two-step sign-in',
    open: 'A code from your phone at each sign-in',
    short: 'two-step sign-in',
  },
  invite_team: {
    label: 'Invite your team',
    open: 'Bring in finance, sales and site staff',
    short: 'team invited',
  },
  first_project: {
    label: 'Create your first project',
    open: 'Name it and where it is; add dates and phases when you have them',
    short: 'first project',
  },
  // Sales slice 1: the row names the item's project ("Add units to {project}", unitsLabel).
  first_units: {
    label: 'Add units',
    open: 'Plots, houses, flats or shops, each with a price',
    short: 'units added',
  },
  // Finance slice 3: the row names the company still to start (item.entity, booksLabel).
  start_books: {
    label: 'Start your books',
    open: 'Set the start date and opening balances, and Vento Real Estate posts everything after',
    short: 'books started',
  },
  // Finance slice 11: the row names the company still to connect (item.entity, paystackLabel) and
  // links to its connect sheet on Settings → Integrations.
  connect_paystack: {
    label: 'Connect Paystack',
    open: 'Buyers get their own account for transfers, matched to them',
    short: 'Paystack connected',
  },
}

/** "Add units to Victoria Gardens Phase 2", once the item names its project. */
export const unitsLabel = (project: { name: string } | undefined) =>
  project ? `Add units to ${project.name}` : CHECKLIST_COPY.first_units.label

/** "Start your books for Victoria Gardens Dev. Ltd", once the item names its company. */
export const booksLabel = (entity: { name: string } | undefined) =>
  entity ? `Start your books for ${entity.name}` : CHECKLIST_COPY.start_books.label

/** "Connect Paystack for Victoria Gardens Dev. Ltd", once the item names its company. */
export const paystackLabel = (entity: { name: string } | undefined) =>
  entity ? `Connect Paystack for ${entity.name}` : CHECKLIST_COPY.connect_paystack.label

export const ALL_DONE_LINE = "You're set up. New steps appear here as you add projects and sales."
