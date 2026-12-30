import { type PaystackCompanyCard, SECRET_KEY_MESSAGE, SECRET_KEY_PATTERN } from '@vento/shared'
import { PasswordInput } from '@vento/ui/components/auth/password-input'
import { NativeSelect } from '@vento/ui/components/native-select'
import { describedBy, LabeledField } from '@/features/sales/form-parts'
import { INTEGRATIONS_COPY, noBankText } from './integrations-words'
import type { ConnectProblems } from './use-connect'

type Props = {
  id: string
  company: string
  secretKey: string
  onKey: (key: string) => void
  settlement: string
  onSettlement: (id: string) => void
  options: PaystackCompanyCard['settlementOptions']
  /** Enter in the key field: **Test connection** (there is no form to submit). */
  onEnter: () => void
  problems: ConnectProblems
  onProblem: (field: 'key', message: string | undefined) => void
  disabled: boolean
}

/**
 * *Secret key* (shown or hidden, pasted; never saved by the browser or a password manager) and
 * *Settles to* (the company's live naira bank accounts). A key's shape is checked on blur, once
 * something is typed; Paystack checks the rest on **Test connection**. The key is a text field
 * masked by the browser, outside any form, so no browser offers to save it as a password.
 * With no naira account the footer offers **Add bank account** instead.
 */
export function ConnectFields(p: Props) {
  const keyId = `${p.id}-key`
  const settlementId = `${p.id}-settlement`
  return (
    <>
      <LabeledField
        id={keyId}
        label="Secret key"
        hint={INTEGRATIONS_COPY.keyHelp}
        error={p.problems.key}
      >
        <PasswordInput
          secret
          id={keyId}
          name="paystack-secret-key"
          autoComplete="off"
          data-1p-ignore
          data-lpignore="true"
          data-form-type="other"
          toggleNoun="key"
          placeholder="sk_live_…"
          value={p.secretKey}
          disabled={p.disabled}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            p.onEnter()
          }}
          onChange={(e) => {
            p.onKey(e.target.value)
            if (p.problems.key) p.onProblem('key', undefined)
          }}
          onBlur={(e) => {
            const v = e.target.value.trim()
            if (v && !SECRET_KEY_PATTERN.test(v)) p.onProblem('key', SECRET_KEY_MESSAGE)
          }}
          {...describedBy(keyId, p.problems.key, true)}
        />
      </LabeledField>
      {p.options.length === 0 ? (
        <div className="flex flex-col gap-1 rounded-[10px] border px-3.5 py-3 text-[13px]">
          <p className="font-semibold">Settles to</p>
          <p className="text-muted-foreground">{noBankText(p.company)}</p>
        </div>
      ) : (
        <LabeledField
          id={settlementId}
          label="Settles to"
          hint="Where Paystack pays out the money buyers pay."
          error={p.problems.settlement}
        >
          <NativeSelect
            id={settlementId}
            name="settlement-account"
            value={p.settlement}
            disabled={p.disabled}
            onChange={(e) => p.onSettlement(e.target.value)}
            {...describedBy(settlementId, p.problems.settlement, true)}
          >
            {p.settlement === '' && (
              <option value="" disabled>
                Choose an account
              </option>
            )}
            {p.options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </LabeledField>
      )}
    </>
  )
}
