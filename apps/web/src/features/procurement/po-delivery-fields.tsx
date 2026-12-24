import {
  PAYMENT_TERMS_MAX,
  type ProjectDetail,
  SITE_CONTACT_NAME_MAX,
  SITE_CONTACT_PHONE_MAX,
} from '@vento/shared'
import { NativeSelect } from '@vento/ui/components/native-select'
import { todayInLagos } from '@vento/ui/lib/format'
import { Field, FieldError, FieldLabel } from '@vento/ui/ui/field'
import { Input } from '@vento/ui/ui/input'
import type { PoProblems } from './po-input'
import type { PoDefaults, PoForm } from './po-values'

type Props = {
  id: string
  project: ProjectDetail
  form: PoForm
  defaults: PoDefaults
  problems: PoProblems
  /** The server's refusal of the date ("on or after today"). */
  dateRefused: string | undefined
  set: (patch: Partial<PoForm>) => void
}

/**
 * Deliver to (the project, an area, the site contact: pre-filled with the last ones used on the
 * project), deliver by (today or later) and payment terms (the vendor's default).
 */
export function PoDeliveryFields({
  id,
  project,
  form,
  defaults,
  problems,
  dateRefused,
  set,
}: Props) {
  const name = form.siteContactName ?? defaults.lastDeliverTo?.siteContactName ?? ''
  const phone = form.siteContactPhone ?? defaults.lastDeliverTo?.siteContactPhone ?? ''
  const terms = form.paymentTerms ?? defaults.paymentTerms ?? ''
  const dateProblem = problems.deliverBy ?? dateRefused
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Field data-invalid={!!dateProblem}>
        <FieldLabel htmlFor={`${id}-deliver-by`}>Deliver by</FieldLabel>
        <Input
          id={`${id}-deliver-by`}
          name="deliverBy"
          type="date"
          min={todayInLagos()}
          required
          value={form.deliverBy}
          aria-invalid={!!dateProblem}
          onChange={(e) => set({ deliverBy: e.target.value })}
        />
        <FieldError>{dateProblem}</FieldError>
      </Field>
      <Field>
        <FieldLabel htmlFor={`${id}-area`}>Deliver to</FieldLabel>
        <NativeSelect
          id={`${id}-area`}
          name="areaId"
          value={form.areaId ?? ''}
          onChange={(e) => set({ areaId: e.target.value || null })}
        >
          <option value="">{project.name}, site-wide</option>
          {project.areas.map((a) => (
            <option key={a.id} value={a.id}>
              {project.name} · {a.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field data-invalid={!!problems.siteContactName}>
        <FieldLabel htmlFor={`${id}-contact`}>Site contact</FieldLabel>
        <Input
          id={`${id}-contact`}
          name="siteContactName"
          autoComplete="off"
          maxLength={SITE_CONTACT_NAME_MAX}
          value={name}
          placeholder="Halima Yusuf"
          aria-invalid={!!problems.siteContactName}
          onChange={(e) => set({ siteContactName: e.target.value })}
        />
        <FieldError>{problems.siteContactName}</FieldError>
      </Field>
      <Field data-invalid={!!problems.siteContactPhone}>
        <FieldLabel htmlFor={`${id}-phone`}>Site contact's phone</FieldLabel>
        <Input
          id={`${id}-phone`}
          name="siteContactPhone"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          maxLength={SITE_CONTACT_PHONE_MAX}
          value={phone}
          placeholder="0803 000 0000"
          aria-invalid={!!problems.siteContactPhone}
          onChange={(e) => set({ siteContactPhone: e.target.value })}
        />
        <FieldError>{problems.siteContactPhone}</FieldError>
      </Field>
      <Field data-invalid={!!problems.paymentTerms} className="md:col-span-2">
        <FieldLabel htmlFor={`${id}-terms`}>Payment terms</FieldLabel>
        <Input
          id={`${id}-terms`}
          name="paymentTerms"
          autoComplete="off"
          maxLength={PAYMENT_TERMS_MAX}
          value={terms}
          placeholder="30 days after delivery"
          aria-invalid={!!problems.paymentTerms}
          onChange={(e) => set({ paymentTerms: e.target.value })}
        />
        <FieldError>{problems.paymentTerms}</FieldError>
      </Field>
    </div>
  )
}
