import { PAYSTACK_PAUSED_WORDS } from '@vento/shared'
import { type RenderedEmail, renderEmail } from './layout'

/**
 * To a company's owners when Vento Real Estate's console stops or starts Paystack for it (three
 * ways to get paid, plan §9a; B6), with the words staff chose for customers. Never the internal
 * reason, and never who on Vento Real Estate's staff did it.
 */
export function paystackPausedEmail(p: {
  companyName: string
  organizationName: string
  /** The words staff chose for the company. */
  message: string
  started: boolean
  /** Started again while all Paystack is still off for everyone. */
  stillOffForEveryone?: boolean
  at: string
  on: string
  url: string
}): RenderedEmail {
  const subject = p.started
    ? `${p.organizationName}: Paystack is back on for ${p.companyName}`
    : `${p.organizationName}: Vento Real Estate paused Paystack for ${p.companyName}`
  const heading = p.started ? 'Paystack is back on' : 'Paystack is paused'
  const what = p.started
    ? `Vento Real Estate turned Paystack back on for ${p.companyName} at ${p.at} on ${p.on}.`
    : `Vento Real Estate paused card payments and buyers' own accounts through Paystack for ${p.companyName} at ${p.at} on ${p.on}.`
  const next = p.started
    ? p.stillOffForEveryone
      ? 'All Paystack is still off for everyone for now, so card payments start again once Vento Real Estate turns it back on.'
      : "Card payments and buyers' own accounts through Paystack start again."
    : PAYSTACK_PAUSED_WORDS.stillWorks
  return renderEmail(subject, heading, [
    { kind: 'p', text: what },
    { kind: 'p', text: p.message },
    { kind: 'p', text: next },
    { kind: 'button', label: 'Open integrations', url: p.url },
    {
      kind: 'small',
      text: `You're getting this because you're an owner of ${p.organizationName}.`,
    },
  ])
}
