import { supportDetails, whatsNew } from '../about'
import { withParts } from './parts'

// about_vento_real_estate (spec "How it works" 7): What's new from the changelog, and how to
// reach support. Plan, price and billing questions go to support; no price is ever given.

export const aboutVentoRealEstate = withParts({
  name: 'about_vento_real_estate',
  description:
    'About the product itself: what changed recently, and how to contact the Vento Real Estate team (also for plans, prices and billing, which Ask never answers).',
  fields: {},
  parts: {
    whats_new: {
      says: 'the latest changes to Vento Real Estate, newest first',
      feature: null,
      can: () => true,
      async run() {
        return { whats_new: whatsNew() }
      },
    },
    support: {
      says: 'how to contact the Vento Real Estate team',
      feature: null,
      can: () => true,
      async run() {
        const s = supportDetails()
        return s.say ? { contact: s.say } : { email: s.email, phone: s.phone, whatsapp: s.whatsapp }
      },
    },
  },
})
