import { type RenderedEmail, renderEmail } from './layout'

/**
 * To whoever sent an application link when the form refused 10 submits on it and locked it (Sales
 * slice 4 plan §4, spec "Abuse protection"). Never anything the applicant typed: the reference,
 * the project and what to do next only.
 */
export function applicationLinkLockedEmail(p: {
  senderName: string
  organizationName: string
  /** "APP-0031". */
  reference: string
  projectName: string
  sentOn: string
  url: string
}): RenderedEmail {
  const subject = `Vento Real Estate: application link ${p.reference} was locked`
  return renderEmail(subject, 'An application link was locked', [
    {
      kind: 'p',
      text: `Hi ${p.senderName}, the application link ${p.reference} you sent on ${p.sentOn} for ${p.projectName} was locked after 10 tries the form couldn't accept. Nothing anyone typed was saved.`,
    },
    {
      kind: 'p',
      text: 'If the person still wants to apply, check they have their ID ready and send them a new link. If you don’t know who was trying, leave it locked.',
    },
    { kind: 'button', label: 'Open the application', url: p.url },
    {
      kind: 'small',
      text: `You're getting this because you sent this link in ${p.organizationName}.`,
    },
  ])
}
