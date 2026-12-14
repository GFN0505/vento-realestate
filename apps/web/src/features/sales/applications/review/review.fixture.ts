import type { ApplicationDetail, ApplicationMatch } from '@vento/shared'

/** Adaeze Okonkwo's application, waiting for review, as `applications.get` returns it. */
export function waitingApplication(over: Partial<ApplicationDetail> = {}): ApplicationDetail {
  return {
    id: '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a01',
    number: 'APP-0031',
    status: 'submitted',
    version: 2,
    project: { id: '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a02', name: 'Victoria Gardens Phase 2' },
    entityId: '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a03',
    sentAt: '2026-12-02T09:00:00.000Z',
    sentByName: 'Grace Umeh',
    expiresAt: '2026-12-16T09:00:00.000Z',
    prospect: { name: 'Adaeze', phone: null },
    submittedAt: '2026-12-09T20:14:00.000Z',
    decision: null,
    withdrawn: null,
    replaces: null,
    replacedBy: null,
    contactId: null,
    applicant: {
      kind: 'individual',
      name: 'Adaeze Okonkwo',
      phone: '+447700900123',
      email: 'adaeze@example.com',
      country: 'GB',
      address: '14 Admiralty Way, Lekki Phase 1, Lagos',
      rcNumber: null,
      directorName: null,
    },
    kyc: {
      idType: 'passport',
      idIssuingCountry: 'NG',
      idMasked: '•••••3921',
      idExpiresOn: '2030-03-03',
      occupation: 'Architect',
      sourceOfFunds: 'employment',
      sourceOfFundsNote: null,
      pep: false,
      pepNote: null,
    },
    kycHidden: false,
    files: [{ kind: 'id_scan' }],
    answers: {
      v: 1,
      nextOfKin: { name: 'Obi Okonkwo', relationship: 'Brother', phone: '+2348031234567' },
      jointApplicant: {
        name: 'Chuka Okonkwo',
        relationship: 'Husband',
        phone: null,
        email: null,
      },
    },
    interest: {
      unit: { id: '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a04', number: 'A-14' },
      unitType: null,
      plan: { id: '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a05', name: '24 months' },
      label: 'A-14 · 24 months',
      sellable: true,
    },
    form: {
      version: 1,
      questions: {
        nextOfKin: true,
        employer: false,
        preferredContact: false,
        heardFrom: false,
        jointApplicant: true,
      },
      intro: null,
      declaration: 'I confirm that the details in this application are true.',
      isDefaultDeclaration: false,
    },
    declaration: { name: 'Adaeze Okonkwo', declaredAt: '2026-12-09T20:14:00.000Z' },
    matches: [],
    refusals: 0,
    erasedAt: null,
    erasedReason: null,
    can: { accept: true, decline: true, resend: false, withdraw: false, scan: true },
    ...over,
  }
}

/** Chidi Eze, a buyer the application's phone (and maybe ID) matches. */
export function chidi(over: Partial<ApplicationMatch> = {}): ApplicationMatch {
  return {
    id: '0193a0b2-7c4d-7e8f-9a0b-1c2d3e4f5a06',
    name: 'Chidi Eze',
    kind: 'individual',
    matchedOn: ['phone'],
    roles: ['buyer'],
    buyerSince: '2026-10-12T09:00:00.000Z',
    buyerArchived: false,
    canOpen: true,
    canCreateAnyway: true,
    ...over,
  }
}
