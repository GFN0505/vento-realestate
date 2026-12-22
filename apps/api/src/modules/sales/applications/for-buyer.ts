import {
  type ApplicationsForBuyer,
  applicationAnswers,
  applicationRef,
  formSnapshot,
} from '@vento/shared'
import { and, desc, eq } from 'drizzle-orm'
import type { ServiceContext } from '@/access/context'
import {
  paymentPlanTemplates,
  projects,
  salesApplicationDetails,
  salesApplications,
  units,
  unitTypes,
} from '@/db/schema'
import { logger } from '@/lib/logger'
import { loadBuyer } from '../buyer-access'
import { applicationScope } from './application-access'
import { interestLabel } from './application-interest'

// "From their application" on the buyer page (plan §4, §8): what an accepted application told
// us that KYC doesn't hold: the optional answers (a joint applicant is information only), the
// interest and the declaration it was answered under. The buyer must be in the caller's buyers
// (buyerScope) and each application in their companies and projects (applicationScope).

type Ctx = Pick<ServiceContext, 'db' | 'organizationId' | 'member'>

/** At most this many (a buyer rarely applies more than once). */
const SHOWN = 10

const a = salesApplications
const d = salesApplicationDetails

export async function applicationsForBuyer(
  ctx: Ctx,
  contactId: string,
): Promise<ApplicationsForBuyer> {
  const buyer = await loadBuyer(ctx.db, ctx, contactId)
  const rows = await ctx.db
    .select({
      id: a.id,
      number: a.number,
      submittedAt: a.submittedAt,
      formSnapshot: a.formSnapshot,
      projectId: a.projectId,
      projectName: projects.name,
      answers: d.answers,
      declarationName: d.declarationName,
      declaredAt: d.declaredAt,
      unitNumber: units.number,
      typeName: unitTypes.name,
      planName: paymentPlanTemplates.name,
    })
    .from(a)
    .innerJoin(d, and(eq(d.organizationId, a.organizationId), eq(d.applicationId, a.id)))
    .innerJoin(
      projects,
      and(eq(projects.organizationId, a.organizationId), eq(projects.id, a.projectId)),
    )
    .leftJoin(
      units,
      and(eq(units.organizationId, d.organizationId), eq(units.id, d.interestUnitId)),
    )
    .leftJoin(
      unitTypes,
      and(eq(unitTypes.organizationId, d.organizationId), eq(unitTypes.id, d.interestUnitTypeId)),
    )
    .leftJoin(
      paymentPlanTemplates,
      and(
        eq(paymentPlanTemplates.organizationId, d.organizationId),
        eq(paymentPlanTemplates.id, d.interestPlanTemplateId),
      ),
    )
    .where(and(applicationScope(ctx), eq(a.contactId, buyer.id), eq(a.status, 'accepted')))
    .orderBy(desc(a.submittedAt), desc(a.number))
    .limit(SHOWN)
  return {
    items: rows.map((r) => {
      const answers = applicationAnswers.safeParse(r.answers)
      const snapshot = formSnapshot.safeParse(r.formSnapshot)
      if (!answers.success || !snapshot.success) {
        logger.error('application_json_unreadable', { applicationId: r.id, what: 'for_buyer' })
      }
      const label = interestLabel(r.unitNumber ?? r.typeName ?? null, r.planName ?? null)
      return {
        id: r.id,
        number: applicationRef(r.number),
        // Accepted rows were submitted (sales_applications_submitted).
        submittedAt: (r.submittedAt ?? r.declaredAt).toISOString(),
        project: { id: r.projectId, name: r.projectName },
        answers: answers.success ? answers.data : null,
        interest: label === '' ? null : label,
        declaration: {
          text: snapshot.success ? snapshot.data.declaration : null,
          name: r.declarationName,
          declaredAt: r.declaredAt.toISOString(),
        },
      }
    }),
  }
}
