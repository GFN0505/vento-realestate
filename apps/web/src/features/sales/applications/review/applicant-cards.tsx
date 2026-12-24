import {
  type ApplicationDetail,
  CONTACT_KIND_LABELS,
  countryName,
  idTypeExpires,
  KYC_ID_TYPE_LABELS,
} from '@vento/shared'
import { formatDate } from '@vento/ui/lib/format'
import { LockIcon } from 'lucide-react'
import { phoneText } from '@/features/contacts/contact-words'
import { pepText, sourceText } from '@/features/sales/kyc/kyc-words'
import { Fact, FactCard, Facts } from '../facts'
import { REVIEW_COPY } from './review-words'
import { ScanTiles } from './scan-tiles'

type Applicant = NonNullable<ApplicationDetail['applicant']>
type Kyc = NonNullable<ApplicationDetail['kyc']>

/** About you: who they are and how to reach them, as they typed it. */
export function AboutCard({ applicant: p }: { applicant: Applicant }) {
  const company = p.kind === 'company'
  return (
    <FactCard id="review-about" title="About them">
      <Facts>
        <Fact label="Applying as">{CONTACT_KIND_LABELS[p.kind]}</Fact>
        <Fact label={company ? 'Company' : 'Full name'}>{p.name}</Fact>
        <Fact label="Phone">
          <span className="tabular-nums">{phoneText(p.phone)}</span>
        </Fact>
        <Fact label="Email">{p.email}</Fact>
        <Fact label={company ? 'Country' : 'Lives in'}>{countryName(p.country)}</Fact>
        <Fact label={company ? 'Registered address' : 'Address'}>{p.address}</Fact>
        {company && <Fact label="RC number">{p.rcNumber}</Fact>}
        {company && <Fact label="Director">{p.directorName}</Fact>}
      </Facts>
    </FactCard>
  )
}

/** "Passport •••••3921 · expires 3 Mar 2030". */
function idText(k: Kyc): string {
  const id = `${KYC_ID_TYPE_LABELS[k.idType]} ${k.idMasked}`
  return k.idExpiresOn && idTypeExpires(k.idType)
    ? `${id} · expires ${formatDate(k.idExpiresOn)}`
    : id
}

type IdProps = { a: ApplicationDetail; kyc: Kyc }

/**
 * Their ID: masked, never the number (decision 0041), and the photo or CAC certificate as tiles
 * that download through a 5-minute link for people who may open scans.
 */
export function IdCard({ a, kyc }: IdProps) {
  return (
    <FactCard id="review-id" title={a.applicant?.kind === 'company' ? "Director's ID" : 'ID'}>
      <Facts>
        <Fact label="ID">
          <span className="tabular-nums">{idText(kyc)}</span>
        </Fact>
        {kyc.idIssuingCountry && <Fact label="Issued by">{countryName(kyc.idIssuingCountry)}</Fact>}
      </Facts>
      {a.files.length > 0 && <ScanTiles a={a} />}
    </FactCard>
  )
}

/** Work and funds, and public office: what the law asks, in the KYC sheet's words. */
export function FundsCard({ a, kyc }: IdProps) {
  const person = a.applicant?.kind !== 'company'
  return (
    <FactCard id="review-funds" title="Work, funds and public office">
      <Facts>
        {person && <Fact label="Occupation">{kyc.occupation}</Fact>}
        <Fact label="Source of funds">{sourceText(kyc) ?? 'Not asked'}</Fact>
        <Fact label="Public office">
          {kyc.pep ? (
            <span className="font-semibold text-status-amber-fg">
              Yes{kyc.pepNote ? `: ${kyc.pepNote}` : ''}
            </span>
          ) : (
            pepText(kyc.pep)
          )}
        </Fact>
      </Facts>
    </FactCard>
  )
}

/** Without Compliance view: the KYC part is someone else's to read. */
export function KycHiddenCard() {
  return (
    <FactCard id="review-id" title="ID and KYC">
      <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
        <LockIcon aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {REVIEW_COPY.kycHidden}
      </p>
    </FactCard>
  )
}
