import type { ApplicationDetail } from '@vento/shared'
import { DeclarationCard, InterestCard, MoreCard } from './answer-cards'
import { AboutCard, FundsCard, IdCard, KycHiddenCard } from './applicant-cards'

/**
 * What they told us, in the form's order: about them, their ID, work and funds with public
 * office (KYC, with Compliance view), the company's questions, their interest and the
 * declaration. Before they submit, and once erased, only the interest the link named is left.
 */
export function ApplicantCards({ a }: { a: ApplicationDetail }) {
  const p = a.erasedAt ? null : a.applicant
  return (
    <>
      {p && <AboutCard applicant={p} />}
      {p && a.kyc && <IdCard a={a} kyc={a.kyc} />}
      {p && a.kyc && <FundsCard a={a} kyc={a.kyc} />}
      {p && a.kycHidden && <KycHiddenCard />}
      {p && <MoreCard a={a} />}
      {(p || a.interest) && <InterestCard a={a} />}
      {p && <DeclarationCard a={a} />}
    </>
  )
}
