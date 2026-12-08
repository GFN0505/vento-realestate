import { countryName, type KycDetail } from '@vento/shared'
import { CircleAlertIcon, CircleCheckIcon, FlagIcon, PencilIcon, PlusIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { StatusBadge } from '@/components/status-badge'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { KycFileTile } from './kyc-file-tile'
import {
  decisionLine,
  idLine,
  KYC_COPY,
  kycBadge,
  missingLine,
  NO_OTHER_VERIFIER_LINE,
  OUTLINE_BADGE,
  pepText,
  sourceText,
} from './kyc-words'

type Props = {
  kyc: KycDetail
  company: boolean
  /** Each is null when the viewer can't take it. */
  onEdit: (() => void) | null
  onVerify: (() => void) | null
  onFlag: (() => void) | null
  onView: ((fileId: string) => void) | null
  opening: string | null
  onIntent?: () => void
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 py-2 text-[13px] sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-medium wrap-anywhere sm:text-right">{children}</dd>
    </div>
  )
}

/**
 * The KYC card (board BuyerProfile, manual path): status, the masked ID ("•••••3921", never
 * more), the scan, address, occupation, source of funds and PEP, then the decision. **Add KYC**
 * or **Edit KYC**, **Verify KYC** and **Flag** follow the server's `can`; a refused Verify stays
 * in place, off, with the server's reason under it.
 */
export function KycCard({
  kyc: k,
  company,
  onEdit,
  onVerify,
  onFlag,
  onView,
  opening,
  onIntent,
}: Props) {
  const badge = kycBadge(k.status, k.idExpired)
  const id = idLine(k)
  const decision = decisionLine(k.decision)
  const decidable = k.status === 'pending' || k.status === 'flagged'
  const empty = k.status === 'not_collected' && !id && !k.idScan && !k.occupation
  return (
    <section
      aria-labelledby="kyc-title"
      className="flex flex-col gap-3 rounded-[10px] border bg-card p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 id="kyc-title" className="font-heading font-semibold text-[15px]">
            {KYC_COPY.title}
          </h2>
          <StatusBadge tone={badge.tone} className={cn(badge.outline && OUTLINE_BADGE)}>
            {badge.label}
          </StatusBadge>
        </div>
        {onEdit && !empty && (
          <Button
            variant="outline"
            size="sm"
            onClick={onEdit}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className="max-md:h-11"
          >
            <PencilIcon aria-hidden />
            Edit KYC
          </Button>
        )}
      </div>
      {empty ? (
        <p className="text-[13px] text-muted-foreground">{KYC_COPY.notCollected}</p>
      ) : (
        <dl className="flex flex-col divide-y">
          {company && k.directorName && <Row label="Director">{k.directorName}</Row>}
          {id && (
            <Row label={company ? "Director's ID" : 'ID'}>
              <span className={cn('tabular-nums', k.idExpired && 'text-destructive')}>{id}</span>
            </Row>
          )}
          {k.idType === 'passport' && k.idIssuingCountry && (
            <Row label="Issued by">{countryName(k.idIssuingCountry)}</Row>
          )}
          {k.address && <Row label={company ? 'Registered address' : 'Address'}>{k.address}</Row>}
          {!company && k.occupation && <Row label="Occupation">{k.occupation}</Row>}
          {k.sourceOfFunds && <Row label="Source of funds">{sourceText(k)}</Row>}
          {k.pep !== null && (
            <Row label="Public office">
              {pepText(k.pep)}
              {k.pep && k.pepNote && (
                <span className="block font-normal text-muted-foreground">{k.pepNote}</span>
              )}
            </Row>
          )}
        </dl>
      )}
      {(k.idScan || k.cacCertificate) && (
        <div className="flex flex-col gap-2">
          {[k.idScan, k.cacCertificate].map(
            (file) =>
              file && (
                <KycFileTile
                  key={file.fileId}
                  file={file}
                  onView={onView && (() => onView(file.fileId))}
                  opening={opening === file.fileId}
                />
              ),
          )}
        </div>
      )}
      {decision && k.decision && (
        <div
          className={cn(
            'flex gap-2 rounded-lg border px-3 py-2.5 text-[13px]',
            k.decision.outcome === 'verified'
              ? 'border-status-emerald-border bg-status-emerald-bg text-status-emerald-fg'
              : 'border-status-rose-border bg-status-rose-bg text-status-rose-fg',
          )}
        >
          {k.decision.outcome === 'verified' ? (
            <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          ) : (
            <FlagIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          )}
          <p className="flex flex-col gap-0.5">
            <span className="font-semibold">{decision}</span>
            {k.decision.note && <span>{k.decision.note}</span>}
            {k.decision.noOtherVerifier && <span>{NO_OTHER_VERIFIER_LINE}</span>}
          </p>
        </div>
      )}
      {k.missing.length > 0 && !empty && (
        <p className="flex gap-2 rounded-lg border border-status-amber-border bg-status-amber-bg px-3 py-2.5 text-[13px] text-status-amber-fg">
          <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
          {missingLine(k.missing)}
        </p>
      )}
      <Actions
        kyc={k}
        decidable={decidable}
        empty={empty}
        onEdit={onEdit}
        onVerify={onVerify}
        onFlag={onFlag}
        onIntent={onIntent}
      />
    </section>
  )
}

function Actions({
  kyc: k,
  decidable,
  empty,
  onEdit,
  onVerify,
  onFlag,
  onIntent,
}: Pick<Props, 'kyc' | 'onEdit' | 'onVerify' | 'onFlag' | 'onIntent'> & {
  decidable: boolean
  empty: boolean
}) {
  const refusal = k.refusals.verify
  const showVerify = decidable && (onVerify !== null || refusal !== undefined)
  if (!showVerify && !onFlag && !(empty && onEdit)) return null
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <div className="flex flex-wrap gap-2">
        {empty && onEdit && (
          <Button
            onClick={onEdit}
            onPointerEnter={onIntent}
            onFocus={onIntent}
            className="max-md:h-11"
          >
            <PlusIcon aria-hidden />
            Add KYC
          </Button>
        )}
        {showVerify && (
          <Button
            onClick={onVerify ?? undefined}
            disabled={!onVerify}
            aria-describedby={refusal ? 'kyc-verify-refusal' : undefined}
            className="max-md:h-11"
          >
            <CircleCheckIcon aria-hidden />
            Verify KYC
          </Button>
        )}
        {onFlag && (
          <Button variant="outline" onClick={onFlag} className="max-md:h-11">
            <FlagIcon aria-hidden />
            Flag
          </Button>
        )}
      </div>
      {showVerify && refusal && (
        <p id="kyc-verify-refusal" className="text-[13px] text-muted-foreground">
          {refusal}
        </p>
      )}
    </div>
  )
}
