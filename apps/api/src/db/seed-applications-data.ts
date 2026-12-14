// The golden thread's application form (Sales slice 4 plan §10). Fictional people only.

export const APPLICATION_PROJECT = 'Victoria Gardens Phase 2'
export const APPLICATION_COMPANY = 'Victoria Gardens Dev. Ltd'

/** Victoria Gardens Dev. Ltd asks next of kin and how they heard about us. */
export const APPLICATION_OPTIONS_SEED = {
  questions: {
    nextOfKin: true,
    employer: false,
    preferredContact: false,
    heardFrom: true,
    jointApplicant: false,
  },
  intro:
    'Thank you for your interest in Victoria Gardens. Fill this in and our sales team will call you within two working days. SPECIMEN',
  declaration:
    'I confirm that the details in this application are true and complete. I understand that Victoria Gardens Dev. Ltd will use them to verify my identity and to consider my application, and that this application does not reserve a home or bind either party to a sale. SPECIMEN',
}

/** Sent today and not yet opened. */
export const SENT_SEED = { name: 'Tolu Adebayo', phone: '+2348031234567' }

/** Sent 20 days ago; the sweep has moved it to expired. */
export const EXPIRED_SEED = { name: 'Seyi Martins', phone: '+2348057654321', daysAgo: 20 }
