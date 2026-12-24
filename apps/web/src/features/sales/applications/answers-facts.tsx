import { type ApplicationAnswers, HEARD_FROM_LABELS, PREFERRED_CONTACT_LABELS } from '@vento/shared'
import { StatusBadge } from '@vento/ui/components/status-badge'
import { phoneText } from '@/features/contacts/contact-words'
import { Fact, Facts } from './facts'

/** Whether the applicant answered any of the company's optional questions. */
export function hasAnswers(a: ApplicationAnswers | null): a is ApplicationAnswers {
  return Boolean(
    a && (a.nextOfKin || a.employer || a.preferredContact || a.heardFrom || a.jointApplicant),
  )
}

const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ')

/**
 * The company's optional questions as answered (plan §8 "More about you"): next of kin,
 * employer, preferred contact, how they heard about us, and the joint applicant, marked "For
 * information only" (never a contact, buyer or KYC).
 */
export function AnswersFacts({ answers: a }: { answers: ApplicationAnswers }) {
  const joint = a.jointApplicant
  return (
    <Facts>
      {a.nextOfKin && (
        <Fact label="Next of kin">
          {join(a.nextOfKin.name, a.nextOfKin.relationship, phoneText(a.nextOfKin.phone))}
        </Fact>
      )}
      {a.employer && <Fact label="Employer">{join(a.employer.name, a.employer.address)}</Fact>}
      {a.preferredContact && (
        <Fact label="Preferred contact">{PREFERRED_CONTACT_LABELS[a.preferredContact]}</Fact>
      )}
      {a.heardFrom && (
        <Fact label="Heard about us">
          {join(HEARD_FROM_LABELS[a.heardFrom.source], a.heardFrom.note)}
        </Fact>
      )}
      {joint && (
        <Fact label="Joint applicant">
          <span className="flex flex-col gap-1 sm:items-end">
            <span>
              {join(joint.name, joint.relationship, phoneText(joint.phone ?? null), joint.email)}
            </span>
            <StatusBadge tone="slate">For information only</StatusBadge>
          </span>
        </Fact>
      )}
    </Facts>
  )
}
